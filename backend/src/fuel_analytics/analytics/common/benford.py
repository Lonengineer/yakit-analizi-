from __future__ import annotations

from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray
from scipy import stats

from fuel_analytics.domain.enums import BenfordConformity, FuelType

# Benford Yasası teorik ilk basamak olasılıkları: P(d1 = d) = log10(1 + 1/d), d in 1..9
BENFORD_EXPECTED_PROBS: dict[int, float] = {
    d: float(np.log10(1.0 + 1.0 / d)) for d in range(1, 10)
}

# Nigrini (2012, Bölüm 4) teorik ikinci anlamlı basamak olasılıkları:
# P(d2 = d) = sum_{k=1..9} log10(1 + 1 / (10*k + d)), d in 0..9
BENFORD_SECOND_DIGIT_PROBS: dict[int, float] = {
    d: float(sum(np.log10(1.0 + 1.0 / (10 * k + d)) for k in range(1, 10)))
    for d in range(0, 10)
}


@dataclass(frozen=True, slots=True)
class BenfordAnalysisResult:
    """Benford rakam frekans, Ki-Kare ve Nigrini MAD adli denetim sonucu."""

    fuel_type: FuelType
    scope_type: str
    scope_name: str
    sample_size: int
    observed_counts: dict[str, int]
    observed_freq: dict[str, float]
    expected_freq: dict[str, float]
    chi2_stat: float
    p_value: float
    mad_value: float
    conformity_status: BenfordConformity
    is_manipulated_suspect: bool
    report_tr: str


def extract_leading_digits(values: NDArray[np.float64]) -> NDArray[np.int64]:
    """Pozitif reel sayı dizisinin anlamlı ilk basamaklarını (1..9) vektörel çıkarır."""
    clean = np.abs(values[np.isfinite(values) & (values > 0.0)])
    if clean.size == 0:
        return np.array([], dtype=np.int64)
    exponents = np.floor(np.log10(clean))
    mantissas = clean / np.power(10.0, exponents)
    # Kayan nokta yuvarlama sınırlarını (ör. 9.999999999999998) koru
    digits = np.floor(np.round(mantissas, 10)).astype(np.int64)
    clipped: NDArray[np.int64] = np.clip(digits, 1, 9).astype(np.int64)
    return clipped


def extract_second_digits(values: NDArray[np.float64]) -> NDArray[np.int64]:
    """Pozitif reel sayı dizisinin anlamlı ikinci basamaklarını (0..9) vektörel çıkarır."""
    clean = np.abs(values[np.isfinite(values) & (values > 0.0)])
    if clean.size == 0:
        return np.array([], dtype=np.int64)
    exponents = np.floor(np.log10(clean))
    scaled = clean / np.power(10.0, exponents - 1.0)
    two_digits = np.clip(np.floor(np.round(scaled, 8)).astype(np.int64), 10, 99)
    second_digits: NDArray[np.int64] = (two_digits % 10).astype(np.int64)
    return second_digits


def _expected_multinomial_mad(probs: NDArray[np.float64], n: int) -> float:
    """
    Teorik multinomial sonlu-örneklem beklenen mutlak sapması:
    E[|p_hat_d - p_d|] ≈ sqrt(2 * p_d * (1 - p_d) / (pi * n)).
    Küçük örneklem pencerelerinde (ör. 1 hafta, N=30..100) sabit Nigrini sonsuz-örneklem
    eşiklerinin rastgele örneklem varyansını yanlış pozitif saymasını matematiksel olarak önler.
    """
    return float(np.mean(np.sqrt(2.0 * probs * (1.0 - probs) / (np.pi * float(max(n, 1))))))


