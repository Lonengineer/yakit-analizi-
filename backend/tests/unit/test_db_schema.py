from __future__ import annotations

from sqlalchemy import inspect, text
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession

from fuel_analytics.db.models import Vehicle
from fuel_analytics.domain.enums import FuelType


async def test_wal_mode_and_foreign_keys_enabled(db_session: AsyncSession) -> None:
    """SQLite yüksek eşzamanlılık (WAL) ve ilişkisel bütünlük (FK) pragmalarını doğrular."""
    journal = (await db_session.execute(text("PRAGMA journal_mode;"))).scalar_one()
    fk = (await db_session.execute(text("PRAGMA foreign_keys;"))).scalar_one()
    assert str(journal).lower() == "wal"
    assert int(fk) == 1


async def test_all_core_tables_and_composite_indexes_created(db_engine: AsyncEngine) -> None:
    """Binlerce otobüste kasmayı önleyen kritik bileşik indekslerin varlığını doğrular."""
    async with db_engine.connect() as conn:
        table_names = await conn.run_sync(lambda sync_conn: inspect(sync_conn).get_table_names())
        cng_indexes = await conn.run_sync(
            lambda sync_conn: [idx["name"] for idx in inspect(sync_conn).get_indexes("cng_transactions")]
        )
        diesel_indexes = await conn.run_sync(
            lambda sync_conn: [idx["name"] for idx in inspect(sync_conn).get_indexes("diesel_transactions")]
        )
        anomaly_indexes = await conn.run_sync(
            lambda sync_conn: [idx["name"] for idx in inspect(sync_conn).get_indexes("anomaly_detections")]
        )

    expected_tables = {
        "ingestion_batches",
        "vehicles",
        "vehicle_reconciliation_logs",
        "quarantine_records",
        "cng_transactions",
        "diesel_transactions",
        "anomaly_detections",
        "forensic_benford_reports",
    }
    assert expected_tables.issubset(set(table_names))
    assert "ix_cng_tx_vehicle_date" in cng_indexes
    assert "ix_diesel_tx_vehicle_ts" in diesel_indexes
    assert "ix_anomaly_engine_sev_risk" in anomaly_indexes


async def test_vehicle_roundtrip(db_session: AsyncSession) -> None:
    """Temel ORM kayıt ve okuma tutarlılığını doğrular."""
    bus = Vehicle(
        plate_number="16 BL 101",
        brand="Karsan",
        model="Atak CNG",
        fuel_type=FuelType.CNG.value,
        body_type="Standart",
        manufacture_year=2021,
        current_garage="Doğu Garajı",
    )
    db_session.add(bus)
    await db_session.commit()
    assert bus.id is not None
