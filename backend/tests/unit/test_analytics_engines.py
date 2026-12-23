from __future__ import annotations

import numpy as np
import pandas as pd
import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from fuel_analytics.analytics.cng.engine import CngAnomalyEngine, compute_ewma_series
from fuel_analytics.analytics.common.benford import (
    BENFORD_EXPECTED_PROBS,
    evaluate_benford_law,
    extract_leading_digits,
)
from fuel_analytics.analytics.diesel.engine import DieselAnomalyEngine
from fuel_analytics.analytics.orchestrator import AnalyticsOrchestratorService
from fuel_analytics.core.exceptions import FuelEngineIsolationError
from fuel_analytics.db.models import AnomalyDetection, ForensicBenfordReport
from fuel_analytics.domain.enums import FuelType, SourceFileType
from fuel_analytics.ingestion.pipeline import IngestionPipelineService
from fuel_analytics.ingestion.synthetic_generator import generate_synthetic_fleet_bundle


def test_benford_leading_digits_and_manipulation_detection() -> None:
    """Doğal lognormal veride uyum, yapay 7/8 yığılmasında adli şüphe tespitini doğrular."""
    rng = np.random.default_rng(101)
    natural_vals = rng.lognormal(mean=4.5, sigma=1.4, size=600)
    res_nat = evaluate_benford_law(natural_vals, fuel_type=FuelType.DIESEL, scope_name="Doğal")
    assert not res_nat.is_manipulated_suspect
    assert abs(sum(BENFORD_EXPECTED_PROBS.values()) - 1.0) < 1e-9

    # Yapay olarak 7 ve 8 ile başlayan sahte fişler
    fake_vals = np.array([72.5, 84.1, 78.9, 81.2] * 30, dtype=np.float64)
    digits = extract_leading_digits(fake_vals)
    assert set(digits.tolist()) == {7, 8}
    res_fake = evaluate_benford_law(fake_vals, fuel_type=FuelType.DIESEL, scope_name="Şüpheli")
    assert res_fake.is_manipulated_suspect
    assert "ADLİ UYARI" in res_fake.report_tr


def test_ewma_creeping_drift_formula() -> None:
    """EWMA özyinelemeli formülünün (Z_t = alpha*x_t + (1-alpha)*Z_{t-1}) kesinliğini doğrular."""
    arr = np.array([40.0, 42.0, 44.0], dtype=np.float64)
    ewma = compute_ewma_series(arr, alpha=0.5, baseline=40.0)
    # t=1: 0.5*40 + 0.5*40 = 40.0
    # t=2: 0.5*42 + 0.5*40 = 41.0
    # t=3: 0.5*44 + 0.5*41 = 42.5
    assert np.allclose(ewma, [40.0, 41.0, 42.5])


def test_cng_and_diesel_strict_isolation_guards() -> None:
    """CNG motoruna Motorin, Motorin motoruna CNG verisi verilirse hata fırlatıldığını doğrular."""
    cng_engine = CngAnomalyEngine()
    diesel_engine = DieselAnomalyEngine()

    bad_cng_df = pd.DataFrame(
        [{"id": 1, "vehicle_id": 1, "fuel_type": "DIESEL", "consumption_m3_per_100km": 40.0, "delta_km": 200.0}]
    )
    with pytest.raises(FuelEngineIsolationError):
        cng_engine.analyze_dataframe(bad_cng_df)

    bad_diesel_df = pd.DataFrame(
        [{"id": 1, "vehicle_id": 1, "fuel_type": "CNG", "volume_liters": 150.0}]
    )
    with pytest.raises(FuelEngineIsolationError):
        diesel_engine.analyze_dataframe(bad_diesel_df)


