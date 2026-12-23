from __future__ import annotations

import numpy as np
import pandas as pd
from scipy import stats

from fuel_analytics.analytics.cng.engine import compute_ewma_series
from fuel_analytics.analytics.common.benford import BenfordAnalysisResult, evaluate_benford_law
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


class OptionalDieselOdometerEnricher:
    """
    Tak-Çalıştır (Plug-and-Play): İleride Motorin alım anı kilometresi geldiğinde
    çekirdek kodu değiştirmeden L/100km özniteliği üretir.
    """

    @property
    def name(self) -> str:
        return "diesel_telemetry_odometer_enricher"

    @property
    def supported_fuel_type(self) -> FuelType:
        return FuelType.DIESEL

    def is_applicable(self, df: pd.DataFrame) -> bool:
        return "odometer_km" in df.columns and bool(df["odometer_km"].notna().sum() >= 5)

    def enrich(self, df: pd.DataFrame) -> tuple[pd.DataFrame, list[str]]:
        out = df.copy()
        out["diesel_delta_km"] = out.groupby("vehicle_id")["odometer_km"].diff()
        valid = out["diesel_delta_km"] > 10.0
        out["computed_l_per_100km"] = np.where(
            valid, (out["volume_liters"] / out["diesel_delta_km"]) * 100.0, 0.0
        )
        return out, ["computed_l_per_100km"]


