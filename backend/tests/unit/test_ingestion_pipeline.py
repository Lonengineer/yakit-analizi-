from __future__ import annotations

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from fuel_analytics.db.models import (
    CngTransaction,
    DieselTransaction,
    QuarantineRecord,
    Vehicle,
    VehicleReconciliationLog,
)
from fuel_analytics.domain.enums import IngestionStatus, OdometerStatus, SourceFileType
from fuel_analytics.ingestion.pipeline import IngestionPipelineService
from fuel_analytics.ingestion.synthetic_generator import generate_synthetic_fleet_bundle


async def test_pdf_reference_22_vs_20_reconciliation_and_idempotency(
    db_session: AsyncSession,
) -> None:
    """
    22 satırlık karne dosyasının 20 tekil araca mutabakatını, 999 geçerli kaydın
    alınmasını, bozuk satırların karantinaya ayrılmasını ve idempotency'yi doğrular.
    """
    bundle = generate_synthetic_fleet_bundle(
        bus_count=20, include_anomalies=True, include_corrupted_rows=True
    )
    svc = IngestionPipelineService(db_session)

    res_sum = await svc.ingest_records(
        "filo_karne.csv", bundle.fleet_summary_rows, SourceFileType.FLEET_SUMMARY
    )
    assert res_sum.total_rows == 22
    assert res_sum.valid_rows == 20
    assert res_sum.duplicate_rows_skipped == 2

    # Tekrar aynı karne yüklendiğinde DUPLICATE_SKIPPED dönmeli
    res_dup = await svc.ingest_records(
        "filo_karne.csv", bundle.fleet_summary_rows, SourceFileType.FLEET_SUMMARY
    )
    assert res_dup.status == IngestionStatus.DUPLICATE_SKIPPED

    res_cng = await svc.ingest_records(
        "karsan_cng.csv", bundle.cng_rows, SourceFileType.CNG_TRANSACTIONS
    )
    assert res_cng.valid_rows == 453
    assert res_cng.quarantined_rows == 1

    res_diesel = await svc.ingest_records(
        "mercedes_diesel.csv", bundle.diesel_rows, SourceFileType.DIESEL_TRANSACTIONS
    )
    assert res_diesel.valid_rows == 546
    assert res_diesel.quarantined_rows == 1

    total_vehicles = (await db_session.execute(select(func.count(Vehicle.id)))).scalar_one()
    total_recon = (
        await db_session.execute(select(func.count(VehicleReconciliationLog.id)))
    ).scalar_one()
    assert total_vehicles == 20
    assert total_recon == 22


async def test_odometer_rollback_and_impossible_jump_isolation(
    db_session: AsyncSession,
) -> None:
    """Geri giden sayaç ve >1500 km sıçramanın sonraki temiz kayıtları bozmadığını doğrular."""
    svc = IngestionPipelineService(db_session)
    rows = [
        {"Plaka": "16 BL 901", "Alım Günü": "2026-09-01", "Garaj": "Merkez", "m³": 110.0, "Son Km": 100000.0},
        {"Plaka": "16 BL 901", "Alım Günü": "2026-09-02", "Garaj": "Merkez", "m³": 120.0, "Son Km": 100300.0},
        # Geriye giden bozuk sayaç!
        {"Plaka": "16 BL 901", "Alım Günü": "2026-09-03", "Garaj": "Merkez", "m³": 115.0, "Son Km": 99800.0},
        # 1 günde 4000 km imkânsız sıçrama!
        {"Plaka": "16 BL 901", "Alım Günü": "2026-09-04", "Garaj": "Merkez", "m³": 118.0, "Son Km": 104300.0},
        # Sonraki temiz kayıt (100300 km referans alınarak 600 km fark hesaplanmalı!)
        {"Plaka": "16 BL 901", "Alım Günü": "2026-09-05", "Garaj": "Merkez", "m³": 210.0, "Son Km": 100900.0},
    ]
    res = await svc.ingest_records("rollback_test.csv", rows, SourceFileType.CNG_TRANSACTIONS)
    assert res.valid_rows == 5
    assert res.quarantined_rows == 2  # 2 ISOLATED_WARNING karantina kaydı

    txs = list(
        (
            await db_session.execute(
                select(CngTransaction).order_by(CngTransaction.refuel_date)
            )
        )
        .scalars()
        .all()
    )
    assert txs[2].odometer_status == OdometerStatus.ROLLBACK.value
    assert txs[2].consumption_m3_per_100km is None
    assert txs[3].odometer_status == OdometerStatus.IMPOSSIBLE_JUMP.value
    assert txs[4].odometer_status == OdometerStatus.VALID.value
    assert txs[4].delta_km == 600.0
    assert txs[4].consumption_m3_per_100km == 35.0

    q_codes = set((await db_session.execute(select(QuarantineRecord.error_code))).scalars().all())
    assert {"ODOMETER_ROLLBACK", "ODOMETER_IMPOSSIBLE_JUMP"}.issubset(q_codes)


async def test_strict_fuel_isolation_prevents_cross_engine_contamination(
    db_session: AsyncSession,
) -> None:
    """CNG aracının Motorin tablosuna (veya tersi) girmesinin engellendiğini doğrular."""
    svc = IngestionPipelineService(db_session)
    await svc.ingest_records(
        "cng_init.csv",
        [{"Plaka": "16 BL 777", "Alım Günü": "2026-09-01", "Garaj": "Merkez", "m³": 100.0, "Son Km": 50000.0}],
        SourceFileType.CNG_TRANSACTIONS,
    )
    res_wrong = await svc.ingest_records(
        "wrong_diesel.csv",
        [{"Plaka": "16 BL 777", "Tarih-Saat": "2026-09-02 10:00:00", "İstasyon": "Merkez", "Litre": 150.0}],
        SourceFileType.DIESEL_TRANSACTIONS,
    )
    assert res_wrong.valid_rows == 0
    assert res_wrong.quarantined_rows == 1
    diesel_cnt = (await db_session.execute(select(func.count(DieselTransaction.id)))).scalar_one()
    assert diesel_cnt == 0