async def test_end_to_end_orchestrator_detects_cng_and_diesel_anomalies_with_turkish_shap(
    db_session: AsyncSession,
) -> None:
    """
    999 ikmallik referans veri setinde:
      - Karsan SPC >3 sigma ve EWMA sinsi artış anomalilerini
      - Mercedes 4 saatlik mükerrer dolum, gece 03:15 dolumu ve Kuzey İstasyonu Benford şüphesini
      - Türkçe SHAP açıklamalarıyla birlikte yakaladığını doğrular.
    """
    bundle = generate_synthetic_fleet_bundle(bus_count=20, include_anomalies=True)
    ing = IngestionPipelineService(db_session)
    await ing.ingest_records("karne.csv", bundle.fleet_summary_rows, SourceFileType.FLEET_SUMMARY)
    await ing.ingest_records("cng.csv", bundle.cng_rows, SourceFileType.CNG_TRANSACTIONS)
    await ing.ingest_records("diesel.csv", bundle.diesel_rows, SourceFileType.DIESEL_TRANSACTIONS)

    orch = AnalyticsOrchestratorService(db_session)
    summary = await orch.run_full_phase1_analysis()

    assert summary.cng_transactions_analyzed == 453
    assert summary.diesel_transactions_analyzed == 546
    assert summary.cng_anomalies_found >= 2
    assert summary.diesel_anomalies_found >= 2
    assert summary.benford_suspect_scopes >= 1

    anomalies = list((await db_session.execute(select(AnomalyDetection))).scalars().all())
    cng_rules = {r for a in anomalies if a.engine_type == "CNG" for r in a.triggered_rules_json}
    diesel_rules = {r for a in anomalies if a.engine_type == "DIESEL" for r in a.triggered_rules_json}

    assert "SPC_3SIGMA_BREACH" in cng_rules
    assert "EWMA_CREEPING_DRIFT" in cng_rules
    assert "POISSON_RAPID_REFUEL" in diesel_rules
    assert "NIGHT_OUT_OF_HOURS_REFUEL" in diesel_rules

    # Tüm anomalilerde Türkçe açıklama ve SHAP katkıları bulunmalı
    for anom in anomalies:
        assert len(anom.explanation_tr) > 15
        assert 0.0 <= anom.ml_risk_score <= 1.0
        assert len(anom.shap_values_json) >= 3

    benfords = list((await db_session.execute(select(ForensicBenfordReport))).scalars().all())
    kuzey = [b for b in benfords if b.scope_name == "Kuzey İstasyonu"]
    assert len(kuzey) == 1
    assert kuzey[0].is_manipulated_suspect is True


def test_cng_short_distance_isolation_and_cusum_memory_non_poisoning() -> None:
    """
    1) <25 km kısa mesafe yüksek gaz dolumunun SHORT_DISTANCE olarak izole edildiğini,
    2) Tek günlük ani bir sıçramanın yalnızca o gün SPC_3SIGMA_BREACH üretip
       sonraki 60 normal iş gününde CUSUM/EWMA yanlış pozitif zinciri yaratmadığını doğrular.
    """
    from datetime import date, timedelta

    from fuel_analytics.domain.enums import OdometerStatus
    from fuel_analytics.ingestion.monotonicity import apply_odometer_monotonicity_filter
    from fuel_analytics.ingestion.validators import CngRawRowSchema

    rng = np.random.default_rng(2026)
    base_day = date(2026, 1, 1)
    km = 100_000.0
    valid_tuples = []

    for day_idx in range(70):
        d = base_day + timedelta(days=day_idx)
        if day_idx == 5:
            # Garaj içi 3 km manevra sonrası tam dolum -> SHORT_DISTANCE olarak izole edilmeli
            km += 3.0
            vol = 240.0
        elif day_idx == 20:
            # Tek günlük gerçek mekanik/saha sıçraması (72 m³/100km)
            km += 250.0
            vol = 180.0
        else:
            step_km = 260.0
            km += step_km
            rate = 39.0 + 1.1 * float(np.sin(day_idx * 0.7))
            vol = round((step_km * rate) / 100.0, 2)

        valid_tuples.append(
            (
                day_idx + 1,
                CngRawRowSchema(
                    plate_number="ARC_TEST01",
                    refuel_date=d,
                    garage_name="YAZIR",
                    volume_m3=vol,
                    odometer_km=km,
                ),
                {},
            )
        )

    processed, warnings = apply_odometer_monotonicity_filter(valid_tuples)
    assert processed[5].odometer_status == OdometerStatus.SHORT_DISTANCE
    assert processed[5].consumption_m3_per_100km is None
    assert any(w.error_code == "ODOMETER_SHORT_DISTANCE_SPIKE" for w in warnings)

    df = pd.DataFrame(
        [
            {
                "id": p.row_index,
                "vehicle_id": 1,
                "plate_number": p.schema.plate_number,
                "fuel_type": "CNG",
                "refuel_date": p.schema.refuel_date,
                "garage_name": p.schema.garage_name,
                "volume_m3": p.schema.volume_m3,
                "odometer_km": p.schema.odometer_km,
                "delta_km": p.delta_km,
                "consumption_m3_per_100km": p.consumption_m3_per_100km,
            }
            for p in processed
        ]
    )
    engine = CngAnomalyEngine()
    anomalies = engine.analyze_dataframe(df)
    flagged_tx_ids = {a.transaction_id for a in anomalies}

    # 21 numaralı işlem (day_idx=20) yakalanmalı, ancak sonraki 49 normal günde hafıza zehirlenmesi olmamalı
    assert 21 in flagged_tx_ids
    trailing_false_positives = [tid for tid in flagged_tx_ids if tid > 22]
    assert len(trailing_false_positives) == 0


