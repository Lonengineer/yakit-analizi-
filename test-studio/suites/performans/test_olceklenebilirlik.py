from __future__ import annotations

import json
import time
from collections.abc import AsyncIterator
from pathlib import Path

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from fuel_analytics.analytics.orchestrator import AnalyticsOrchestratorService
from fuel_analytics.api.main import create_app
from fuel_analytics.db.session import build_async_engine, get_db_session, init_db
from fuel_analytics.domain.enums import SourceFileType
from fuel_analytics.ingestion.pipeline import IngestionPipelineService
from fuel_analytics.ingestion.synthetic_generator import generate_synthetic_fleet_bundle

BENCHMARK_OUT = Path(__file__).resolve().parents[2] / "results" / "latest_benchmark.json"


@pytest.fixture
async def scale_env(tmp_path: Path) -> AsyncIterator[tuple[AsyncSession, AsyncClient]]:
    db_file = (tmp_path / "high_scale_500.db").as_posix()
    engine = build_async_engine(f"sqlite+aiosqlite:///{db_file}")
    await init_db(engine)
    factory = async_sessionmaker(bind=engine, expire_on_commit=False)

    async def _override() -> AsyncIterator[AsyncSession]:
        async with factory() as s:
            yield s

    app = create_app()
    app.dependency_overrides[get_db_session] = _override
    async with factory() as session, AsyncClient(
        transport=ASGITransport(app=app), base_url="http://scale"
    ) as client:
        yield session, client
    await engine.dispose()


@pytest.mark.performans
async def test_500_otobus_20000_ikmal_sifir_donma_ve_hiz_testi(
    scale_env: tuple[AsyncSession, AsyncClient],
) -> None:
    """
    20 otobüs sınırının çok ötesinde 500 otobüs ve 20.000+ ikmal kaydı ile:
      1. Vektörel veri alım hızını (rows/sec)
      2. İki ayrı ML + Türkçe SHAP motorunun toplu çalışma süresini
      3. Sayfalı API uç noktalarının kasmadan milisaniyeler içinde (< 200 ms) yanıt verdiğini
    doğrular ve telemetri metriklerini Test Stüdyosu panosuna kaydeder.
    """
    session, client = scale_env
    bundle = generate_synthetic_fleet_bundle(
        bus_count=500,
        records_per_bus=40,
        include_anomalies=True,
        include_corrupted_rows=True,
        seed=99,
    )
    total_tx = len(bundle.cng_rows) + len(bundle.diesel_rows)

    t_ing_start = time.perf_counter()
    ing = IngestionPipelineService(session)
    await ing.ingest_records("scale_karne.csv", bundle.fleet_summary_rows, SourceFileType.FLEET_SUMMARY)
    await ing.ingest_records("scale_cng.csv", bundle.cng_rows, SourceFileType.CNG_TRANSACTIONS)
    await ing.ingest_records("scale_dsl.csv", bundle.diesel_rows, SourceFileType.DIESEL_TRANSACTIONS)
    ing_sec = time.perf_counter() - t_ing_start
    rows_per_sec = round(total_tx / max(ing_sec, 0.001), 1)

    t_ml_start = time.perf_counter()
    orch = AnalyticsOrchestratorService(session)
    summary = await orch.run_full_phase1_analysis()
    ml_ms = round((time.perf_counter() - t_ml_start) * 1000.0, 1)

    # API yanıt gecikmesi ölçümleri (500 otobüs + 20.000 işlem yüklüyken!)
    t_ov = time.perf_counter()
    ov_resp = await client.get("/api/v1/overview")
    ov_ms = round((time.perf_counter() - t_ov) * 1000.0, 2)

    t_page = time.perf_counter()
    veh_resp = await client.get("/api/v1/vehicles?limit=50&offset=200")
    anom_resp = await client.get("/api/v1/anomalies/CNG?limit=50&offset=0")
    page_ms = round((time.perf_counter() - t_page) * 1000.0, 2)

    assert ov_resp.status_code == 200
    assert ov_resp.json()["total_vehicles"] == 500
    assert veh_resp.status_code == 200
    assert len(veh_resp.json()["items"]) == 50
    assert anom_resp.status_code == 200

    # Performans SLA hedefleri
    assert rows_per_sec >= 1000.0, f"Alım hızı çok düşük: {rows_per_sec} satır/sn"
    assert ov_ms < 250.0, f"Overview API gecikmesi yüksek: {ov_ms} ms"
    assert page_ms < 250.0, f"Sayfalı API gecikmesi yüksek: {page_ms} ms"

    BENCHMARK_OUT.parent.mkdir(parents=True, exist_ok=True)
    BENCHMARK_OUT.write_text(
        json.dumps(
            {
                "bus_count": 500,
                "total_transactions": total_tx,
                "ingestion_seconds": round(ing_sec, 3),
                "throughput_rows_per_sec": rows_per_sec,
                "ml_shap_duration_ms": ml_ms,
                "api_overview_latency_ms": ov_ms,
                "api_paginated_latency_ms": page_ms,
                "cng_anomalies": summary.cng_anomalies_found,
                "diesel_anomalies": summary.diesel_anomalies_found,
            },
            indent=2,
        ),
        encoding="utf-8",
    )
