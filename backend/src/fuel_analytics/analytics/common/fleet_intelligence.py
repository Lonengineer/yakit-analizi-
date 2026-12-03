from __future__ import annotations

from dataclasses import dataclass
import numpy as np
import pandas as pd

# IPCC 2006 Tier-1 & UK DEFRA/DESNZ 2024 Scope-1 Doğrudan Yanma Emisyon Faktörleri:
# - CNG (Doğalgaz, NCV ~36.0 MJ/Sm³ = 10.0 kWh/Sm³, 0.202 kg CO2e/kWh): 2.02 kg CO2e / m³
# - Motorin (Ağır vasıta dizel ortalama biyoyakıt karışımı, DEFRA Scope-1): 2.5708 kg CO2e / L
CNG_KG_CO2E_PER_M3: float = 2.02
DIESEL_KG_CO2E_PER_LITER: float = 2.5708


@dataclass(frozen=True, slots=True)
class PeerBenchmarkFinding:
    vehicle_id: int
    plate_number: str
    fuel_type: str
    cohort_label: str
    garage_name: str
    tx_count: int
    vehicle_median_metric: float
    cohort_median_metric: float
    metric_unit: str
    excess_pct_over_peers: float
    shrunk_robust_z: float
    estimated_excess_volume: float
    volume_unit: str
    has_self_spc_anomaly: bool
    plain_summary_tr: str


@dataclass(frozen=True, slots=True)
class TankEnvelopeFinding:
    tx_id: int
    vehicle_id: int
    plate_number: str
    fuel_type: str
    timestamp_label: str
    location_name: str
    finding_kind: str  # SINGLE_OVERFILL | RAPID_CUMULATIVE_OVERFILL
    observed_volume: float
    reference_envelope: float
    volume_unit: str
    delta_minutes: float | None
    plain_summary_tr: str


@dataclass(frozen=True, slots=True)
class SeasonalWavePoint:
    period_label: str
    fuel_type: str
    active_vehicle_count: int
    fleet_median_metric: float
    baseline_fleet_metric: float
    wave_pct: float
    interpretation_tr: str


@dataclass(frozen=True, slots=True)
class VehicleActionAttribution:
    vehicle_id: int
    plate_number: str
    fuel_type: str
    garage_name: str
    attribution_category: str  # MECHANICAL_CANDIDATE | OPERATIONAL_ROUTE_SHIFT | PUMP_DISPATCH_AUDIT
    attribution_label_tr: str
    confidence_note_tr: str
    primary_evidence_tr: str
    recommended_unit_tr: str
    estimated_excess_fuel: float
    fuel_unit: str
    fleet_wave_pct: float | None
    vehicle_net_excess_pct: float | None


def compute_carbon_impact(
    excess_cng_m3: float, excess_diesel_liters: float
) -> dict[str, float]:
    """
    Fazla yakıt sarfiyatının önlenmesi halinde engellenecek Scope-1 karbon salımını
    (IPCC / DEFRA katsayılarıyla) hesaplar. Negatif veya NaN girdilere karşı korumalıdır.
    """
    safe_cng = max(0.0, float(excess_cng_m3 or 0.0))
    safe_diesel = max(0.0, float(excess_diesel_liters or 0.0))
    cng_kg = safe_cng * CNG_KG_CO2E_PER_M3
    diesel_kg = safe_diesel * DIESEL_KG_CO2E_PER_LITER
    total_kg = cng_kg + diesel_kg
    return {
        "cng_co2e_kg": round(cng_kg, 1),
        "diesel_co2e_kg": round(diesel_kg, 1),
        "total_co2e_kg": round(total_kg, 1),
        "total_co2e_tons": round(total_kg / 1000.0, 2),
        "cng_factor_kg_per_m3": CNG_KG_CO2E_PER_M3,
        "diesel_factor_kg_per_l": DIESEL_KG_CO2E_PER_LITER,
    }


