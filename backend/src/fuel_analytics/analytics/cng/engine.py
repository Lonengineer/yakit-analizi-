from __future__ import annotations

import numpy as np
import pandas as pd
from numpy.typing import NDArray

from fuel_analytics.core.config import Settings, get_settings
from fuel_analytics.core.exceptions import FuelEngineIsolationError
from fuel_analytics.domain.enums import AnomalySeverity, FuelType
from fuel_analytics.domain.protocols import (
    AnomalyEngineProtocol,
    AnomalyRecordDTO,
    FeatureEnricherProtocol,
)
from fuel_analytics.ml_xai.iforest_shap import (
    IsolationForestXaiScorer,
    format_turkish_shap_explanation,
)


def compute_robust_spc_bounds(
    values: NDArray[np.float64], sigma_mult: float = 3.0
) -> tuple[float, float, float]:
    """
    Tekil aşırı aykırı değerlerin standart sapmayı şişirip (masking effect)
    kendisini gizlemesini önleyen medyan/MAD ve IQR destekli sağlam Shewhart SPC hesabı.
    Dönüş: (baseline_mean, robust_sigma, ucl)
    """
    if values.size == 0:
        return 0.0, 1.0, 999.0
    median = float(np.median(values))
    mad = float(np.median(np.abs(values - median)))
    q75, q25 = np.percentile(values, [75, 25])
    iqr_sigma = float(q75 - q25) / 1.349
    robust_sigma = max(1.4826 * mad, iqr_sigma, 0.8)
    inlier_mask = np.abs(values - median) <= (3.5 * robust_sigma)
    baseline_mean = float(np.mean(values[inlier_mask])) if np.any(inlier_mask) else median
    ucl = baseline_mean + sigma_mult * robust_sigma
    return baseline_mean, robust_sigma, ucl


def compute_ewma_series(
    values: NDArray[np.float64], alpha: float = 0.30, baseline: float | None = None
) -> NDArray[np.float64]:
    """Üstel Ağırlıklı Hareketli Ortalama (EWMA): Z_t = alpha * x_t + (1 - alpha) * Z_{t-1}."""
    if values.size == 0:
        return np.array([], dtype=np.float64)
    z = np.empty_like(values, dtype=np.float64)
    z0 = baseline if baseline is not None else float(values[0])
    prev = z0
    for i in range(values.size):
        curr = alpha * float(values[i]) + (1.0 - alpha) * prev
        z[i] = curr
        prev = curr
    return z


def winsorize_series_for_memory_filters(
    values: NDArray[np.float64],
    center: float,
    sigma: float,
    cap_sigma: float = 3.5,
) -> NDArray[np.float64]:
    """
    Huber / Winsorization sınırlı etki fonksiyonu (bounded influence function, Lucas & Crosier 1982):
    Tek adımlık aşırı aykırı gözlemlerin özyinelemeli doğrusal filtreleri (EWMA ve CUSUM)
    sonsuz süre saptırmasını önler; kalıcı rejim kaymalarını korur.
    """
    if values.size == 0:
        return np.array([], dtype=np.float64)
    safe_s = max(sigma, 0.8)
    clipped: NDArray[np.float64] = np.clip(
        values, center - cap_sigma * safe_s, center + cap_sigma * safe_s
    ).astype(np.float64)
    return clipped


def compute_tabular_cusum_upper(
    values: NDArray[np.float64],
    target_mean: float,
    sigma: float,
    slack_k_sigma: float = 0.5,
) -> tuple[NDArray[np.float64], float]:
    """
    Page'in Üst Tablosal CUSUM (Kümülatif Toplam) Kontrolü:
      S_t^+ = max(0, S_{t-1}^+ + (x_t - (mu_0 + K)))
    Küçük ama kalıcı pozitif tüketim kaymalarını Shewhart'tan çok daha erken yakalar.
    Dönüş: (cusum_series, decision_interval_H)
    """
    if values.size == 0:
        return np.array([], dtype=np.float64), 4.0
    safe_sigma = max(sigma, 0.8)
    allowance_k = slack_k_sigma * safe_sigma
    decision_h = 4.5 * safe_sigma
    s_pos = np.empty_like(values, dtype=np.float64)
    prev = 0.0
    for i in range(values.size):
        prev = max(0.0, prev + (float(values[i]) - (target_mean + allowance_k)))
        s_pos[i] = prev
    return s_pos, decision_h