def test_diesel_split_pump_fill_protection_vs_rapid_refuel_fraud() -> None:
    """
    Aynı istasyonda <30 dk içinde yapılan normal bölünmüş pompa fişinin (130L + 85L = 215L)
    yanlış alarm üretmediğini, buna karşılık depo üstü çift çekişin (250L + 230L = 480L)
    ve 3.5 saat sonraki mükerrer dolumun yakalandığını doğrular.
    """
    from datetime import UTC, datetime, timedelta

    base_ts = datetime(2026, 5, 1, 14, 0, tzinfo=UTC)
    rows = []
    curr = base_ts
    for idx in range(1, 26):
        curr = curr + timedelta(hours=24)
        rows.append(
            {
                "id": idx,
                "vehicle_id": 10,
                "plate_number": "ARC_DSL01",
                "fuel_type": "DIESEL",
                "refuel_timestamp": curr,
                "station_name": "IST_05",
                "volume_liters": 205.0,
                "delta_hours": 24.0,
                "hour_of_day": curr.hour,
                "is_night_refuel": False,
            }
        )

    # 1) Masum pompa tabancası atması: 10 dk sonra aynı istasyonda kalan 85 L tamamlandı (120+85=205 <= 1.15*P95)
    rows[-5]["volume_liters"] = 120.0
    split_ts = rows[-5]["refuel_timestamp"] + timedelta(minutes=10)
    rows.insert(
        len(rows) - 4,
        {
            "id": 901,
            "vehicle_id": 10,
            "plate_number": "ARC_DSL01",
            "fuel_type": "DIESEL",
            "refuel_timestamp": split_ts,
            "station_name": "IST_05",
            "volume_liters": 85.0,
            "delta_hours": round(10.0 / 60.0, 3),
            "hour_of_day": split_ts.hour,
            "is_night_refuel": False,
        },
    )

    # 2) Depo kapasitesini aşan 10 dk aralıklı çift çekiş suistimali (180+180=360 > 1.15*205)
    over_ts = rows[-3]["refuel_timestamp"] + timedelta(minutes=10)
    rows[-3]["volume_liters"] = 180.0
    rows.insert(
        len(rows) - 2,
        {
            "id": 903,
            "vehicle_id": 10,
            "plate_number": "ARC_DSL01",
            "fuel_type": "DIESEL",
            "refuel_timestamp": over_ts,
            "station_name": "IST_05",
            "volume_liters": 180.0,
            "delta_hours": round(10.0 / 60.0, 3),
            "hour_of_day": over_ts.hour,
            "is_night_refuel": False,
        },
    )

    # 3) Gerçek suistimal: 3.5 saat sonra tekrar 210 L ağır dolum
    fraud_ts = rows[-1]["refuel_timestamp"] + timedelta(hours=3, minutes=30)
    rows.append(
        {
            "id": 902,
            "vehicle_id": 10,
            "plate_number": "ARC_DSL01",
            "fuel_type": "DIESEL",
            "refuel_timestamp": fraud_ts,
            "station_name": "IST_05",
            "volume_liters": 210.0,
            "delta_hours": 3.5,
            "hour_of_day": fraud_ts.hour,
            "is_night_refuel": False,
        },
    )

    engine = DieselAnomalyEngine()
    anoms = engine.analyze_dataframe(pd.DataFrame(rows))
    by_tx = {a.transaction_id: a for a in anoms}
    assert 901 not in by_tx
    assert 903 in by_tx
    assert 902 in by_tx
    assert "POISSON_RAPID_REFUEL" in by_tx[902].triggered_rules