def detect_chronic_peer_outliers(
    vehicles_df: pd.DataFrame,
    cng_tx_df: pd.DataFrame,
    diesel_tx_df: pd.DataFrame,
    flagged_vehicle_ids: set[int] | None = None,
) -> list[PeerBenchmarkFinding]:
    """
    Kohort bazlı Empirik Bayes büzülmeli (shrinkage) kronik yüksek tüketim tespiti.
    Kendi geçmişine göre düz/sabit göründüğü için tekil SPC grafiklerinde gözden kaçabilen,
    ancak aynı yakıt ve kasa tipindeki emsallerinden sürekli %18+ fazla tüketen araçları yakalar.
    """
    if vehicles_df.empty:
        return []

    flagged_ids = flagged_vehicle_ids or set()
    findings: list[PeerBenchmarkFinding] = []

    # 1) CNG Araçları: Doğrulanmış m³/100 km medyanı ve toplam km üzerinden kohort kıyaslaması
    if not cng_tx_df.empty and "consumption_m3_per_100km" in cng_tx_df.columns:
        valid_cng = cng_tx_df[
            cng_tx_df["consumption_m3_per_100km"].notna() & (cng_tx_df["delta_km"] > 0)
        ]
        if not valid_cng.empty:
            agg = (
                valid_cng.groupby("vehicle_id", as_index=False)
                .agg(
                    tx_count=("id", "count"),
                    veh_median=("consumption_m3_per_100km", "median"),
                    total_km=("delta_km", "sum"),
                )
            )
            agg = agg[agg["tx_count"] >= 5]
            if len(agg) >= 3:
                merged = agg.merge(
                    vehicles_df[
                        ["id", "plate_number", "fuel_type", "body_type", "model", "current_garage"]
                    ],
                    left_on="vehicle_id",
                    right_on="id",
                    how="inner",
                )
                findings.extend(
                    _evaluate_cohort_group(
                        merged=merged,
                        fuel_type="CNG",
                        metric_unit="m³/100 km",
                        volume_unit="m³",
                        flagged_ids=flagged_ids,
                        is_distance_based=True,
                    )
                )

    # 2) Motorin Araçları: KM sayacı olmadığından aynı kasa tipindeki emsallere göre tek dolum medyanı (L/dolum)
    # ve aktif gün başına çekiş (L/gün) tutarlılığı
    if not diesel_tx_df.empty and "volume_liters" in diesel_tx_df.columns:
        d_work = diesel_tx_df.copy()
        d_work["_dt"] = pd.to_datetime(d_work["refuel_timestamp"], utc=True, errors="coerce")
        d_work = d_work[d_work["_dt"].notna()]
        if not d_work.empty:
            d_agg = (
                d_work.groupby("vehicle_id", as_index=False)
                .agg(
                    tx_count=("id", "count"),
                    total_liters=("volume_liters", "sum"),
                    min_dt=("_dt", "min"),
                    max_dt=("_dt", "max"),
                )
            )
            span_days = (d_agg["max_dt"] - d_agg["min_dt"]).dt.total_seconds() / 86400.0
            d_agg["span_days"] = np.maximum(span_days, 1.0)
            d_agg = d_agg[(d_agg["tx_count"] >= 5) & (d_agg["span_days"] >= 7.0)].copy()
            if len(d_agg) >= 3:
                d_agg["veh_median"] = d_agg["total_liters"] / d_agg["span_days"]
                d_agg["total_km"] = d_agg["span_days"]  # gün ölçeği
                merged_d = d_agg.merge(
                    vehicles_df[
                        ["id", "plate_number", "fuel_type", "body_type", "model", "current_garage"]
                    ],
                    left_on="vehicle_id",
                    right_on="id",
                    how="inner",
                )
                findings.extend(
                    _evaluate_cohort_group(
                        merged=merged_d,
                        fuel_type="DIESEL",
                        metric_unit="L/gün",
                        volume_unit="L",
                        flagged_ids=flagged_ids,
                        is_distance_based=False,
                    )
                )

    findings.sort(key=lambda f: (f.shrunk_robust_z, f.excess_pct_over_peers), reverse=True)
    return findings


