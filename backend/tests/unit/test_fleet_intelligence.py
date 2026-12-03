from __future__ import annotations

from datetime import UTC, date, datetime, timedelta

import numpy as np
import pandas as pd

from fuel_analytics.analytics.common.fleet_intelligence import (
    classify_vehicle_action_attribution,
    compute_carbon_impact,
    compute_seasonal_fleet_waves,
    detect_chronic_peer_outliers,
    detect_tank_envelope_violations,
)


def test_carbon_impact_ipcc_defra_factors_and_zero_safety() -> None:
    res = compute_carbon_impact(excess_cng_m3=100.0, excess_diesel_liters=100.0)
    assert res["cng_co2e_kg"] == 202.0
    assert res["diesel_co2e_kg"] == 257.1
    assert res["total_co2e_kg"] == 459.1
    assert res["total_co2e_tons"] == 0.46

    zero_res = compute_carbon_impact(excess_cng_m3=-15.0, excess_diesel_liters=0.0)
    assert zero_res["total_co2e_kg"] == 0.0
    assert zero_res["total_co2e_tons"] == 0.0


def test_chronic_peer_outlier_catches_flat_broken_bus_and_protects_small_samples() -> None:
    """
    1) 8 normal otobüs her dolumda ~38 m³/100km yakarken,
    2) 1 otobüs (ID=99) ilk günden beri her dolumda düz 54 m³/100km yakıyor (kendi içinde varyansı 0,
       dolayısıyla tekil SPC sınırını aşmasa bile kohort kıyaslamasında yakalanmalı!),
    3) 1 yeni otobüs (ID=100) yalnızca 2 dolum yaptığı için yanlış kronik alarm üretmemeli!
    """
    rng = np.random.default_rng(42)
    vehicles = []
    cng_rows = []
    tx_id = 1
    base_d = date(2026, 4, 1)

    for vid in range(1, 9):
        vehicles.append(
            {
                "id": vid,
                "plate_number": f"42 NRM {100 + vid}",
                "fuel_type": "CNG",
                "body_type": "Standart",
                "model": "Atak",
                "current_garage": "MERKEZ",
                "tank_capacity": 240.0,
            }
        )
        for step in range(20):
            cons = float(rng.normal(38.0, 1.4))
            cng_rows.append(
                {
                    "id": tx_id,
                    "vehicle_id": vid,
                    "refuel_date": base_d + timedelta(days=step),
                    "garage_name": "MERKEZ",
                    "volume_m3": round(cons * 2.5, 2),
                    "delta_km": 250.0,
                    "consumption_m3_per_100km": round(cons, 2),
                }
            )
            tx_id += 1

    # Kronik yüksek tüketen ama kendi içinde düz giden araç (ID=99)
    vehicles.append(
        {
            "id": 99,
            "plate_number": "42 KRN 099",
            "fuel_type": "CNG",
            "body_type": "Standart",
            "model": "Atak",
            "current_garage": "MERKEZ",
            "tank_capacity": 240.0,
        }
    )
    for step in range(20):
        cng_rows.append(
            {
                "id": tx_id,
                "vehicle_id": 99,
                "refuel_date": base_d + timedelta(days=step),
                "garage_name": "MERKEZ",
                "volume_m3": 135.0,
                "delta_km": 250.0,
                "consumption_m3_per_100km": 54.0,
            }
        )
        tx_id += 1

    # Yalnızca 2 gözlemli araç (ID=100) -> az veri nedeniyle elenmeli
    vehicles.append(
        {
            "id": 100,
            "plate_number": "42 YEN 100",
            "fuel_type": "CNG",
            "body_type": "Standart",
            "model": "Atak",
            "current_garage": "MERKEZ",
            "tank_capacity": 240.0,
        }
    )
    for step in range(2):
        cng_rows.append(
            {
                "id": tx_id,
                "vehicle_id": 100,
                "refuel_date": base_d + timedelta(days=step),
                "garage_name": "MERKEZ",
                "volume_m3": 150.0,
                "delta_km": 250.0,
                "consumption_m3_per_100km": 60.0,
            }
        )
        tx_id += 1

    outliers = detect_chronic_peer_outliers(
        vehicles_df=pd.DataFrame(vehicles),
        cng_tx_df=pd.DataFrame(cng_rows),
        diesel_tx_df=pd.DataFrame(),
        flagged_vehicle_ids=set(),
    )

    assert len(outliers) == 1
    assert outliers[0].vehicle_id == 99
    assert outliers[0].has_self_spc_anomaly is False
    assert outliers[0].excess_pct_over_peers >= 35.0


