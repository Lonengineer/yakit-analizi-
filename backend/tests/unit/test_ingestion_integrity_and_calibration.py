from __future__ import annotations

import io
from datetime import UTC, date, datetime

import numpy as np
import openpyxl
from fuel_analytics.analytics.cng.engine import (
    CngAnomalyEngine,
    compute_tabular_cusum_upper,
)
from fuel_analytics.analytics.common.fleet_intelligence import classify_vehicle_action_attribution
from fuel_analytics.api.v1.router import (
    _build_vehicle_inspection_verdict,
    get_dashboard_overview,
    get_fleet_command_center,
    get_storage_info,
    list_ingestion_batches,
)
from fuel_analytics.db.models import AnomalyDetection, CngTransaction, DieselTransaction
from fuel_analytics.db.session import checkpoint_sqlite_wal
from fuel_analytics.domain.enums import FuelType, OdometerStatus, SourceFileType
from fuel_analytics.ingestion.smart_sync import SmartExcelSyncService
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession


def _build_multi_sheet_alt_format_xlsx() -> bytes:
    wb = openpyxl.Workbook()

    ws_cng = wb.active
    assert ws_cng is not None
    ws_cng.title = "Gaz Kayıtları"
    ws_cng.append(["Araç No", "Dolum Tarihi", "Bölge", "Gaz Miktarı", "Sayaç"])
    ws_cng.append(["42 KNY 101", "2026-09-01", "YAZIR", "210,50 m³", "100.000"])
    ws_cng.append(["42 KNY 101", "2026-09-02", "YAZIR", None, None])  # Boş gün (yakıt yok)
    ws_cng.append(["42 KNY 101", "2026-09-03", "YAZIR", "220,00", "100.200"])
    ws_cng.append(["Genel Toplam", None, None, "430,50", None])  # Alt toplam satırı

    ws_dsl = wb.create_sheet("Dizel Fişleri")
    ws_dsl.append(["Filo No", "Fiş Tarihi", "Fiş Saati", "Pompa", "Yakıt Litresi"])
    ws_dsl.append(["42 KNY 202", "2026-09-01", "14:30:00", "GÖDENE", "182,40 L"])
    ws_dsl.append([None, None, None, None, None])  # Ara boş satır (sayılmalı)
    ws_dsl.append(["42 KNY 202", "2026-09-02", None, "GÖDENE", "165,00"])  # Saat yok -> gece sayılmamalı

    buf = io.BytesIO()
    wb.save(buf)
    wb.close()
    return buf.getvalue()


async def test_format_agnostic_excel_and_csv_zero_silent_row_loss(
    db_session: AsyncSession,
) -> None:
    """Farklı başlık adları, Türkçe virgüllü sayılar, ayrı tarih+saat ve boş günlerle sıfır satır kaybını doğrular."""
    svc = SmartExcelSyncService(db_session)
    xlsx_bytes = _build_multi_sheet_alt_format_xlsx()

    rep = await svc.process_file(
        "alternatif_format.xlsx", xlsx_bytes, SourceFileType.AUTO_WORKBOOK, dry_run=False
    )
    assert rep.row_accounting_balanced is True
    assert rep.inserted_count == 4  # 2 CNG + 2 Diesel
    assert rep.inactive_empty_count == 3  # 1 CNG boş gün + 1 alt toplam + 1 boş Diesel satırı
    assert rep.rejected_quarantine_count == 0
    assert rep.isolated_warning_count == 0

    cng_rows = list(
        (
            await db_session.execute(
                select(CngTransaction).order_by(CngTransaction.refuel_date.asc())
            )
        )
        .scalars()
        .all()
    )
    assert len(cng_rows) == 2
    assert cng_rows[0].odometer_km == 100000.0
    assert cng_rows[1].odometer_km == 100200.0
    assert cng_rows[1].delta_km == 200.0
    assert cng_rows[1].consumption_m3_per_100km == 110.0

    dsl_rows = list(
        (
            await db_session.execute(
                select(DieselTransaction).order_by(DieselTransaction.refuel_timestamp.asc())
            )
        )
        .scalars()
        .all()
    )
    assert len(dsl_rows) == 2
    assert abs(dsl_rows[0].volume_liters - 182.4) < 1e-6
    assert dsl_rows[0].hour_of_day == 14
    assert dsl_rows[1].is_night_refuel is False  # Saat boşken gece ikmali uydurulmamalı

    # Sekme ayraçlı (\t) ve Windows-1254 (cp1254) kodlamalı CSV testi
    csv_text = (
        "Filo No\tFiş Tarihi\tFiş Saati\tPompa\tYakıt Litresi\n"
        "42 KNY 202\t03.09.2026\t09:15\tGÖDENE\t175,25\n"
    ).encode("cp1254")
    rep_csv = await svc.process_file("tab_ayracli.csv", csv_text, SourceFileType.DIESEL_TRANSACTIONS)
    assert rep_csv.row_accounting_balanced is True
    assert rep_csv.inserted_count == 1