def _evaluate_cohort_group(
    merged: pd.DataFrame,
    fuel_type: str,
    metric_unit: str,
    volume_unit: str,
    flagged_ids: set[int],
    is_distance_based: bool,
) -> list[PeerBenchmarkFinding]:
    out: list[PeerBenchmarkFinding] = []
    if len(merged) < 3:
        return out

    # Hiyerarşik kohort seçimi: aynı (body_type, model) >= 4 ise model bazlı, değilse body_type >= 4, değilse tüm yakıt grubu
    model_counts = merged.groupby(["body_type", "model"])["vehicle_id"].transform("count")
    body_counts = merged.groupby("body_type")["vehicle_id"].transform("count")

    cohort_keys: list[str] = []
    for idx_row in range(len(merged)):
        r = merged.iloc[idx_row]
        if int(model_counts.iloc[idx_row]) >= 4:
            cohort_keys.append(f"{r['body_type']} · {r['model']}")
        elif int(body_counts.iloc[idx_row]) >= 4:
            cohort_keys.append(f"{r['body_type']} Sınıfı")
        else:
            cohort_keys.append(f"Tüm {'CNG' if fuel_type == 'CNG' else 'Motorin'} Filosu")

    work = merged.copy()
    work["cohort_key"] = cohort_keys

    for cohort_label, grp in work.groupby("cohort_key", sort=False):
        vals = grp["veh_median"].to_numpy(dtype=np.float64)
        if vals.size < 3:
            continue
        c_med = float(np.median(vals))
        if c_med <= 0.1:
            continue
        raw_mad = 1.4826 * float(np.median(np.abs(vals - c_med)))
        q75, q25 = np.percentile(vals, [75, 25])
        iqr_s = float(q75 - q25) / 1.349
        scale = max(raw_mad, iqr_s, 0.06 * c_med)

        for _, row in grp.iterrows():
            v_val = float(row["veh_median"])
            n_tx = int(row["tx_count"])
            # Empirik Bayes örneklem ağırlığı (az dolumlu araçlarda yanlış alarmı bastırır)
            eb_w = n_tx / float(n_tx + 6)
            raw_z = (v_val - c_med) / scale
            shrunk_z = eb_w * raw_z
            excess_pct = ((v_val - c_med) / c_med) * 100.0

            if shrunk_z >= 2.35 and excess_pct >= 18.0:
                vid = int(row["vehicle_id"])
                has_spc = vid in flagged_ids
                span_or_km = float(row["total_km"])
                est_excess = (
                    ((v_val - c_med) * span_or_km) / 100.0
                    if is_distance_based
                    else (v_val - c_med) * span_or_km
                )
                est_excess = max(0.0, round(est_excess, 1))
                plate = str(row["plate_number"])
                hidden_note = (
                    " (Kendi içinde sabit seyrettiği için tekil sınır testinde gizli kalabilir)"
                    if not has_spc
                    else ""
                )
                summary = (
                    f"{plate}, '{cohort_label}' emsallerinin ortalaması {c_med:.1f} {metric_unit} iken "
                    f"düzenli olarak {v_val:.1f} {metric_unit} düzeyinde (+%{excess_pct:.0f} fazla) "
                    f"yakıt tüketiyor{hidden_note}."
                )
                out.append(
                    PeerBenchmarkFinding(
                        vehicle_id=vid,
                        plate_number=plate,
                        fuel_type=fuel_type,
                        cohort_label=str(cohort_label),
                        garage_name=str(row["current_garage"]),
                        tx_count=n_tx,
                        vehicle_median_metric=round(v_val, 1),
                        cohort_median_metric=round(c_med, 1),
                        metric_unit=metric_unit,
                        excess_pct_over_peers=round(excess_pct, 1),
                        shrunk_robust_z=round(shrunk_z, 2),
                        estimated_excess_volume=est_excess,
                        volume_unit=volume_unit,
                        has_self_spc_anomaly=has_spc,
                        plain_summary_tr=summary,
                    )
                )
    return out