def test_tank_envelope_and_rapid_split_overfill_detection() -> None:
    vehicles_df = pd.DataFrame(
        [
            {
                "id": 10,
                "plate_number": "42 DSL 010",
                "fuel_type": "DIESEL",
                "body_type": "Körüklü",
                "model": "Conecto",
                "current_garage": "MERAM",
                "tank_capacity": 290.0,
            }
        ]
    )
    base_ts = datetime(2026, 6, 1, 18, 0, tzinfo=UTC)
    rows = []
    for i in range(12):
        rows.append(
            {
                "id": i + 1,
                "vehicle_id": 10,
                "refuel_timestamp": base_ts + timedelta(days=i),
                "station_name": "IST_01",
                "volume_liters": 210.0,
            }
        )
    # 25 dakika arayla 190 L + 180 L = 370 L (> 290 L fiziksel depo!)
    split_a = base_ts + timedelta(days=15)
    split_b = split_a + timedelta(minutes=25)
    rows.append(
        {
            "id": 101,
            "vehicle_id": 10,
            "refuel_timestamp": split_a,
            "station_name": "IST_01",
            "volume_liters": 190.0,
        }
    )
    rows.append(
        {
            "id": 102,
            "vehicle_id": 10,
            "refuel_timestamp": split_b,
            "station_name": "IST_01",
            "volume_liters": 180.0,
        }
    )
    # Tek fişte 325 L (> 290 L fiziksel depo!)
    rows.append(
        {
            "id": 103,
            "vehicle_id": 10,
            "refuel_timestamp": base_ts + timedelta(days=18),
            "station_name": "IST_01",
            "volume_liters": 325.0,
        }
    )

    findings = detect_tank_envelope_violations(
        vehicles_df=vehicles_df,
        cng_tx_df=pd.DataFrame(),
        diesel_tx_df=pd.DataFrame(rows),
    )
    kinds = {f.tx_id: f.finding_kind for f in findings}
    assert kinds.get(102) == "RAPID_CUMULATIVE_OVERFILL"
    assert kinds.get(103) == "SINGLE_OVERFILL"


def test_seasonal_waves_and_action_attribution_edge_safety() -> None:
    # Boş veya tek araçlı veride çökmemeli
    empty_waves, empty_map = compute_seasonal_fleet_waves(pd.DataFrame())
    assert empty_waves == []
    assert empty_map == {}

    # 3 aylık yaz kliması dalgası simülasyonu
    rows = []
    tx_id = 1
    for m_idx, (ym_date, fleet_cons) in enumerate(
        [(date(2026, 4, 10), 38.0), (date(2026, 5, 10), 38.5), (date(2026, 7, 10), 45.2)]
    ):
        for vid in range(1, 6):
            for step in range(3):
                rows.append(
                    {
                        "id": tx_id,
                        "vehicle_id": vid,
                        "refuel_date": ym_date + timedelta(days=step + m_idx),
                        "delta_km": 240.0,
                        "consumption_m3_per_100km": fleet_cons,
                    }
                )
                tx_id += 1

    waves, wave_map = compute_seasonal_fleet_waves(pd.DataFrame(rows))
    assert len(waves) == 3
    assert wave_map["2026-07"] > 10.0

    attr = classify_vehicle_action_attribution(
        vehicle_id=5,
        plate_number="42 BLD 005",
        fuel_type="CNG",
        garage_name="YAZIR",
        distinct_rules=["CUSUM_PERSISTENT_SHIFT", "EWMA_CREEPING_DRIFT"],
        anomaly_count=4,
        estimated_excess_fuel=88.0,
        is_chronic_peer_outlier=True,
        has_tank_violation=False,
        distinct_drivers_count=4,
        distinct_routes_count=2,
        fleet_wave_pct=12.0,
        vehicle_excess_pct=34.0,
    )
    assert attr.attribution_category == "MECHANICAL_CANDIDATE"
    assert attr.vehicle_net_excess_pct == 22.0