class CngAnomalyEngine(AnomalyEngineProtocol):
    """
    Karsan (CNG) 5 Katmanlı Konsey Anomali Motoru:
      1. Shewhart 3σ SPC (ani tüketim sıçramaları)
      2. EWMA Hareketli Filtre (sinsi filtre/enjektör aşınması)
      3. Tabular CUSUM (kalıcı kümülatif rejim kayması)
      4. Robust MAD Z-Skoru (dağılım-bağımsız uç değer tespiti)
      5. Çok Boyutlu Isolation Forest + Türkçe SHAP XAI
    """

    def __init__(self, settings: Settings | None = None) -> None:
        self._settings = settings or get_settings()
        self._enrichers: list[FeatureEnricherProtocol] = []
        self._xai = IsolationForestXaiScorer(
            contamination=self._settings.iforest_contamination,
            n_estimators=self._settings.iforest_n_estimators,
            random_seed=self._settings.random_seed,
        )

    @property
    def fuel_type(self) -> FuelType:
        return FuelType.CNG

    def register_enricher(self, enricher: FeatureEnricherProtocol) -> None:
        if enricher.supported_fuel_type != FuelType.CNG:
            raise FuelEngineIsolationError(
                f"CNG motoruna {enricher.supported_fuel_type} tipi zenginleştirici bağlanamaz!"
            )
        self._enrichers.append(enricher)

    def analyze_dataframe(self, df: pd.DataFrame) -> list[AnomalyRecordDTO]:
        """Geçerli CNG ikmal DataFrame'ini 5 algoritmalı konsey ile analiz eder."""
        if df.empty:
            return []

        if "fuel_type" in df.columns:
            invalid_fuels = set(df["fuel_type"].dropna().unique()) - {FuelType.CNG.value}
            if invalid_fuels:
                raise FuelEngineIsolationError(
                    f"CNG motoruna yabancı yakıt tipi sızması engellendi: {invalid_fuels}"
                )

        work = df[df["consumption_m3_per_100km"].notna() & (df["delta_km"] > 0)].copy()
        if work.empty:
            return []

        work = work.sort_values(["vehicle_id", "refuel_date", "id"]).reset_index(drop=True)

        extra_feature_cols: list[str] = []
        for enricher in self._enrichers:
            if enricher.is_applicable(work):
                work, added = enricher.enrich(work)
                extra_feature_cols.extend(added)

        n = len(work)
        spc_ucl_arr = np.zeros(n, dtype=np.float64)
        veh_mean_arr = np.zeros(n, dtype=np.float64)
        veh_z_arr = np.zeros(n, dtype=np.float64)
        ewma_arr = np.zeros(n, dtype=np.float64)
        ewma_ucl_arr = np.zeros(n, dtype=np.float64)
        cusum_arr = np.zeros(n, dtype=np.float64)
        cusum_h_arr = np.zeros(n, dtype=np.float64)
        robust_mad_z_arr = np.zeros(n, dtype=np.float64)
        consecutive_rise_arr = np.zeros(n, dtype=np.bool_)

        alpha = self._settings.cng_ewma_alpha
        sigma_k = self._settings.cng_spc_sigma_multiplier

        # Küçük örneklemli araçlar / kısa tarih pencereleri için Empirik Bayes (James-Stein)
        # varyans büzülmesi (shrinkage) ön-hesabı: veri setine özel sabit sayı kullanmadan,
        # az gözlemli (n < 6) araçların kararsız sapmasını filo medyan varyasyon katsayısı ile dengeler.
        raw_bounds_by_vid: dict[Any, tuple[float, float, int]] = {}
        cv_candidates: list[float] = []
        for vid, grp in work.groupby("vehicle_id", sort=False):
            c_arr = grp["consumption_m3_per_100km"].to_numpy(dtype=np.float64)
            m_v, s_v, _ = compute_robust_spc_bounds(c_arr, sigma_mult=sigma_k)
            raw_bounds_by_vid[vid] = (m_v, s_v, int(c_arr.size))
            if c_arr.size >= 6 and m_v > 1.0:
                cv_candidates.append(s_v / m_v)
        fleet_cv_prior = float(np.median(cv_candidates)) if cv_candidates else 0.06

        for vid, grp in work.groupby("vehicle_id", sort=False):
            idx = grp.index.to_numpy()
            cons = grp["consumption_m3_per_100km"].to_numpy(dtype=np.float64)
            mean_v, raw_std_v, n_obs = raw_bounds_by_vid[vid]

            # Empirik Bayes ağırlığı: w = (n - 1) / ((n - 1) + nu_0), nu_0 = 5 serbestlik derecesi
            eb_weight = max(n_obs - 1, 0) / float(max(n_obs - 1, 0) + 5)
            prior_sigma = max(mean_v * fleet_cv_prior, 0.8)
            std_v = max(eb_weight * raw_std_v + (1.0 - eb_weight) * prior_sigma, 0.8)
            ucl_v = mean_v + sigma_k * std_v

            # Özyinelemeli filtrelerde (EWMA ve Page Tabular CUSUM) Huber sınırlı etki fonksiyonu
            capped_cons = winsorize_series_for_memory_filters(
                cons, center=mean_v, sigma=std_v, cap_sigma=3.5
            )
            ewma_v = compute_ewma_series(capped_cons, alpha=alpha, baseline=mean_v)
            cusum_v, cusum_h = compute_tabular_cusum_upper(
                capped_cons, target_mean=mean_v, sigma=std_v, slack_k_sigma=0.5
            )

            med_v = float(np.median(cons))
            mad_raw = 1.4826 * float(np.median(np.abs(cons - med_v)))
            mad_v = max(eb_weight * mad_raw + (1.0 - eb_weight) * prior_sigma, 0.8)
            mad_z = (cons - med_v) / mad_v

            # Roberts (1959) & Montgomery tam sonlu-adım EWMA kontrol sınırı (L = 2.85)
            t_steps = np.arange(1, cons.size + 1, dtype=np.float64)
            ewma_factor = np.sqrt((alpha / (2.0 - alpha)) * (1.0 - np.power(1.0 - alpha, 2.0 * t_steps)))
            ewma_ucl_v = mean_v + 2.85 * std_v * ewma_factor

            rises = np.zeros(cons.size, dtype=np.bool_)
            if cons.size >= 4:
                for k in range(3, cons.size):
                    if (
                        ewma_v[k] > ewma_v[k - 1] > ewma_v[k - 2]
                        and ewma_v[k] > ewma_ucl_v[k]
                        and cons[k] > (mean_v + 1.0 * std_v)
                    ):
                        rises[k] = True

            veh_mean_arr[idx] = mean_v
            spc_ucl_arr[idx] = ucl_v
            veh_z_arr[idx] = (cons - mean_v) / max(std_v, 1e-6)
            ewma_arr[idx] = ewma_v
            ewma_ucl_arr[idx] = ewma_ucl_v
            cusum_arr[idx] = cusum_v
            cusum_h_arr[idx] = cusum_h
            robust_mad_z_arr[idx] = mad_z
            consecutive_rise_arr[idx] = rises

        cons_all = work["consumption_m3_per_100km"].to_numpy(dtype=np.float64)
        vol_all = work["volume_m3"].to_numpy(dtype=np.float64)
        dkm_all = work["delta_km"].to_numpy(dtype=np.float64)
        pct_over_mean = ((cons_all - veh_mean_arr) / np.maximum(veh_mean_arr, 1.0)) * 100.0

        spc_breach = cons_all > spc_ucl_arr
        ewma_breach = consecutive_rise_arr | ((ewma_arr > ewma_ucl_arr) & (veh_z_arr >= 1.25))
        cusum_breach = (cusum_arr > cusum_h_arr) & (veh_z_arr >= 1.0)
        mad_breach = robust_mad_z_arr > 3.5

        feature_cols = [
            cons_all,
            vol_all,
            dkm_all,
            pct_over_mean,
            ewma_arr - veh_mean_arr,
            cusum_arr,
        ]
        feature_keys = [
            "consumption_m3_per_100km",
            "volume_m3",
            "delta_km",
            "pct_over_vehicle_mean",
            "ewma_drift_m3",
            "cusum_cumulative_shift",
        ]
        feature_labels = [
            "100 km Tüketimi (m³)",
            "Alınan Gaz (m³)",
            "Kat Edilen Mesafe (km)",
            "Araç Ortalamasından Sapma (%)",
            "EWMA Trend Kayması (m³)",
            "CUSUM Kümülatif Sapma",
        ]
        for col in extra_feature_cols:
            feature_cols.append(work[col].to_numpy(dtype=np.float64))
            feature_keys.append(col)
            feature_labels.append(col)

        x_mat = np.column_stack(feature_cols)
        candidate_mask = spc_breach | ewma_breach | cusum_breach | mad_breach
        xai_out = self._xai.fit_score_and_explain(
            feature_matrix=x_mat,
            feature_keys=feature_keys,
            feature_labels_tr=feature_labels,
            explain_mask=candidate_mask | np.ones(n, dtype=np.bool_) if n <= 2000 else None,
        )

        final_mask = candidate_mask | (
            xai_out.is_outlier_flags
            & (veh_z_arr > 3.1)
            & (xai_out.risk_scores >= 0.84)
        )
        missing_shap_indices = [
            int(i) for i in np.flatnonzero(final_mask) if int(i) not in xai_out.shap_by_row_index
        ]
        if missing_shap_indices:
            xai_out = self._xai.fit_score_and_explain(
                feature_matrix=x_mat,
                feature_keys=feature_keys,
                feature_labels_tr=feature_labels,
                explain_mask=final_mask,
            )

        anomalies: list[AnomalyRecordDTO] = []
        for idx in np.flatnonzero(final_mask):
            i = int(idx)
            row = work.iloc[i]
            rules: list[str] = []
            reasons_tr: list[str] = []

            if bool(spc_breach[i]):
                rules.append("SPC_3SIGMA_BREACH")
                reasons_tr.append(
                    f"Gidilen mesafeye göre ani yüksek tüketim ({cons_all[i]:.1f} m³/100km; araç normal üst sınırı {spc_ucl_arr[i]:.1f})"
                )
            if bool(ewma_breach[i]):
                rules.append("EWMA_CREEPING_DRIFT")
                reasons_tr.append(
                    f"Son dolumlarda kademeli yükselen yakıt tüketimi (eğilim {ewma_arr[i]:.1f} m³/100km, araç normali {veh_mean_arr[i]:.1f})"
                )
            if bool(cusum_breach[i]):
                rules.append("CUSUM_PERSISTENT_SHIFT")
                reasons_tr.append(
                    f"Üst üste biriken kalıcı fazla yakıt sarfiyatı (birikimli fark {cusum_arr[i]:.1f})"
                )
            if bool(mad_breach[i]):
                rules.append("ROBUST_MAD_OUTLIER")
                reasons_tr.append("Aracın olağan tüketim aralığının belirgin üzerinde değer")
            if bool(xai_out.is_outlier_flags[i]):
                rules.append("ISOLATION_FOREST_OUTLIER")

            consensus_count = len(rules)
            ml_score = float(xai_out.risk_scores[i])
            if consensus_count >= 4 or ("SPC_3SIGMA_BREACH" in rules and pct_over_mean[i] >= 35.0):
                ml_score = max(ml_score, 0.90)
                severity = AnomalySeverity.CRITICAL
            elif consensus_count >= 3 or "SPC_3SIGMA_BREACH" in rules:
                ml_score = max(ml_score, 0.78)
                severity = AnomalySeverity.HIGH
            elif "EWMA_CREEPING_DRIFT" in rules or "CUSUM_PERSISTENT_SHIFT" in rules:
                ml_score = max(ml_score, 0.66)
                severity = AnomalySeverity.MEDIUM if pct_over_mean[i] < 22.0 else AnomalySeverity.HIGH
            else:
                severity = AnomalySeverity.MEDIUM if ml_score < 0.82 else AnomalySeverity.HIGH

            contribs = xai_out.shap_by_row_index.get(i, [])
            explanation = format_turkish_shap_explanation(reasons_tr, contribs)
            expected_m3 = (dkm_all[i] * veh_mean_arr[i]) / 100.0
            excess_m3 = round(max(0.0, vol_all[i] - expected_m3), 2)

            anomalies.append(
                AnomalyRecordDTO(
                    engine_type=FuelType.CNG,
                    transaction_id=int(row["id"]),
                    vehicle_id=int(row["vehicle_id"]),
                    plate_number=str(row["plate_number"]),
                    triggered_rules=rules,
                    statistical_metric=round(float(veh_z_arr[i]), 3),
                    ml_risk_score=round(ml_score, 4),
                    severity=severity,
                    shap_contributions=contribs,
                    explanation_tr=explanation,
                    estimated_excess_fuel=excess_m3,
                    metadata={
                        "refuel_date": str(row["refuel_date"]),
                        "garage_name": str(row["garage_name"]),
                        "volume_m3": round(float(vol_all[i]), 2),
                        "delta_km": round(float(dkm_all[i]), 1),
                        "consumption_m3_per_100km": round(float(cons_all[i]), 2),
                        "vehicle_mean_m3_per_100km": round(float(veh_mean_arr[i]), 2),
                        "spc_ucl": round(float(spc_ucl_arr[i]), 2),
                        "ewma_value": round(float(ewma_arr[i]), 2),
                        "cusum_value": round(float(cusum_arr[i]), 2),
                        "consensus_count": consensus_count,
                    },
                )
            )

        return anomalies