def test_benford_bounded_tank_second_digit_calibration_across_scales() -> None:
    """
    1) Çarpımsal fiziksel yakıt çekişinde (V = tüketim_oranı * mesafe / 100, tek mertebeli [45, 340] L depo)
       hem küçük örneklemde (N=40) hem büyük örneklemde (N=5000) 2. basamak Benford uyumunu,
    2) Dar aralığa sıkıştırılmış sahte/sentetik Gauss üretiminin (ör. N(260, 15)) ise
       Nigrini 2. basamak testi tarafından yakalandığını doğrular.
    """
    rng = np.random.default_rng(77)
    distances = rng.lognormal(mean=np.log(240.0), sigma=0.38, size=5000)
    burn_rates = rng.lognormal(mean=np.log(68.0), sigma=0.28, size=5000)
    natural_tank_large = np.clip((distances * burn_rates) / 100.0, 45.0, 340.0)

    res_large = evaluate_benford_law(
        natural_tank_large, fuel_type=FuelType.DIESEL, scope_name="Doğal Fiziksel Depo"
    )
    assert "0" in res_large.expected_freq  # Tek mertebede 2. basamak modu (0..9)
    assert res_large.is_manipulated_suspect is False

    res_week = evaluate_benford_law(
        natural_tank_large[:40], fuel_type=FuelType.DIESEL, scope_name="Son 7 Gün"
    )
    assert res_week.is_manipulated_suspect is False

    # Sentetik / masa başı dar Gauss uydurması -> Benford dışı olarak yakalanmalı!
    synthetic_fake_gaussian = rng.normal(loc=260.0, scale=15.0, size=1000)
    res_synth = evaluate_benford_law(
        synthetic_fake_gaussian, fuel_type=FuelType.CNG, scope_name="Sentetik Veri"
    )
    assert res_synth.is_manipulated_suspect is True


def test_mixed_vehicle_classes_scale_invariance() -> None:
    """
    Aynı filoda hem düşük tüketimli midibüs (~18 m³/100km) hem yüksek tüketimli körüklü otobüs
    (~85 m³/100km) bulunduğunda sabit eşik kullanmaksızın her aracın kendi rejiminde
    doğru değerlendirildiğini doğrular.
    """
    from datetime import date, timedelta

    rows = []
    tx_id = 1
    base_d = date(2026, 3, 1)
    for vid, plate, base_cons in [(1, "MIDIBUS_01", 18.0), (2, "KORUKLU_01", 85.0)]:
        km = 50_000.0
        for step in range(30):
            km += 220.0
            c_val = base_cons + 0.5 * float(np.sin(step))
            if step == 25:
                # Her iki araçta kendi ölçeğinin +%45 üstünde gerçek anomali!
                c_val = base_cons * 1.45
            vol = round((220.0 * c_val) / 100.0, 2)
            rows.append(
                {
                    "id": tx_id,
                    "vehicle_id": vid,
                    "plate_number": plate,
                    "fuel_type": "CNG",
                    "refuel_date": base_d + timedelta(days=step),
                    "garage_name": "MERKEZ",
                    "volume_m3": vol,
                    "odometer_km": km,
                    "delta_km": 220.0,
                    "consumption_m3_per_100km": round(c_val, 3),
                }
            )
            tx_id += 1

    anoms = CngAnomalyEngine().analyze_dataframe(pd.DataFrame(rows))
    flagged_plates = {a.plate_number for a in anoms}
    # Midibüsteki 26.1 m³/100km (normal körüklüden çok düşük olmasına rağmen!) yakalanmalı,
    # körüklü otobüsün normal 85 m³/100km günleri ise yanlış alarm üretmemeli!
    assert "MIDIBUS_01" in flagged_plates
    assert "KORUKLU_01" in flagged_plates
    assert len(anoms) == 2


