from __future__ import annotations

from dataclasses import dataclass

import numpy as np
import shap
from numpy.typing import NDArray
from sklearn.ensemble import IsolationForest

from fuel_analytics.domain.protocols import ShapContribution


@dataclass(frozen=True, slots=True)
class IsolationForestScoringOutput:
    """Vektörel risk skorları ve seçili adaylar için tam TreeSHAP açıklamaları."""

    risk_scores: NDArray[np.float64]
    is_outlier_flags: NDArray[np.bool_]
    shap_by_row_index: dict[int, list[ShapContribution]]


class IsolationForestXaiScorer:
    """
    Çok boyutlu Isolation Forest + SHAP TreeExplainer motoru.
    Binlerce araçta donmayı önlemek için:
      1. Isolation Forest eğitim ve skorlamasını tüm veri üzerinde çok çekirdekli (n_jobs=-1) çalıştırır.
      2. SHAP TreeExplainer hesabını yalnızca aday/bayraklı satır alt-kümesi üzerinde vektörel koşturur.
    """

    def __init__(
        self,
        contamination: float = 0.08,
        n_estimators: int = 150,
        random_seed: int = 42,
    ) -> None:
        self._contamination = contamination
        self._n_estimators = n_estimators
        self._random_seed = random_seed

    def fit_score_and_explain(
        self,
        feature_matrix: NDArray[np.float64],
        feature_keys: list[str],
        feature_labels_tr: list[str],
        explain_mask: NDArray[np.bool_] | None = None,
    ) -> IsolationForestScoringOutput:
        n_samples, n_features = feature_matrix.shape
        if n_samples == 0:
            return IsolationForestScoringOutput(
                risk_scores=np.array([], dtype=np.float64),
                is_outlier_flags=np.array([], dtype=np.bool_),
                shap_by_row_index={},
            )

        clean_x = np.nan_to_num(feature_matrix, nan=0.0, posinf=0.0, neginf=0.0)

        if n_samples < 8:
            # Çok küçük örneklemde güvenli istatistiksel mesafe yedeklemesi
            med = np.median(clean_x, axis=0)
            mad = np.median(np.abs(clean_x - med), axis=0) + 1e-6
            z = np.mean(np.abs(clean_x - med) / mad, axis=1)
            scores = np.clip(z / 6.0, 0.0, 1.0)
            flags = scores >= 0.65
            return IsolationForestScoringOutput(
                risk_scores=np.round(scores, 4),
                is_outlier_flags=flags,
                shap_by_row_index={},
            )

        model = IsolationForest(
            n_estimators=self._n_estimators,
            contamination=min(self._contamination, 0.45),
            random_state=self._random_seed,
            n_jobs=-1,
        )
        preds = model.fit_predict(clean_x)
        # Liu, Ting & Zhou (2008) içsel yol-uzunluğu anomali skoru: s(x, n) = 2^{-E(h(x))/c(n)} in (0, 1)
        # Yüzdelik dilim gerdirmesi (p99-p5) temiz veri setlerinde bile yapay 0.80+ risk ürettiğinden,
        # doğrudan teorik ağaç izolasyon derinliği skoru kullanılır:
        #   s ≈ 0.35-0.45 -> normal küme merkezi, s ≈ 0.50 -> sınır, s >= 0.58 -> gerçek izole aykırı nokta
        intrinsic_s = -model.score_samples(clean_x)
        risk_scores = np.clip((intrinsic_s - 0.34) / 0.44, 0.01, 0.99)
        is_outlier = (preds == -1) & (intrinsic_s >= 0.54)

        target_mask = explain_mask if explain_mask is not None else is_outlier
        target_indices = np.flatnonzero(target_mask)
        # Dev filolarda (binlerce otobüs) gecikmeyi sıfırlamak için en yüksek riskli ilk 300 anomaliye tam TreeSHAP uygula,
        # kalan tali adaylara hızlı vektörel Z-katkısı ata
        max_exact_shap = 300
        exact_indices = target_indices
        fast_indices = np.array([], dtype=np.int64)
        if target_indices.size > max_exact_shap:
            order = np.argsort(-risk_scores[target_indices])
            exact_indices = target_indices[order[:max_exact_shap]]
            fast_indices = target_indices[order[max_exact_shap:]]

        shap_map: dict[int, list[ShapContribution]] = {}
        if exact_indices.size > 0:
            explainer = shap.TreeExplainer(model)
            sub_x = clean_x[exact_indices]
            raw_shap = np.asarray(explainer.shap_values(sub_x), dtype=np.float64)
            anomaly_impacts = -raw_shap

            for local_i, global_idx in enumerate(exact_indices):
                row_impacts = anomaly_impacts[local_i]
                abs_sum = float(np.sum(np.abs(row_impacts))) + 1e-9
                scale = float(risk_scores[global_idx]) / abs_sum
                scaled_impacts = row_impacts * scale

                contribs = [
                    ShapContribution(
                        feature_key=feature_keys[f_idx],
                        feature_label_tr=feature_labels_tr[f_idx],
                        feature_value=round(float(clean_x[global_idx, f_idx]), 3),
                        shap_delta=round(float(scaled_impacts[f_idx]), 3),
                    )
                    for f_idx in range(n_features)
                ]
                contribs.sort(key=lambda c: abs(c.shap_delta), reverse=True)
                shap_map[int(global_idx)] = contribs

        if fast_indices.size > 0:
            med = np.median(clean_x, axis=0)
            mad = np.median(np.abs(clean_x - med), axis=0) + 1e-6
            for global_idx in fast_indices:
                z_vec = (clean_x[global_idx] - med) / mad
                abs_sum = float(np.sum(np.abs(z_vec))) + 1e-9
                scaled = z_vec * (float(risk_scores[global_idx]) / abs_sum)
                contribs = [
                    ShapContribution(
                        feature_key=feature_keys[f_idx],
                        feature_label_tr=feature_labels_tr[f_idx],
                        feature_value=round(float(clean_x[global_idx, f_idx]), 3),
                        shap_delta=round(float(scaled[f_idx]), 3),
                    )
                    for f_idx in range(n_features)
                ]
                contribs.sort(key=lambda c: abs(c.shap_delta), reverse=True)
                shap_map[int(global_idx)] = contribs

        return IsolationForestScoringOutput(
            risk_scores=np.round(risk_scores, 4),
            is_outlier_flags=is_outlier,
            shap_by_row_index=shap_map,
        )


def format_turkish_shap_explanation(
    prefix_reasons: list[str],
    contributions: list[ShapContribution],
    top_k: int = 3,
) -> str:
    """
    Kural bulgularını ve en baskın SHAP öznitelik katkılarını karar vericinin
    doğrudan okuyabileceği kurumsal Türkçe cümleye dönüştürür.
    """
    positive_drivers = [c for c in contributions if c.shap_delta > 0.01][:top_k]
    if not positive_drivers and contributions:
        positive_drivers = contributions[: min(2, len(contributions))]

    shap_parts = [
        f"{c.feature_label_tr}: {c.feature_value:g} ({c.shap_delta:+.2f} etki)"
        for c in positive_drivers
    ]

    if prefix_reasons and shap_parts:
        return f"{' | '.join(prefix_reasons)} — XAI Karar Etkisi: {', '.join(shap_parts)}."
    if prefix_reasons:
        return f"{' | '.join(prefix_reasons)}."
    if shap_parts:
        return f"Çok boyutlu yapay zekâ izolasyonu: {', '.join(shap_parts)}."
    return "Anormal tüketim örüntüsü tespit edildi."