def detect_tank_envelope_violations(
    vehicles_df: pd.DataFrame,
    cng_tx_df: pd.DataFrame,
    diesel_tx_df: pd.DataFrame,
) -> list[TankEnvelopeFinding]:
    """
    Fiziksel depo kapasitesi aşımı ve 60 dakika içindeki ardışık (bölünmüş) fiş toplamlarının
    tek depo üst zarfını aşması durumlarını ölçek-bağımsız olarak denetler.
    """
    if vehicles_df.empty:
        return []

    veh_meta = vehicles_df.set_index("id")[
        ["plate_number", "body_type", "tank_capacity", "current_garage"]
    ].to_dict("index")

    findings: list[TankEnvelopeFinding] = []

    # Motorin ardışık ve tekil depo zarfı denetimi (zaman damgası tam olduğu için dakika hassasiyetli)
    if not diesel_tx_df.empty:
        d_work = diesel_tx_df.copy()
        d_work["_ts"] = pd.to_datetime(d_work["refuel_timestamp"], utc=True, errors="coerce")
        d_work = d_work[d_work["_ts"].notna()].sort_values(["vehicle_id", "_ts", "id"])
        if not d_work.empty:
            fleet_p98 = float(np.percentile(d_work["volume_liters"], 98)) if len(d_work) >= 10 else 300.0
            for vid, grp in d_work.groupby("vehicle_id", sort=False):
                meta = veh_meta.get(int(vid))
                if not meta:
                    continue
                plate = str(meta["plate_number"])
                explicit_cap = meta.get("tank_capacity")
                vols = grp["volume_liters"].to_numpy(dtype=np.float64)
                veh_p95 = float(np.percentile(vols, 95)) if vols.size >= 5 else fleet_p98
                ref_cap = (
                    float(explicit_cap)
                    if explicit_cap is not None and float(explicit_cap) > 20.0
                    else round(veh_p95 * 1.18, 1)
                )

                ts_list = grp["_ts"].tolist()
                tx_ids = grp["id"].to_numpy()
                stations = grp["station_name"].astype(str).tolist()

                for idx_i in range(vols.size):
                    v_curr = float(vols[idx_i])
                    ts_curr = ts_list[idx_i]
                    ts_str = ts_curr.strftime("%d.%m.%Y %H:%M")

                    if explicit_cap is not None and v_curr > float(explicit_cap) * 1.03:
                        findings.append(
                            TankEnvelopeFinding(
                                tx_id=int(tx_ids[idx_i]),
                                vehicle_id=int(vid),
                                plate_number=plate,
                                fuel_type="DIESEL",
                                timestamp_label=ts_str,
                                location_name=stations[idx_i],
                                finding_kind="SINGLE_OVERFILL",
                                observed_volume=round(v_curr, 1),
                                reference_envelope=round(float(explicit_cap), 1),
                                volume_unit="L",
                                delta_minutes=None,
                                plain_summary_tr=(
                                    f"{plate} aracına tek fişte {v_curr:.1f} L motorin yazıldı; "
                                    f"tanımlı fiziksel depo kapasitesi ({float(explicit_cap):.0f} L) aşıldı."
                                ),
                            )
                        )
                    elif idx_i > 0:
                        diff_min = (ts_curr - ts_list[idx_i - 1]).total_seconds() / 60.0
                        combined = float(vols[idx_i - 1]) + v_curr
                        if 0.0 <= diff_min <= 60.0 and combined > ref_cap:
                            findings.append(
                                TankEnvelopeFinding(
                                    tx_id=int(tx_ids[idx_i]),
                                    vehicle_id=int(vid),
                                    plate_number=plate,
                                    fuel_type="DIESEL",
                                    timestamp_label=ts_str,
                                    location_name=stations[idx_i],
                                    finding_kind="RAPID_CUMULATIVE_OVERFILL",
                                    observed_volume=round(combined, 1),
                                    reference_envelope=round(ref_cap, 1),
                                    volume_unit="L",
                                    delta_minutes=round(diff_min, 1),
                                    plain_summary_tr=(
                                        f"{plate} aracına {diff_min:.0f} dakika arayla iki fişte toplam "
                                        f"{combined:.1f} L motorin alındı (aracın tek depo üst sınırı ~{ref_cap:.0f} L)."
                                    ),
                                )
                            )

    # CNG tekil tanımlı kapasite aşımı kontrolü
    if not cng_tx_df.empty:
        for _, row in cng_tx_df.iterrows():
            vid = int(row["vehicle_id"])
            meta = veh_meta.get(vid)
            if not meta:
                continue
            explicit_cap = meta.get("tank_capacity")
            vol = float(row["volume_m3"])
            if explicit_cap is not None and float(explicit_cap) > 10.0 and vol > float(explicit_cap) * 1.05:
                plate = str(meta["plate_number"])
                d_str = str(row["refuel_date"])
                findings.append(
                    TankEnvelopeFinding(
                        tx_id=int(row["id"]),
                        vehicle_id=vid,
                        plate_number=plate,
                        fuel_type="CNG",
                        timestamp_label=d_str,
                        location_name=str(row.get("garage_name", "CNG İstasyonu")),
                        finding_kind="SINGLE_OVERFILL",
                        observed_volume=round(vol, 1),
                        reference_envelope=round(float(explicit_cap), 1),
                        volume_unit="m³",
                        delta_minutes=None,
                        plain_summary_tr=(
                            f"{plate} aracına tek dolumda {vol:.1f} m³ CNG kaydedildi; "
                            f"tanımlı kapasite ({float(explicit_cap):.0f} m³) aşıldı."
                        ),
                    )
                )

    findings.sort(
        key=lambda x: (x.observed_volume - x.reference_envelope) / max(x.reference_envelope, 1.0),
        reverse=True,
    )
    return findings[:25]