def test_diesel_physical_tank_overfill_replaces_cross_bus_station_comparison() -> None:
    """
    1) Karma bir istasyonda küçük depolu otobüsler (120 L) yanında büyük depolu ama düzenli
       240 L alan başka bir otobüs 'istasyon ortalamasından fazla aldı' diye yanlış etiketlenmez.
    2) Buna karşılık ~220 L depolu bir araca tek fişte 540 L yazılması (fiziksel imkânsız)
       TANK_CAPACITY_OVERFILL (CRITICAL) olarak yakalanır.
    3) Tek başına gece 02:30 dolumunun sahte yakıt kaybı (estimated_excess_fuel > 0) üretmediğini doğrular.
    """
    from datetime import UTC, datetime, timedelta

    base_ts = datetime(2026, 6, 1, 13, 0, tzinfo=UTC)
    rows = []
    tx_id = 1

    # 3 adet küçük depolu (120 L) düzenli otobüs
    for vid in (1, 2, 3):
        ts = base_ts
        for step in range(18):
            ts = ts + timedelta(hours=24)
            rows.append(
                {
                    "id": tx_id,
                    "vehicle_id": vid,
                    "plate_number": f"SML_{vid}",
                    "fuel_type": "DIESEL",
                    "body_type": "Standart",
                    "model": "MDL_04",
                    "tank_capacity": None,
                    "refuel_timestamp": ts,
                    "station_name": "KARMA_IST",
                    "volume_liters": 118.0 + (step % 4),
                    "delta_hours": 24.0,
                    "hour_of_day": ts.hour,
                    "is_night_refuel": False,
                }
            )
            tx_id += 1

    # Büyük depolu otobüs: her gün düzenli 240 L alır -> başkasının 120 L alımı yüzünden cezalandırılmamalı!
    ts_big = base_ts
    for step in range(18):
        ts_big = ts_big + timedelta(hours=24)
        is_night_tx = step == 10
        cur_ts = ts_big.replace(hour=2) if is_night_tx else ts_big
        rows.append(
            {
                "id": tx_id,
                "vehicle_id": 4,
                "plate_number": "BIG_240",
                "fuel_type": "DIESEL",
                "body_type": "Körüklü",
                "model": "MDL_01",
                "tank_capacity": 320.0,
                "refuel_timestamp": cur_ts,
                "station_name": "KARMA_IST",
                "volume_liters": 240.0 + (step % 5),
                "delta_hours": 24.0,
                "hour_of_day": cur_ts.hour,
                "is_night_refuel": is_night_tx,
            }
        )
        tx_id += 1

    # 540 L fiziksel depo aşımı (tek fişte)
    rows.append(
        {
            "id": 9991,
            "vehicle_id": 4,
            "plate_number": "BIG_240",
            "fuel_type": "DIESEL",
            "body_type": "Körüklü",
            "model": "MDL_01",
            "tank_capacity": 320.0,
            "refuel_timestamp": ts_big + timedelta(hours=24),
            "station_name": "KARMA_IST",
            "volume_liters": 540.0,
            "delta_hours": 24.0,
            "hour_of_day": 13,
            "is_night_refuel": False,
        }
    )

    anoms = DieselAnomalyEngine().analyze_dataframe(pd.DataFrame(rows))
    big_anoms = [a for a in anoms if a.plate_number == "BIG_240"]
    by_tx = {a.transaction_id: a for a in big_anoms}

    # Düzenli 240 L alımların hiçbiri (tekil gece kaydı hariç) hacim nedeniyle işaretlenmemeli
    assert 9991 in by_tx
    assert "TANK_CAPACITY_OVERFILL" in by_tx[9991].triggered_rules
    assert "STATION_EXCESS_VOLUME" not in by_tx[9991].triggered_rules
    assert by_tx[9991].severity.value == "CRITICAL"
    assert by_tx[9991].estimated_excess_fuel > 150.0

    # Normal gündüz 240 L alımları temiz olmalı; tek gece kaydında sahte litre zararı = 0
    for a in big_anoms:
        if "NIGHT_OUT_OF_HOURS_REFUEL" in a.triggered_rules and len(a.triggered_rules) <= 2:
            assert a.estimated_excess_fuel == 0.0
        if a.transaction_id != 9991:
            assert "TANK_CAPACITY_OVERFILL" not in a.triggered_rules