async def test_missing_odometer_cng_cumulative_fuel_preservation(
    db_session: AsyncSession,
) -> None:
    """KM sayacı boş günde alınan gazın kaybolmayıp sonraki geçerli KM ile birikimli hesaplandığını doğrular."""
    svc = SmartExcelSyncService(db_session)
    rows = [
        {"Plaka": "42 CNG 301", "Alım Günü": "2026-09-01", "Garaj": "Merkez", "m³": "200,0", "Son Km": 100000},
        {"Plaka": "42 CNG 301", "Alım Günü": "2026-09-02", "Garaj": "Merkez", "m³": "220,0", "Son Km": None},
        {"Plaka": "42 CNG 301", "Alım Günü": "2026-09-03", "Garaj": "Merkez", "m³": "220,0", "Son Km": 100400},
    ]
    rep = await svc.process_records("cum_cng.csv", rows, SourceFileType.CNG_TRANSACTIONS)
    assert rep.row_accounting_balanced is True
    assert rep.inserted_count == 3
    assert rep.missing_odometer_preserved_count == 1
    assert rep.rejected_quarantine_count == 0

    txs = list(
        (
            await db_session.execute(
                select(CngTransaction).order_by(CngTransaction.refuel_date.asc())
            )
        )
        .scalars()
        .all()
    )
    assert len(txs) == 3
    assert txs[1].volume_m3 == 220.0
    assert txs[1].odometer_status == OdometerStatus.MISSING_ODOMETER.value
    assert txs[1].consumption_m3_per_100km is None
    assert txs[2].odometer_status == OdometerStatus.VALID.value
    assert txs[2].delta_km == 400.0
    # 2. günde alınan 220 m³ + 3. günde alınan 220 m³ = 440 m³ / 400 km -> 110.0 m³/100km
    assert txs[2].consumption_m3_per_100km == 110.0


async def test_physical_meter_sanity_guard_isolates_impossible_consumption(
    db_session: AsyncSession,
) -> None:
    """Sayaç/kayıt hatasından kaynaklı fiziksel imkânsız tüketimlerin yakıt arızası sayılmadığını doğrular."""
    svc = SmartExcelSyncService(db_session)
    rows: list[dict[str, object]] = []
    km = 50000.0
    for day in range(1, 12):
        km += 250.0
        rows.append(
            {
                "Plaka": "42 CNG 404",
                "Alım Günü": f"2026-09-{day:02d}",
                "Garaj": "Merkez",
                "m³": 265.0,
                "Son Km": km,
            }
        )
    # 20 km'de 300 m³ (1500 m³/100km — fiziksel imkânsız sayaç farkı)
    km += 20.0
    rows.append(
        {
            "Plaka": "42 CNG 404",
            "Alım Günü": "2026-09-12",
            "Garaj": "Merkez",
            "m³": 300.0,
            "Son Km": km,
        }
    )
    # 1400 km'de 150 m³ (10.7 m³/100km — eksik gün / sayaç atlaması)
    km += 1400.0
    rows.append(
        {
            "Plaka": "42 CNG 404",
            "Alım Günü": "2026-09-13",
            "Garaj": "Merkez",
            "m³": 150.0,
            "Son Km": km,
        }
    )

    rep = await svc.process_records("meter_guard.csv", rows, SourceFileType.CNG_TRANSACTIONS)
    assert rep.row_accounting_balanced is True

    txs = list(
        (
            await db_session.execute(
                select(CngTransaction).order_by(CngTransaction.refuel_date.asc())
            )
        )
        .scalars()
        .all()
    )
    assert txs[11].odometer_status == OdometerStatus.IMPOSSIBLE_CONSUMPTION.value
    assert txs[11].consumption_m3_per_100km is None
    assert txs[12].odometer_status == OdometerStatus.IMPOSSIBLE_CONSUMPTION.value
    assert txs[12].consumption_m3_per_100km is None

    import pandas as pd

    df = pd.DataFrame(
        [
            {
                "id": t.id,
                "vehicle_id": t.vehicle_id,
                "plate_number": "42 CNG 404",
                "fuel_type": "CNG",
                "refuel_date": t.refuel_date,
                "garage_name": t.garage_name,
                "volume_m3": t.volume_m3,
                "delta_km": t.delta_km,
                "consumption_m3_per_100km": t.consumption_m3_per_100km,
            }
            for t in txs
        ]
    )
    anoms = CngAnomalyEngine().analyze_dataframe(df)
    flagged_tx_ids = {a.transaction_id for a in anoms}
    assert txs[11].id not in flagged_tx_ids
    assert txs[12].id not in flagged_tx_ids