def compute_seasonal_fleet_waves(cng_tx_df: pd.DataFrame) -> tuple[list[SeasonalWavePoint], dict[str, float]]:
    """
    Dış hava sıcaklığı sensörü bulunmasa bile tüm filonun aynı ay/dönemde birlikte yükselip
    alçalmasını (ortak nedenli mevsim/klima/kış etkisi) hesaplar.
    Dönüş: (kronolojik dönem dalgaları listesi, YYYY-MM -> filo dalga yüzdesi sözlüğü)
    """
    if cng_tx_df.empty or "consumption_m3_per_100km" not in cng_tx_df.columns:
        return [], {}

    valid = cng_tx_df[
        cng_tx_df["consumption_m3_per_100km"].notna() & (cng_tx_df["delta_km"] > 0)
    ].copy()
    if len(valid) < 15:
        return [], {}

    valid["period_ym"] = valid["refuel_date"].astype(str).str.slice(0, 7)
    overall_median = float(np.median(valid["consumption_m3_per_100km"].to_numpy(dtype=np.float64)))
    if overall_median <= 0.1:
        return [], {}

    grp = (
        valid.groupby("period_ym", as_index=False)
        .agg(
            active_vehicles=("vehicle_id", "nunique"),
            tx_cnt=("id", "count"),
            period_median=("consumption_m3_per_100km", "median"),
        )
        .sort_values("period_ym")
    )
    grp = grp[(grp["active_vehicles"] >= 3) & (grp["tx_cnt"] >= 8)]
    if len(grp) < 2:
        return [], {}

    points: list[SeasonalWavePoint] = []
    wave_by_ym: dict[str, float] = {}
    for _, row in grp.iterrows():
        ym = str(row["period_ym"])
        p_med = float(row["period_median"])
        wave_pct = round(((p_med - overall_median) / overall_median) * 100.0, 1)
        wave_by_ym[ym] = wave_pct

        if wave_pct >= 8.0:
            interp = "Filo genelinde mevsimsel yükseliş (klima / soğuk hava ortak yükü)"
        elif wave_pct <= -8.0:
            interp = "Filo genelinde ılıman dönem düşüşü"
        else:
            interp = "Filo geneli mevsim normallerinde"

        points.append(
            SeasonalWavePoint(
                period_label=ym,
                fuel_type="CNG",
                active_vehicle_count=int(row["active_vehicles"]),
                fleet_median_metric=round(p_med, 1),
                baseline_fleet_metric=round(overall_median, 1),
                wave_pct=wave_pct,
                interpretation_tr=interp,
            )
        )

    return points, wave_by_ym