def test_cng_partial_fill_compensation_and_chronic_peer_outlier() -> None:
    """
    1) Düşük basınçlı yarım dolum (20 m³/100km) ardından ertesi gün gelen telafi dolumu (56 m³/100km)
       iki günlük ortalaması normal (38 m³/100km) olduğunda SPC/MAD yanlış alarmını bastırır.
    2) Aynı model (MDL_03) 5 otobüsten 4'ü ~125 m³/100km yakarken en baştan beri sabit
       156 m³/100km yakan 5. otobüs CHRONIC_PEER_OUTLIER ile yakalanır.
    """
    from datetime import date, timedelta

    base_d = date(2026, 4, 1)
    rows = []
    tx_id = 1

    # Test 1: Yarım dolum dengeleme
    km = 10_000.0
    for step in range(25):
        dkm = 200.0
        km += dkm
        if step == 18:
            vol = 40.0  # 20 m³/100km (yarım dolum)
        elif step == 19:
            vol = 112.0  # 56 m³/100km (ertesi gün tamamlama -> 2 gün toplam 152 m³ / 400 km = 38.0!)
        else:
            rate = 38.0 + 0.6 * float(np.sin(step))
            vol = round((dkm * rate) / 100.0, 2)
        rows.append(
            {
                "id": tx_id,
                "vehicle_id": 50,
                "plate_number": "YARIM_DOLUM_BUS",
                "fuel_type": "CNG",
                "body_type": "Midibus",
                "model": "ATAK",
                "refuel_date": base_d + timedelta(days=step),
                "garage_name": "YAZIR",
                "volume_m3": vol,
                "odometer_km": km,
                "delta_km": dkm,
                "consumption_m3_per_100km": round((vol / dkm) * 100.0, 2),
            }
        )
        tx_id += 1

    anoms_partial = CngAnomalyEngine().analyze_dataframe(pd.DataFrame(rows))
    assert len(anoms_partial) == 0

    # Test 2: Aynı model kronik yüksek tüketim (kendi içinde sıfır sıçrama olsa dahi!)
    peer_rows = []
    p_tx = 1
    for vid, plate, rate_base in [
        (1, "MDL_P1", 124.0),
        (2, "MDL_P2", 125.0),
        (3, "MDL_P3", 126.0),
        (4, "MDL_P4", 125.5),
        (5, "KRONIK_156", 156.0),
    ]:
        km_p = 40_000.0
        for step in range(20):
            dkm = 210.0
            km_p += dkm
            c_val = rate_base + 0.4 * float(np.sin(step * 0.8))
            peer_rows.append(
                {
                    "id": p_tx,
                    "vehicle_id": vid,
                    "plate_number": plate,
                    "fuel_type": "CNG",
                    "body_type": "Standart",
                    "model": "MDL_03",
                    "refuel_date": base_d + timedelta(days=step),
                    "garage_name": "MERKEZ",
                    "volume_m3": round((dkm * c_val) / 100.0, 2),
                    "odometer_km": km_p,
                    "delta_km": dkm,
                    "consumption_m3_per_100km": round(c_val, 2),
                }
            )
            p_tx += 1

    peer_anoms = CngAnomalyEngine().analyze_dataframe(pd.DataFrame(peer_rows))
    chronic_hits = [a for a in peer_anoms if a.plate_number == "KRONIK_156"]
    assert len(chronic_hits) >= 1
    assert any("CHRONIC_PEER_OUTLIER" in a.triggered_rules for a in chronic_hits)
    assert all(a.plate_number == "KRONIK_156" for a in peer_anoms)


def test_cng_seasonal_fleet_wave_detrending() -> None:
    """
    Tüm filodaki 6 otobüs kış/basınç nedeniyle aynı ayda birlikte +%14 yükselişe geçtiğinde
    filo ortak dalgasından arındırma sayesinde masum araçlara yanlış EWMA/CUSUM kayma alarmı verilmez.
    """
    from datetime import date, timedelta

    base_d = date(2026, 9, 1)
    rows = []
    tx_id = 1
    for vid in range(1, 7):
        km = 20_000.0
        for day_idx in range(45):
            d = base_d + timedelta(days=day_idx * 2)
            # 2. aydan (Ekim-Kasım) itibaren tüm filo birlikte +%14 yukarı!
            wave_mult = 1.14 if d.month >= 10 else 1.0
            c_val = (42.0 * wave_mult) + 0.3 * float(np.sin(day_idx + vid))
            dkm = 220.0
            km += dkm
            rows.append(
                {
                    "id": tx_id,
                    "vehicle_id": vid,
                    "plate_number": f"WAVE_{vid}",
                    "fuel_type": "CNG",
                    "body_type": "Midibus",
                    "model": "ATAK",
                    "refuel_date": d,
                    "garage_name": "MERKEZ",
                    "volume_m3": round((dkm * c_val) / 100.0, 2),
                    "odometer_km": km,
                    "delta_km": dkm,
                    "consumption_m3_per_100km": round(c_val, 2),
                }
            )
            tx_id += 1

    anoms = CngAnomalyEngine().analyze_dataframe(pd.DataFrame(rows))
    drift_hits = [
        a
        for a in anoms
        if "EWMA_CREEPING_DRIFT" in a.triggered_rules
        or "CUSUM_PERSISTENT_SHIFT" in a.triggered_rules
    ]
    assert len(drift_hits) == 0