def evaluate_benford_law(
    values: NDArray[np.float64],
    fuel_type: FuelType,
    scope_type: str = "FLEET",
    scope_name: str = "Tüm Filo",
    min_sample_size: int = 25,
) -> BenfordAnalysisResult:
    """
    Ölçek ve aralık duyarlı (adaptive) Benford Adli Rakam Denetimi:
      1. Veri çoklu büyüklük mertebesine yayılıyorsa (log10(P95/P05) >= 1.35) veya
         onay limiti altı yapay fiş yığılması ({7,8,9} ilk basamak şişmesi) varsa
         1. Basamak Benford (1..9, df=8) uygulanır.
      2. Fiziksel otobüs deposu kapasitesi nedeniyle dar aralığa (ör. 140-280 L)
         sıkışmış doğal ikmallerde 2. Basamak Benford (0..9, df=9) + sonlu örneklem
         varyans düzeltmesi (O(1/sqrt(n))) uygulanarak yanlış pozitifler önlenir.
    """
    clean = np.abs(values[np.isfinite(values) & (values > 0.0)])
    n = int(clean.size)

    if n < min_sample_size:
        digits = extract_leading_digits(clean)
        exp_freq_str = {str(d): round(BENFORD_EXPECTED_PROBS[d], 5) for d in range(1, 10)}
        obs_counts = {str(d): int(np.sum(digits == d)) for d in range(1, 10)}
        obs_freq = {str(d): round(obs_counts[str(d)] / max(n, 1), 5) for d in range(1, 10)}
        return BenfordAnalysisResult(
            fuel_type=fuel_type,
            scope_type=scope_type,
            scope_name=scope_name,
            sample_size=n,
            observed_counts=obs_counts,
            observed_freq=obs_freq,
            expected_freq=exp_freq_str,
            chi2_stat=0.0,
            p_value=1.0,
            mad_value=0.0,
            conformity_status=BenfordConformity.INSUFFICIENT_DATA,
            is_manipulated_suspect=False,
            report_tr=(
                f"{scope_name} için örneklem sayısı ({n}) istatistiksel adli denetim alt "
                f"sınırının ({min_sample_size}) altında olduğundan değerlendirme ertelendi."
            ),
        )

    # Berger & Hill (2011) / Nigrini (2012) teorik ön-koşulu:
    # 1. Basamak Benford yalnızca veri en az >1 büyüklük mertebesine yayıldığında geçerlidir.
    # Sabit fiziksel kap/depo kapasiteli ölçümlerde (< 1.2 mertebe) 2. Basamak Benford (Nigrini Tablo 4.2)
    # ve üst basamak ({7,8,9}) binom aşım testi (Z > 4.0) standart adli yöntemdir.
    p05, p95 = np.percentile(clean, [5, 95])
    span_orders = float(np.log10(max(p95, 1e-9) / max(p05, 1e-9)))

    lead_digits = extract_leading_digits(clean)
    p_upper_benford = float(np.log10(10.0 / 7.0))  # ~0.154902
    high_lead_share = float(np.mean(lead_digits >= 7))
    high_lead_se = float(np.sqrt(p_upper_benford * (1.0 - p_upper_benford) / float(n)))
    high_lead_z = (high_lead_share - p_upper_benford) / max(high_lead_se, 1e-6)

    use_first_digit = span_orders >= 1.20 or high_lead_z > 4.0

    if use_first_digit:
        digit_domain = list(range(1, 10))
        digits_used = lead_digits
        exp_map = BENFORD_EXPECTED_PROBS
        exp_probs_arr = np.array([exp_map[d] for d in digit_domain], dtype=np.float64)
        se_mad = _expected_multinomial_mad(exp_probs_arr, n)
        # Nigrini (2012) 1. basamak standart MAD eşikleri (0.006 / 0.012 / 0.015) + sonlu örneklem payı
        close_lim = 0.006 + 0.50 * se_mad
        accept_lim = 0.012 + 0.75 * se_mad
        margin_lim = 0.015 + 1.15 * se_mad
        mode_label_tr = "İlk rakam (1..9)"
    else:
        digit_domain = list(range(0, 10))
        digits_used = extract_second_digits(clean)
        exp_map = BENFORD_SECOND_DIGIT_PROBS
        exp_probs_arr = np.array([exp_map[d] for d in digit_domain], dtype=np.float64)
        se_mad = _expected_multinomial_mad(exp_probs_arr, n)
        # Nigrini (2012) 2. basamak standart MAD eşikleri (0.008 / 0.010 / 0.012) + sonlu örneklem payı
        close_lim = 0.008 + 0.50 * se_mad
        accept_lim = 0.010 + 0.75 * se_mad
        margin_lim = 0.012 + 1.15 * se_mad
        mode_label_tr = "İkinci anlamlı rakam (0..9)"

    counts_arr = np.array([int(np.sum(digits_used == d)) for d in digit_domain], dtype=np.float64)
    exp_counts_arr = exp_probs_arr * float(n)
    obs_probs_arr = counts_arr / float(n)

    chi2_res = stats.chisquare(f_obs=counts_arr, f_exp=exp_counts_arr)
    chi2_val = float(chi2_res.statistic)
    p_val = float(chi2_res.pvalue)
    mad_val = float(np.mean(np.abs(obs_probs_arr - exp_probs_arr)))

    if mad_val <= close_lim:
        conformity = BenfordConformity.CLOSE_CONFORMITY
    elif mad_val <= accept_lim:
        conformity = BenfordConformity.ACCEPTABLE_CONFORMITY
    elif mad_val <= margin_lim:
        conformity = BenfordConformity.MARGINALLY_ACCEPTABLE
    else:
        conformity = BenfordConformity.NONCONFORMITY_SUSPICIOUS

    is_suspect = bool(p_val < 0.01 and mad_val > margin_lim)
    if not is_suspect and conformity == BenfordConformity.NONCONFORMITY_SUSPICIOUS:
        conformity = BenfordConformity.MARGINALLY_ACCEPTABLE

    exp_freq_str = {str(d): round(exp_map[d], 5) for d in digit_domain}
    obs_counts_dict = {str(d): int(counts_arr[idx]) for idx, d in enumerate(digit_domain)}
    obs_freq_dict = {str(d): round(float(obs_probs_arr[idx]), 5) for idx, d in enumerate(digit_domain)}

    diffs = obs_probs_arr - exp_probs_arr
    over_pos = int(np.argmax(diffs))
    under_pos = int(np.argmin(diffs))
    over_digit = digit_domain[over_pos]
    under_digit = digit_domain[under_pos]

    if is_suspect:
        report_tr = (
            f"ADLİ UYARI ({scope_name}): {mode_label_tr} dağılımı Benford teorik eğrisinden anlamlı "
            f"düzeyde sapmaktadır (χ²={chi2_val:.2f}, p={p_val:.4f}, MAD={mad_val:.4f}). "
            f"'{over_digit}' rakamı beklenenden %{diffs[over_pos] * 100:.1f} fazla, "
            f"'{under_digit}' rakamı ise %{abs(diffs[under_pos]) * 100:.1f} eksik görülmüştür. "
            f"Manuel fiş düzenleme veya pompa/sayaç yuvarlama manipülasyonu şüphesi mevcuttur."
        )
    else:
        report_tr = (
            f"{scope_name} ikmal miktarları ({mode_label_tr}) doğal Benford dağılımı ile uyumludur "
            f"(χ²={chi2_val:.2f}, p={p_val:.4f}, MAD={mad_val:.4f}). Yapay fiş üretimi bulgusuna rastlanmadı."
        )

    return BenfordAnalysisResult(
        fuel_type=fuel_type,
        scope_type=scope_type,
        scope_name=scope_name,
        sample_size=n,
        observed_counts=obs_counts_dict,
        observed_freq=obs_freq_dict,
        expected_freq=exp_freq_str,
        chi2_stat=round(chi2_val, 4),
        p_value=round(p_val, 6),
        mad_value=round(mad_val, 5),
        conformity_status=conformity,
        is_manipulated_suspect=is_suspect,
        report_tr=report_tr,
    )