class DieselAnomalyEngine(AnomalyEngineProtocol):
    """
    Mercedes-Benz (Motorin) 5 Katmanlı Konsey Anomali ve Adli Denetim Motoru:
      1. Poisson / Üstel Kısa Aralıklı Dolum Modeli (Δt saat)
      2. Gece Vardiyası İzolatörü (00:00 - 05:00 mesai dışı ikmal)
      3. EWMA Dolum Sıklığı / Hacim Kayması (adım adım sıklaşan alımlar)
      4. İstasyon Eş-Grup (Peer) Sağlam MAD Testi (aşırı litre sapması)
      5. Çok Boyutlu Isolation Forest + Türkçe SHAP XAI
    """

    def __init__(self, settings: Settings | None = None) -> None:
        self._settings = settings or get_settings()
        self._enrichers: list[FeatureEnricherProtocol] = [OptionalDieselOdometerEnricher()]
        self._xai = IsolationForestXaiScorer(
            contamination=self._settings.iforest_contamination,
            n_estimators=self._settings.iforest_n_estimators,
            random_seed=self._settings.random_seed,
        )

    @property
    def fuel_type(self) -> FuelType:
        return FuelType.DIESEL

    def register_enricher(self, enricher: FeatureEnricherProtocol) -> None:
        if enricher.supported_fuel_type != FuelType.DIESEL:
            raise FuelEngineIsolationError(
                f"Motorin motoruna {enricher.supported_fuel_type} tipi zenginleştirici bağlanamaz!"
            )
        self._enrichers.append(enricher)

    def run_benford_audits(self, df: pd.DataFrame) -> list[BenfordAnalysisResult]:
        if df.empty:
            return []
        vols = df["volume_liters"].to_numpy(dtype=np.float64)
        reports = [
            evaluate_benford_law(
                vols, fuel_type=FuelType.DIESEL, scope_type="FLEET", scope_name="Tüm Motorin Filosu"
            )
        ]
        for station, grp in df.groupby("station_name"):
            st_vols = grp["volume_liters"].to_numpy(dtype=np.float64)
            reports.append(
                evaluate_benford_law(
                    st_vols,
                    fuel_type=FuelType.DIESEL,
                    scope_type="STATION",
                    scope_name=str(station),
                    min_sample_size=20,
                )
            )
        return reports

    def analyze_dataframe(self, df: pd.DataFrame) -> list[AnomalyRecordDTO]:
        if df.empty:
            return []

        if "fuel_type" in df.columns:
            invalid_fuels = set(df["fuel_type"].dropna().unique()) - {FuelType.DIESEL.value}
            if invalid_fuels:
                raise FuelEngineIsolationError(
                    f"Motorin motoruna yabancı yakıt tipi sızması engellendi: {invalid_fuels}"
                )

        work = df.sort_values(["vehicle_id", "refuel_timestamp", "id"]).reset_index(drop=True)

        extra_cols: list[str] = []
        for enricher in self._enrichers:
            if enricher.is_applicable(work):
                work, added = enricher.enrich(work)
                extra_cols.extend(added)

        n = len(work)
        vols = work["volume_liters"].to_numpy(dtype=np.float64)
        hours_of_day = work["hour_of_day"].to_numpy(dtype=np.float64)
        is_night = work["is_night_refuel"].to_numpy(dtype=np.bool_)

        # İstasyon medyanı yalnızca bağlamsal referans ve mevcut istemci şeması uyumu için tutulur;
        # risk kararı araçlar arası litre kıyaslamasına değil, aracın kendi depo zarfına ve geçmişine dayanır.
        fleet_med_vol = float(np.median(vols)) if n > 0 else 150.0
        fleet_mad_vol = (
            max(1.4826 * float(np.median(np.abs(vols - fleet_med_vol))), 5.0) if n > 0 else 15.0
        )

        station_medians = (
            work.groupby("station_name")["volume_liters"]
            .transform("median")
            .to_numpy(dtype=np.float64)
        )
        station_counts = (
            work.groupby("station_name")["id"].transform("count").to_numpy(dtype=np.float64)
        )

        # Aracın kendi dolum medyanı ve Empirik Bayes destekli sağlam MAD ölçeği
        veh_counts = work.groupby("vehicle_id")["id"].transform("count").to_numpy(dtype=np.float64)
        raw_veh_medians = (
            work.groupby("vehicle_id")["volume_liters"]
            .transform("median")
            .to_numpy(dtype=np.float64)
        )
        veh_median_vol = np.where(veh_counts >= 3, raw_veh_medians, fleet_med_vol)
        work["_abs_veh_dev"] = np.abs(vols - veh_median_vol)
        raw_veh_mads = 1.4826 * work.groupby("vehicle_id")["_abs_veh_dev"].transform(
            "median"
        ).to_numpy(dtype=np.float64)
        veh_eb_w = np.maximum(veh_counts - 1.0, 0.0) / (np.maximum(veh_counts - 1.0, 0.0) + 5.0)
        veh_mad_vol = np.maximum(
            veh_eb_w * raw_veh_mads + (1.0 - veh_eb_w) * fleet_mad_vol,
            np.maximum(veh_median_vol * 0.08, 5.0),
        )
        veh_vol_mad_z = (vols - veh_median_vol) / np.maximum(veh_mad_vol, 1e-6)

        # Aracın kendi ampirik depo ölçeği (P95 — aşırı tekil sapmalardan etkilenmeyen inlier P95)
        fleet_p95_vol = float(np.percentile(vols, 95)) if n > 0 else 250.0
        veh_p95_vol = np.full(n, fleet_p95_vol, dtype=np.float64)
        for _vid, grp in work.groupby("vehicle_id", sort=False):
            idx = grp.index.to_numpy()
            v_arr = vols[idx]
            v_med = float(np.median(v_arr))
            inliers = v_arr[v_arr <= 1.8 * v_med]
            if inliers.size >= 5:
                veh_p95_vol[idx] = float(np.percentile(inliers, 95))
            elif v_arr.size >= 8:
                veh_p95_vol[idx] = float(np.percentile(v_arr, 90))

        # Fiziksel depo üst zarfı: tanımlı tank_capacity varsa %3 toleransla onu, yoksa aracın ampirik zarfını kullan
        empirical_envelope_l = np.maximum(veh_p95_vol * 1.25, veh_median_vol + 4.5 * veh_mad_vol)
        if "tank_capacity" in work.columns:
            tc_arr = pd.to_numeric(work["tank_capacity"], errors="coerce").to_numpy(
                dtype=np.float64
            )
            has_tc = np.isfinite(tc_arr) & (tc_arr > 20.0)
            tank_envelope_l = np.where(has_tc, tc_arr * 1.03, empirical_envelope_l)
        else:
            tank_envelope_l = empirical_envelope_l

        raw_delta_h = work["delta_hours"].to_numpy(dtype=np.float64)
        veh_median_gap = (
            work.groupby("vehicle_id")["delta_hours"]
            .transform("median")
            .fillna(22.0)
            .to_numpy(dtype=np.float64)
        )
        effective_delta_h = np.where(
            np.isfinite(raw_delta_h) & (raw_delta_h >= 0.0), raw_delta_h, veh_median_gap
        )
        has_prior = np.isfinite(raw_delta_h)

        # Pompa tabancası kesmesi / bölünmüş tek fiş koruması (boyutsuz kapasite oranı ile):
        # Aynı istasyonda <20 dk (0.33 sa) içinde yapılan ve toplamı o aracın tek depo ölçeğini
        # (1.15 * P95) aşmayan ardışık iki fiş fiziksel olarak tek dolumun bölünmesidir.
        prev_vid = work["vehicle_id"].shift(1)
        prev_vol = work["volume_liters"].shift(1).fillna(0.0).to_numpy(dtype=np.float64)
        prev_station = work["station_name"].shift(1).fillna("")
        same_veh = (work["vehicle_id"] == prev_vid).to_numpy(dtype=np.bool_)
        same_station = same_veh & (work["station_name"] == prev_station).to_numpy(dtype=np.bool_)
        is_split_pump_fill = (
            has_prior
            & same_station
            & (effective_delta_h <= 0.33)
            & ((prev_vol + vols) <= (1.15 * veh_p95_vol))
        )

        # Araç bazlı EWMA Litre/Saat yoğunluk kayması
        safe_gap_for_rate = np.where(
            is_split_pump_fill, veh_median_gap, np.maximum(effective_delta_h, 1.0)
        )
        burn_rate_proxy = vols / safe_gap_for_rate
        ewma_rate_arr = np.zeros(n, dtype=np.float64)
        ewma_drift_breach = np.zeros(n, dtype=np.bool_)
        for _vid, grp in work.groupby("vehicle_id", sort=False):
            idx = grp.index.to_numpy()
            r_vec = burn_rate_proxy[idx]
            med_r = float(np.median(r_vec))
            mad_r = max(1.4826 * float(np.median(np.abs(r_vec - med_r))), med_r * 0.10, 0.5)
            capped_r = np.clip(r_vec, 0.0, med_r + 3.5 * mad_r)
            ew_r = compute_ewma_series(capped_r, alpha=0.30, baseline=med_r)
            ewma_rate_arr[idx] = ew_r
            t_steps = np.arange(1, r_vec.size + 1, dtype=np.float64)
            ew_factor = np.sqrt((0.30 / 1.70) * (1.0 - np.power(0.70, 2.0 * t_steps)))
            ew_ucl = med_r + 2.85 * mad_r * ew_factor
            if r_vec.size >= 4:
                for k in range(3, r_vec.size):
                    if (
                        ew_r[k] > ew_r[k - 1] > ew_r[k - 2]
                        and ew_r[k] > ew_ucl[k]
                        and r_vec[k] > med_r + mad_r
                    ):
                        ewma_drift_breach[idx[k]] = True

        lambda_rate = 1.0 / np.maximum(veh_median_gap, 4.0)
        poisson_early_prob = stats.expon.cdf(effective_delta_h, scale=1.0 / lambda_rate)

        min_h = self._settings.diesel_min_full_tank_interval_hours
        heavy_l = self._settings.diesel_heavy_refuel_liters_threshold
        n_start = self._settings.diesel_night_start_hour
        n_end = self._settings.diesel_night_end_hour

        # Küçük veya büyük her depo sınıfına uyum sağlayan ölçek-duyarlı ağır dolum eşiği
        adaptive_heavy_vol = np.minimum(heavy_l, 0.70 * veh_p95_vol)

        rapid_refuel_breach = (
            has_prior
            & (~is_split_pump_fill)
            & (
                ((effective_delta_h <= min_h) & (vols >= adaptive_heavy_vol))
                | ((effective_delta_h <= 0.33) & ((prev_vol + vols) > (1.15 * veh_p95_vol)))
            )
        )
        night_breach = is_night & (hours_of_day >= n_start) & (hours_of_day < n_end)
        is_night = night_breach
        # Başka otobüsün tek fişi yerine aracın kendi fiziksel depo kapasitesi aşımı (tekil veya 60 dk kümülatif)
        single_overfill = vols > tank_envelope_l
        cumulative_60m_overfill = (
            has_prior
            & same_veh
            & (~is_split_pump_fill)
            & (effective_delta_h <= 1.0)
            & ((prev_vol + vols) > np.maximum(tank_envelope_l, 1.15 * veh_p95_vol))
        )
        tank_overfill_breach = single_overfill | cumulative_60m_overfill

        shortness_index = np.where(
            is_split_pump_fill,
            24.0 / np.maximum(veh_median_gap, 4.0),
            24.0 / np.maximum(effective_delta_h, 0.5),
        )

        feat_list = [
            vols,
            shortness_index,
            is_night.astype(np.float64),
            veh_vol_mad_z,
            ewma_rate_arr,
            station_counts / float(max(n, 1)),
        ]
        feat_keys = [
            "volume_liters",
            "refuel_frequency_index",
            "is_night_refuel",
            "vehicle_volume_mad_z",
            "ewma_hourly_burn_rate",
            "station_visit_share",
        ]
        feat_labels = [
            "Alınan Motorin (Litre)",
            "Kısa Aralık Sıklık Endeksi (24s/Δt)",
            "Gece Mesai Dışı Dolum (00:00-05:00)",
            "Aracın Kendi Hacim Sapması (Z)",
            "EWMA Saatlik Tüketim Yoğunluğu (L/saat)",
            "İstasyon Yoğunluk Payı",
        ]
        for col in extra_cols:
            feat_list.append(work[col].to_numpy(dtype=np.float64))
            feat_keys.append(col)
            feat_labels.append(col)

        x_mat = np.column_stack(feat_list)
        rule_mask = rapid_refuel_breach | night_breach | tank_overfill_breach | ewma_drift_breach

        xai_out = self._xai.fit_score_and_explain(
            feature_matrix=x_mat,
            feature_keys=feat_keys,
            feature_labels_tr=feat_labels,
            explain_mask=rule_mask | np.ones(n, dtype=np.bool_) if n <= 2000 else None,
        )

        final_mask = rule_mask | (
            xai_out.is_outlier_flags & (xai_out.risk_scores >= 0.80) & (veh_vol_mad_z > 3.2)
        )
        missing_shap = [
            int(i) for i in np.flatnonzero(final_mask) if int(i) not in xai_out.shap_by_row_index
        ]
        if missing_shap:
            xai_out = self._xai.fit_score_and_explain(
                feature_matrix=x_mat,
                feature_keys=feat_keys,
                feature_labels_tr=feat_labels,
                explain_mask=final_mask,
            )

        anomalies: list[AnomalyRecordDTO] = []
        for idx in np.flatnonzero(final_mask):
            i = int(idx)
            row = work.iloc[i]
            rules: list[str] = []
            reasons_tr: list[str] = []
            ts_val = row["refuel_timestamp"]
            hh_mm = ts_val.strftime("%H:%M") if hasattr(ts_val, "strftime") else str(ts_val)[11:16]

            if bool(tank_overfill_breach[i]):
                rules.append("TANK_CAPACITY_OVERFILL")
                if bool(single_overfill[i]):
                    reasons_tr.append(
                        f"Fiziksel depo zarfı aşımı: tek fişte {vols[i]:.1f} L motorin yazıldı (bu aracın üst depo sınırı ~{tank_envelope_l[i]:.0f} L)"
                    )
                else:
                    reasons_tr.append(
                        f"60 dakika içinde ardışık dolumlarla toplam {prev_vol[i] + vols[i]:.1f} L motorin kaydedildi (aracın tek depo sınırı ~{tank_envelope_l[i]:.0f} L)"
                    )
            if bool(rapid_refuel_breach[i]):
                rules.append("POISSON_RAPID_REFUEL")
                reasons_tr.append(
                    f"Kısa aralıkla tekrar dolum: önceki alımdan yalnızca {effective_delta_h[i]:.1f} saat sonra {vols[i]:.1f} L yakıt alındı"
                )
            if bool(night_breach[i]):
                rules.append("NIGHT_OUT_OF_HOURS_REFUEL")
                reasons_tr.append(f"Gece {hh_mm} mesai dışı saatte {vols[i]:.1f} L dolum yapıldı")
            if bool(ewma_drift_breach[i]):
                rules.append("EWMA_FREQUENCY_DRIFT")
                reasons_tr.append(
                    f"Aracın kendi geçmişine göre dolum sıklığı ve saatlik yakıt çekişi yükseldi ({ewma_rate_arr[i]:.1f} L/saat)"
                )
            if bool(xai_out.is_outlier_flags[i]):
                rules.append("ISOLATION_FOREST_OUTLIER")

            consensus_count = len(rules)
            ml_score = float(xai_out.risk_scores[i])
            if (
                "TANK_CAPACITY_OVERFILL" in rules
                or consensus_count >= 3
                or (
                    "POISSON_RAPID_REFUEL" in rules
                    and ("NIGHT_OUT_OF_HOURS_REFUEL" in rules or effective_delta_h[i] <= 3.5)
                )
            ):
                ml_score = max(ml_score, 0.94)
                severity = AnomalySeverity.CRITICAL
            elif "POISSON_RAPID_REFUEL" in rules or (consensus_count >= 2 and vols[i] >= heavy_l):
                ml_score = max(ml_score, 0.82)
                severity = AnomalySeverity.HIGH
            elif "NIGHT_OUT_OF_HOURS_REFUEL" in rules or "EWMA_FREQUENCY_DRIFT" in rules:
                ml_score = max(ml_score, 0.68 if vols[i] >= heavy_l else 0.58)
                severity = AnomalySeverity.MEDIUM
            else:
                severity = AnomalySeverity.HIGH if ml_score >= 0.84 else AnomalySeverity.MEDIUM

            contribs = xai_out.shap_by_row_index.get(i, [])
            explanation = format_turkish_shap_explanation(reasons_tr, contribs)

            if "TANK_CAPACITY_OVERFILL" in rules:
                if bool(single_overfill[i]):
                    excess_l = round(max(0.0, vols[i] - tank_envelope_l[i]), 2)
                else:
                    excess_l = round(max(0.0, (prev_vol[i] + vols[i]) - tank_envelope_l[i]), 2)
            elif "POISSON_RAPID_REFUEL" in rules:
                max_burnable = effective_delta_h[i] * 14.0
                excess_l = round(max(0.0, vols[i] - max_burnable), 2)
            elif "EWMA_FREQUENCY_DRIFT" in rules:
                excess_l = round(max(0.0, vols[i] - veh_median_vol[i]), 2)
            else:
                excess_l = 0.0

            anomalies.append(
                AnomalyRecordDTO(
                    engine_type=FuelType.DIESEL,
                    transaction_id=int(row["id"]),
                    vehicle_id=int(row["vehicle_id"]),
                    plate_number=str(row["plate_number"]),
                    triggered_rules=rules,
                    statistical_metric=round(float(1.0 - poisson_early_prob[i]), 4),
                    ml_risk_score=round(ml_score, 4),
                    severity=severity,
                    shap_contributions=contribs,
                    explanation_tr=explanation,
                    estimated_excess_fuel=excess_l,
                    metadata={
                        "refuel_timestamp": ts_val.isoformat()
                        if hasattr(ts_val, "isoformat")
                        else str(ts_val),
                        "station_name": str(row["station_name"]),
                        "volume_liters": round(float(vols[i]), 2),
                        "delta_hours": round(float(effective_delta_h[i]), 2)
                        if bool(has_prior[i])
                        else None,
                        "hour_of_day": int(hours_of_day[i]),
                        "vehicle_median_liters": round(float(veh_median_vol[i]), 2),
                        "tank_envelope_liters": round(float(tank_envelope_l[i]), 1),
                        "station_median_liters": round(float(station_medians[i]), 2),
                        "ewma_burn_rate": round(float(ewma_rate_arr[i]), 2),
                        "consensus_count": consensus_count,
                    },
                )
            )

        return anomalies
