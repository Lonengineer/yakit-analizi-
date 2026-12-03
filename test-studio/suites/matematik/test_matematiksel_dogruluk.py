from __future__ import annotations

import numpy as np
import pytest

from fuel_analytics.analytics.cng.engine import (
    CngAnomalyEngine,
    compute_ewma_series,
    compute_robust_spc_bounds,
    compute_tabular_cusum_upper,
    winsorize_series_for_memory_filters,
)
from fuel_analytics.analytics.common.benford import (
    BENFORD_EXPECTED_PROBS,
    BENFORD_SECOND_DIGIT_PROBS,
    evaluate_benford_law,
    extract_leading_digits,
    extract_second_digits,
)
from fuel_analytics.domain.enums import FuelType
from fuel_analytics.ml_xai.iforest_shap import IsolationForestXaiScorer


@pytest.mark.matematik
def test_benford_olasilik_aksiyomlari_ve_log10_kesinligi() -> None:
    """P(d) = log10(1 + 1/d) toplamının tam 1.0 olduğunu ve sınır basamakları doğrular."""
    total_prob = sum(BENFORD_EXPECTED_PROBS.values())
    assert abs(total_prob - 1.0) < 1e-12
    assert round(BENFORD_EXPECTED_PROBS[1], 3) == 0.301
    assert round(BENFORD_EXPECTED_PROBS[9], 3) == 0.046

    sample = np.array([0.0045, 192.5, 999.99, 70.0], dtype=np.float64)
    digits = extract_leading_digits(sample)
    assert digits.tolist() == [4, 1, 9, 7]


@pytest.mark.matematik
def test_shewhart_spc_maskeleme_direnci() -> None:
    """Tek bir ekstrem aykırı değerin sağlam (robust) SPC limitini bozmadığını doğrular."""
    normal_consumptions = np.array([38.0, 39.2, 37.5, 38.8, 39.0, 38.4, 37.9, 95.0])
    mean_v, std_v, ucl_v = compute_robust_spc_bounds(normal_consumptions, sigma_mult=3.0)
    assert 37.5 <= mean_v <= 39.5
    assert ucl_v < 55.0  # 95.0 m³/100km kesin olarak UCL üstünde yakalanır!
    assert ucl_v < 95.0
    assert std_v > 0.0


@pytest.mark.matematik
def test_ewma_sinsi_artis_yakinsama_dogrulugu() -> None:
    """Sabit seride EWMA'nın ortalamaya eşit kaldığını, artışta monoton yükseldiğini doğrular."""
    flat = np.array([39.0, 39.0, 39.0, 39.0], dtype=np.float64)
    assert np.allclose(compute_ewma_series(flat, alpha=0.3, baseline=39.0), 39.0)

    rising = np.array([38.0, 40.0, 42.0, 44.0, 46.0], dtype=np.float64)
    ewma = compute_ewma_series(rising, alpha=0.3, baseline=38.0)
    assert np.all(np.diff(ewma) > 0)


@pytest.mark.matematik
def test_isolation_forest_ve_shap_olcekleme_tutarliligi() -> None:
    """
    SHAP katkı değerlerinin mutlak toplamının normalize risk skoruna eşit olduğunu
    ve açık aykırı noktanın yüksek risk skoru aldığını doğrular.
    """
    rng = np.random.default_rng(42)
    inliers = rng.normal(loc=[38.0, 120.0, 310.0], scale=[1.2, 10.0, 20.0], size=(80, 3))
    outlier = np.array([[68.0, 290.0, 150.0]], dtype=np.float64)
    x_mat = np.vstack([inliers, outlier])

    scorer = IsolationForestXaiScorer(contamination=0.05, n_estimators=100, random_seed=42)
    mask = np.zeros(81, dtype=np.bool_)
    mask[80] = True
    out = scorer.fit_score_and_explain(
        x_mat,
        feature_keys=["cons", "vol", "km"],
        feature_labels_tr=["Tüketim", "Hacim", "Mesafe"],
        explain_mask=mask,
    )

    assert out.risk_scores[80] > float(np.median(out.risk_scores[:80]))
    assert out.risk_scores[80] >= 0.70
    contribs = out.shap_by_row_index[80]
    abs_sum = sum(abs(c.shap_delta) for c in contribs)
    assert abs(abs_sum - float(out.risk_scores[80])) < 0.02


@pytest.mark.matematik
def test_benford_yuksek_orneklem_nigrini_mad_korumasi() -> None:
    """10.000 satırlık doğal lognormal veride aşırı hassas Ki-Kare yanlış pozitifini MAD'in önlediğini doğrular."""
    rng = np.random.default_rng(7)
    huge_natural = rng.lognormal(mean=5.0, sigma=1.35, size=10_000)
    res = evaluate_benford_law(huge_natural, fuel_type=FuelType.DIESEL, scope_name="10K Filo")
    assert res.mad_value < 0.018
    assert res.is_manipulated_suspect is False


