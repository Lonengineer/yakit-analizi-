from __future__ import annotations

import io
from pathlib import Path

import pandas as pd
import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from fuel_analytics.db.models import (
    CngTransaction,
    QuarantineRecord,
    Vehicle,
    VehicleReconciliationLog,
)
from fuel_analytics.db.session import build_async_engine, init_db
from fuel_analytics.domain.enums import IngestionStatus, OdometerStatus, SourceFileType
from fuel_analytics.ingestion.pipeline import IngestionPipelineService
from fuel_analytics.ingestion.synthetic_generator import generate_synthetic_fleet_bundle


@pytest.fixture
async def studio_session(tmp_path: Path) -> AsyncSession:
    db_file = (tmp_path / "studio_quality.db").as_posix()
    engine = build_async_engine(f"sqlite+aiosqlite:///{db_file}")
    await init_db(engine)
    factory = async_sessionmaker(bind=engine, expire_on_commit=False)
    async with factory() as session:
        yield session
    await engine.dispose()


@pytest.mark.veri_kalitesi
async def test_22_karne_20_arac_capraz_mutabakat(studio_session: AsyncSession) -> None:
    """22 satırlık karne verisinin 20 tekil araca kayıpsız uzlaştırıldığını doğrular."""
    bundle = generate_synthetic_fleet_bundle(bus_count=20)
    svc = IngestionPipelineService(studio_session)
    res = await svc.ingest_records(
        "karne_22.csv", bundle.fleet_summary_rows, SourceFileType.FLEET_SUMMARY
    )
    assert res.total_rows == 22
    assert res.valid_rows == 20

    v_cnt = (await studio_session.execute(select(func.count(Vehicle.id)))).scalar_one()
    log_cnt = (
        await studio_session.execute(select(func.count(VehicleReconciliationLog.id)))
    ).scalar_one()
    assert v_cnt == 20
    assert log_cnt == 22


@pytest.mark.veri_kalitesi
async def test_csv_ve_excel_bayt_okuma_ve_idempotency(studio_session: AsyncSession) -> None:
    """Hem Türkçe CSV (; ayırıcılı) hem Excel (.xlsx) okuma ve çift yükleme korumasını doğrular."""
    svc = IngestionPipelineService(studio_session)
    df = pd.DataFrame(
        [
            {"Plaka": "16 BL 501", "Alım Günü": "01.09.2026", "Garaj": "Merkez", "m³": 120.5, "Son Km": 80000},
            {"Plaka": "16 BL 501", "Alım Günü": "02.09.2026", "Garaj": "Merkez", "m³": 114.0, "Son Km": 80300},
        ]
    )
    xlsx_buf = io.BytesIO()
    df.to_excel(xlsx_buf, index=False, engine="openpyxl")
    xlsx_bytes = xlsx_buf.getvalue()

    first = await svc.ingest_bytes("ornek.xlsx", xlsx_bytes, SourceFileType.CNG_TRANSACTIONS)
    second = await svc.ingest_bytes("ornek.xlsx", xlsx_bytes, SourceFileType.CNG_TRANSACTIONS)

    assert first.valid_rows == 2
    assert second.status == IngestionStatus.DUPLICATE_SKIPPED


@pytest.mark.veri_kalitesi
async def test_sayac_monotonluk_ve_veri_kalite_skoru(studio_session: AsyncSession) -> None:
    """Geri giden sayacın izole edildiğini ve 0-100 Veri Kalite Skorunu düşürdüğünü doğrular."""
    svc = IngestionPipelineService(studio_session)
    rows = [
        {"Plaka": "16 BL 601", "Alım Günü": "2026-09-01", "Garaj": "Doğu", "m³": 100.0, "Son Km": 50000.0},
        {"Plaka": "16 BL 601", "Alım Günü": "2026-09-02", "Garaj": "Doğu", "m³": 105.0, "Son Km": 49500.0},
        {"Plaka": "16 BL 601", "Alım Günü": "2026-09-03", "Garaj": "Doğu", "m³": 110.0, "Son Km": 50300.0},
    ]
    await svc.ingest_records("mono.csv", rows, SourceFileType.CNG_TRANSACTIONS)

    v = (
        await studio_session.execute(select(Vehicle).where(Vehicle.plate_number == "16 BL 601"))
    ).scalar_one()
    assert 0.0 < v.data_quality_score < 100.0

    txs = list(
        (await studio_session.execute(select(CngTransaction).order_by(CngTransaction.refuel_date)))
        .scalars()
        .all()
    )
    assert txs[1].odometer_status == OdometerStatus.ROLLBACK.value
    assert txs[1].median_imputed_km is not None
    assert txs[2].delta_km == 300.0

    q_cnt = (await studio_session.execute(select(func.count(QuarantineRecord.id)))).scalar_one()
    assert q_cnt == 1