def test_cusum_post_signal_reset_prevents_cascade() -> None:
    """CUSUM eşiği aşıp uyarı verdikten sonra sıfırlanarak sonraki normal günleri kirletmediğini doğrular."""
    values = np.array([100.0] * 10 + [135.0, 135.0, 135.0] + [100.0] * 25, dtype=np.float64)
    cusum_s, h_val = compute_tabular_cusum_upper(
        values, target_mean=100.0, sigma=4.0, reset_on_signal=True
    )
    assert np.any(cusum_s[10:15] > h_val)
    assert np.all(cusum_s[15:] <= h_val)


def test_no_climate_ac_seasonal_speculation_in_verdicts() -> None:
    """Doğal nedenler / klima / iklim tahminlerinin karar metinlerinden tamamen kaldırıldığını doğrular."""
    dummy_cng = [
        AnomalyDetection(
            analysis_run_id="r1",
            engine_type="CNG",
            vehicle_id=1,
            plate_number="42 TEST 01",
            triggered_rules_json=["SPC_3SIGMA_BREACH", "EWMA_CREEPING_DRIFT", "ROBUST_MAD_OUTLIER"],
            statistical_metric=4.2,
            ml_risk_score=0.91,
            severity="CRITICAL",
            shap_values_json=[],
            explanation_tr="Yüksek tüketim",
            estimated_excess_fuel=50.0,
            context_json={"refuel_date": "2026-09-10"},
            detected_at=datetime(2026, 9, 10, tzinfo=UTC),
        )
    ] * 4

    for ft, rules in [
        (FuelType.CNG, ["SPC_3SIGMA_BREACH", "EWMA_CREEPING_DRIFT"]),
        (FuelType.DIESEL, ["POISSON_RAPID_REFUEL", "NIGHT_OUT_OF_HOURS_REFUEL"]),
    ]:
        _, _, _, action, reasons = _build_vehicle_inspection_verdict(
            ft, 115.0, dummy_cng, tx_count=20, reference_end_date=date(2026, 9, 12)
        )
        attr = classify_vehicle_action_attribution(
            vehicle_id=1,
            plate_number="42 TEST 01",
            fuel_type=ft.value,
            garage_name="Merkez",
            distinct_rules=rules,
            anomaly_count=4,
            estimated_excess_fuel=45.0,
            is_chronic_peer_outlier=False,
            has_tank_violation=False,
            distinct_drivers_count=0,
            distinct_routes_count=0,
        )
        combined = " ".join([action, *reasons, attr.attribution_label_tr, attr.confidence_note_tr]).lower()
        for banned in ("klima", "kalorifer", "mevsim", "iklim", "doğal / çevresel"):
            assert banned not in combined


async def test_ingestion_batches_storage_info_and_wal_checkpoint(
    db_engine: object,
    db_session: AsyncSession,
) -> None:
    """Aktarım geçmişi, depolama bilgisi ve SQLite WAL checkpoint akışını doğrular."""
    svc = SmartExcelSyncService(db_session)
    content = _build_multi_sheet_alt_format_xlsx()
    await svc.process_file("demo_kayit.xlsx", content, SourceFileType.AUTO_WORKBOOK)

    ok = await checkpoint_sqlite_wal(db_engine, mode="TRUNCATE")  # type: ignore[arg-type]
    assert ok is True

    batches = await list_ingestion_batches(db_session, limit=20)
    assert len(batches) >= 1
    assert batches[0].file_name.startswith("demo_kayit.xlsx")

    info = await get_storage_info(db_session)
    assert info.total_batches >= 1
    assert info.total_vehicles == 2
    assert "SQLite" in info.storage_mode


async def test_indexed_diesel_date_window_queries(db_session: AsyncSession) -> None:
    """Tarih aralıklı özet ve filo sorgularının indeksli motorin saat aralığı ile doğru filtrelediğini doğrular."""
    svc = SmartExcelSyncService(db_session)
    rows = [
        {"Plaka": "42 WIN 01", "Fiş Tarihi": "2026-09-01 23:30:00", "Pompa": "GÖDENE", "Yakıt Litresi": 150},
        {"Plaka": "42 WIN 01", "Fiş Tarihi": "2026-09-05 10:00:00", "Pompa": "GÖDENE", "Yakıt Litresi": 200},
    ]
    rep = await svc.process_records("win.csv", rows, SourceFileType.DIESEL_TRANSACTIONS)
    assert rep.inserted_count == 2

    ov = await get_dashboard_overview(
        db_session, start_date=date(2026, 9, 1), end_date=date(2026, 9, 2)
    )
    assert ov.diesel_transactions == 1

    cmd = await get_fleet_command_center(
        db_session, start_date=date(2026, 9, 1), end_date=date(2026, 9, 2)
    )
    assert cmd.total_diesel_volume_liters == 150.0