@pytest.mark.matematik
def test_tabular_cusum_kalici_kucuk_kayma_hassasiyeti() -> None:
    """Shewhart 3σ sınırını aşmayan küçük (+2σ) kalıcı kaymayı CUSUM'un yakaladığını doğrular."""
    # Baz: 38.0, Sigma: 1.0 -> Shewhart 3σ UCL = 41.0. Veri sürekli 40.2 (UCL altında ama kaymış!)
    series = np.array([38.0, 38.1, 40.2, 40.3, 40.2, 40.4, 40.3], dtype=np.float64)
    cusum_s, h_limit = compute_tabular_cusum_upper(series, target_mean=38.0, sigma=1.0)
    assert np.all(series < 41.0)  # Shewhart tek başına göremez
    assert cusum_s[-1] > h_limit  # CUSUM kümülatif toplamla kesin yakalar!


@pytest.mark.matematik
def test_benford_ikinci_basamak_aksiyomlari_ve_sabit_depo_kalibrasyonu() -> None:
    """2. Basamak Benford olasılık toplamının tam 1.0 olduğunu ve sabit depo verisinde uyum sağladığını doğrular."""
    assert abs(sum(BENFORD_SECOND_DIGIT_PROBS.values()) - 1.0) < 1e-12
    assert round(BENFORD_SECOND_DIGIT_PROBS[0], 3) == 0.120
    assert round(BENFORD_SECOND_DIGIT_PROBS[9], 3) == 0.085

    d2 = extract_second_digits(np.array([182.21, 240.5, 95.4, 70.0], dtype=np.float64))
    assert d2.tolist() == [8, 4, 5, 0]

    rng = np.random.default_rng(19)
    dists = rng.lognormal(mean=np.log(230.0), sigma=0.38, size=2500)
    rates = rng.lognormal(mean=np.log(72.0), sigma=0.28, size=2500)
    bounded_tank = np.clip((dists * rates) / 100.0, 45.0, 340.0)
    res = evaluate_benford_law(bounded_tank, fuel_type=FuelType.DIESEL, scope_name="Sabit Depo")
    assert res.is_manipulated_suspect is False


@pytest.mark.matematik
def test_winsorized_cusum_tekil_sok_sonrasi_hafiza_korumasi() -> None:
    """Huber/Winsorization kısıtlamasının tek günlük dev sıçramadan sonra CUSUM'u hızla sıfırladığını doğrular."""
    raw = np.array([40.0] * 10 + [950.0] + [40.0] * 12, dtype=np.float64)
    mean_v, std_v, _ = compute_robust_spc_bounds(raw, sigma_mult=3.0)
    capped = winsorize_series_for_memory_filters(raw, center=mean_v, sigma=std_v, cap_sigma=3.5)
    cusum_s, h_lim = compute_tabular_cusum_upper(capped, target_mean=mean_v, sigma=std_v)
    assert cusum_s[10] < h_lim  # Tek günlük sıçrama tek başına kalıcı CUSUM rejim alarmı tetiklemez
    assert cusum_s[-1] == 0.0  # Normal seyre dönüldüğünde hafıza tamamen sıfırlanır


@pytest.mark.matematik
def test_empirik_bayes_karma_arac_sinifi_olcek_degismezligi() -> None:
    """Sabit eşik kullanmadan aynı filodaki midibüs (~18 m³) ve körüklü otobüs (~85 m³) anomalilerini ölçek-bağımsız yakalar."""
    from datetime import date, timedelta

    import pandas as pd

    rows = []
    tx_id = 1
    base_d = date(2026, 4, 1)
    for vid, plate, base_cons in [(1, "MIDIBUS_TEST", 18.0), (2, "KORUKLU_TEST", 85.0)]:
        km = 40_000.0
        for step in range(25):
            km += 200.0
            c_val = base_cons + 0.4 * float(np.sin(step))
            if step == 20:
                c_val = base_cons * 1.45
            rows.append(
                {
                    "id": tx_id,
                    "vehicle_id": vid,
                    "plate_number": plate,
                    "fuel_type": "CNG",
                    "refuel_date": base_d + timedelta(days=step),
                    "garage_name": "MERKEZ",
                    "volume_m3": round((200.0 * c_val) / 100.0, 2),
                    "odometer_km": km,
                    "delta_km": 200.0,
                    "consumption_m3_per_100km": round(c_val, 3),
                }
            )
            tx_id += 1

    anoms = CngAnomalyEngine().analyze_dataframe(pd.DataFrame(rows))
    plates = {a.plate_number for a in anoms}
    assert "MIDIBUS_TEST" in plates
    assert "KORUKLU_TEST" in plates
    assert len(anoms) == 2