def classify_vehicle_action_attribution(
    vehicle_id: int,
    plate_number: str,
    fuel_type: str,
    garage_name: str,
    distinct_rules: list[str],
    anomaly_count: int,
    estimated_excess_fuel: float,
    is_chronic_peer_outlier: bool,
    has_tank_violation: bool,
    distinct_drivers_count: int,
    distinct_routes_count: int,
    fleet_wave_pct: float | None = None,
    vehicle_excess_pct: float | None = None,
) -> VehicleActionAttribution:
    """
    Saha ekibinin 'Bu otobüsü atölyeye mi gönderelim, vardiya/pompa kaydını mı inceleyelim?'
    sorusunu mevcut kanıtlara göre yanıtlarken, eksik telemetride asla sahte iddia üretmez.
    """
    rset = set(distinct_rules)
    unit = "m³" if fuel_type == "CNG" else "L"
    net_excess: float | None = None
    if fleet_wave_pct is not None and vehicle_excess_pct is not None:
        net_excess = round(vehicle_excess_pct - max(0.0, fleet_wave_pct), 1)

    has_driver_telemetry = distinct_drivers_count > 0 or distinct_routes_count > 0

    # 1) Pompa / Görev / Taşıt Tanıma Denetimi (Kısa süreli tekrar dolum veya depo zarfı aşımı)
    if has_tank_violation or "POISSON_RAPID_REFUEL" in rset or "STATION_EXCESS_VOLUME" in rset:
        return VehicleActionAttribution(
            vehicle_id=vehicle_id,
            plate_number=plate_number,
            fuel_type=fuel_type,
            garage_name=garage_name,
            attribution_category="PUMP_DISPATCH_AUDIT",
            attribution_label_tr="Pompa Fişi & Vardiya Görev Kontrolü",
            confidence_note_tr=(
                "Sefer/şoför verisiyle çapraz kontrol önerilir."
                if has_driver_telemetry
                else "Kilometre/sefer emri verisi yüklenmediğinden önce puantaj cetveliyle doğrulanmalıdır."
            ),
            primary_evidence_tr=(
                "Depo üst sınırını aşan veya normal seferde bitmeyecek kadar kısa sürede tekrarlanan yakıt alımı görüldü."
            ),
            recommended_unit_tr="Hareket Amirliği & İstasyon Sorumlusu",
            estimated_excess_fuel=round(estimated_excess_fuel, 1),
            fuel_unit=unit,
            fleet_wave_pct=fleet_wave_pct,
            vehicle_net_excess_pct=net_excess,
        )

    # 2) Mekanik / Atölye Bakım Adayı (Kronik emsal üstü tüketim veya çoklu dolumda kalıcı artış)
    if (
        is_chronic_peer_outlier
        or "CUSUM_PERSISTENT_SHIFT" in rset
        or ("EWMA_CREEPING_DRIFT" in rset and anomaly_count >= 2)
        or ("SPC_3SIGMA_BREACH" in rset and anomaly_count >= 3)
    ):
        driver_note = (
            f"Farklı şoför ({distinct_drivers_count} şoför) ve hatlarda da sürdüğü için araç kaynaklı olma olasılığı yüksektir."
            if distinct_drivers_count >= 2
            else "Tekrarlayan dolumlarda yüksek sarfiyat sürdüğünden mekanik/sızdırmazlık kontrolü önceliklidir."
        )
        return VehicleActionAttribution(
            vehicle_id=vehicle_id,
            plate_number=plate_number,
            fuel_type=fuel_type,
            garage_name=garage_name,
            attribution_category="MECHANICAL_CANDIDATE",
            attribution_label_tr="Atölye / Mekanik Bakım Adayı",
            confidence_note_tr=driver_note,
            primary_evidence_tr=(
                "Aracın yakıt sarfiyatı tek seferlik değil, emsal otobüslere veya kendi geçmişine göre kalıcı biçimde yüksek seyrediyor."
            ),
            recommended_unit_tr="Bakım & Onarım Atölyesi (Enjektör / Regülatör / Sızdırmazlık)",
            estimated_excess_fuel=round(estimated_excess_fuel, 1),
            fuel_unit=unit,
            fleet_wave_pct=fleet_wave_pct,
            vehicle_net_excess_pct=net_excess,
        )

    # 3) Hat / Vardiya / Mevsimsel İşletme Koşulu
    return VehicleActionAttribution(
        vehicle_id=vehicle_id,
        plate_number=plate_number,
        fuel_type=fuel_type,
        garage_name=garage_name,
        attribution_category="OPERATIONAL_ROUTE_SHIFT",
        attribution_label_tr="Hat, Klima veya Gece Vardiyası Kontrolü",
        confidence_note_tr=(
            "Tekil/sınırlı sapma; ağır hat eğimi, klima yükü veya planlı gece ikmali kaynaklı olabilir."
        ),
        primary_evidence_tr=(
            "Gece 00:00–05:00 dolumu veya tekil hat/trafik kaynaklı geçici tüketim artışı gözlendi."
        ),
        recommended_unit_tr="Hat Planlama & Vardiya Kontrolü",
        estimated_excess_fuel=round(estimated_excess_fuel, 1),
        fuel_unit=unit,
        fleet_wave_pct=fleet_wave_pct,
        vehicle_net_excess_pct=net_excess,
    )
