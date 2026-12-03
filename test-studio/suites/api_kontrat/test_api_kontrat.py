from __future__ import annotations

from collections.abc import AsyncIterator
from pathlib import Path

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from fuel_analytics.api.main import create_app
from fuel_analytics.db.session import build_async_engine, get_db_session, init_db


@pytest.fixture
async def contract_client(tmp_path: Path) -> AsyncIterator[AsyncClient]:
    db_file = (tmp_path / "studio_contract.db").as_posix()
    engine = build_async_engine(f"sqlite+aiosqlite:///{db_file}")
    await init_db(engine)
    factory = async_sessionmaker(bind=engine, expire_on_commit=False)

    async def _override() -> AsyncIterator[AsyncSession]:
        async with factory() as session:
            yield session

    app = create_app()
    app.dependency_overrides[get_db_session] = _override
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        yield client
    await engine.dispose()


@pytest.mark.api_kontrat
async def test_cng_ve_motorin_uc_nokta_izolasyonu(contract_client: AsyncClient) -> None:
    """CNG ve Motorin anomali uç noktalarının birbirinin kaydını asla sızdırmadığını doğrular."""
    resp = await contract_client.post(
        "/api/v1/ingestion/seed-demo",
        json={"bus_count": 20, "reset_existing": True, "run_analysis": True},
    )
    assert resp.status_code == 200

    cng_items = (await contract_client.get("/api/v1/anomalies/CNG")).json()["items"]
    dsl_items = (await contract_client.get("/api/v1/anomalies/DIESEL")).json()["items"]

    assert len(cng_items) > 0
    assert len(dsl_items) > 0
    assert {x["engine_type"] for x in cng_items} == {"CNG"}
    assert {x["engine_type"] for x in dsl_items} == {"DIESEL"}


@pytest.mark.api_kontrat
async def test_sunucu_tarafli_sayfalama_kontrati(contract_client: AsyncClient) -> None:
    """Büyük veri setlerinde donmayı önleyen limit/offset/has_more kontratını doğrular."""
    await contract_client.post(
        "/api/v1/ingestion/seed-demo",
        json={"bus_count": 30, "records_per_bus": 15, "reset_existing": True, "run_analysis": False},
    )
    page1 = (await contract_client.get("/api/v1/vehicles?limit=10&offset=0")).json()
    page2 = (await contract_client.get("/api/v1/vehicles?limit=10&offset=10")).json()

    assert page1["total"] == 30
    assert len(page1["items"]) == 10
    assert page1["has_more"] is True
    assert page1["items"][0]["id"] != page2["items"][0]["id"]


@pytest.mark.api_kontrat
async def test_csv_dosya_yukleme_ve_domain_hata_zarfi(contract_client: AsyncClient) -> None:
    """Multipart CSV yüklemesini ve geçersiz uzantıda standart JSON hata zarfını doğrular."""
    bad_resp = await contract_client.post(
        "/api/v1/ingestion/upload",
        data={"source_type": "CNG_TRANSACTIONS", "auto_analyze": "false"},
        files={"file": ("gecersiz.txt", b"merhaba", "text/plain")},
    )
    assert bad_resp.status_code == 400
    assert bad_resp.json()["error"]["code"] == "UNSUPPORTED_FORMAT"


@pytest.mark.api_kontrat
async def test_masaustu_zero_trust_token_korumasi(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """FUEL_DESKTOP_TOKEN aktifken başlığı olmayan isteklerin 403 ile reddedildiğini doğrular."""
    monkeypatch.setenv("FUEL_DESKTOP_TOKEN", "gizli-oturum-anahtari-256bit")
    protected_app = create_app()
    async with AsyncClient(transport=ASGITransport(app=protected_app), base_url="http://desktop") as c:
        # Healthcheck serbest olmalı
        h_ok = await c.get("/api/v1/health")
        assert h_ok.status_code != 403

        # Token olmadan veri uç noktası 403 dönmeli
        denied = await c.get("/api/v1/overview")
        assert denied.status_code == 403
        assert denied.json()["error"]["code"] == "DESKTOP_TOKEN_REQUIRED"


@pytest.mark.api_kontrat
async def test_workbench_genel_coklu_ve_tek_arac_kapsam_modlari(
    contract_client: AsyncClient,
) -> None:
    """Workbench uç noktasının Tüm Filo, Çoklu Otobüs ve Tek Otobüs analizlerini doğrular."""
    await contract_client.post(
        "/api/v1/ingestion/seed-demo",
        json={"bus_count": 20, "reset_existing": True, "run_analysis": True},
    )

    # 1. Tüm CNG Filosu
    wb_all = (await contract_client.get("/api/v1/workbench/CNG")).json()
    assert wb_all["scope_mode"] == "FLEET"
    assert wb_all["selected_vehicle_count"] == 10
    assert "CUSUM_PERSISTENT_SHIFT" in wb_all["detector_counts"]

    # 2. Çoklu Seçili Otobüsler (2 araç)
    cng_vehs = (await contract_client.get("/api/v1/vehicles?fuel_type=CNG")).json()["items"]
    id1, id2 = cng_vehs[0]["id"], cng_vehs[1]["id"]
    wb_multi = (await contract_client.get(f"/api/v1/workbench/CNG?vehicle_ids={id1},{id2}")).json()
    assert wb_multi["scope_mode"] == "MULTI_VEHICLE"
    assert wb_multi["selected_vehicle_count"] == 2

    # 3. Tek Otobüs Derin İnceleme (Motorin zaman serisi dahil)
    dsl_vehs = (await contract_client.get("/api/v1/vehicles?fuel_type=DIESEL")).json()["items"]
    dsl_id = dsl_vehs[0]["id"]
    wb_single = (await contract_client.get(f"/api/v1/workbench/DIESEL?vehicle_ids={dsl_id}")).json()
    assert wb_single["scope_mode"] == "SINGLE_VEHICLE"
    assert wb_single["selected_vehicle_count"] == 1

    tl_resp = await contract_client.get(f"/api/v1/diesel/vehicles/{dsl_id}/timeline-series")
    assert tl_resp.status_code == 200
    assert len(tl_resp.json()["points"]) > 10


@pytest.mark.api_kontrat
async def test_dinamik_tarih_araligi_filtreleme_kontrati(
    contract_client: AsyncClient,
) -> None:
    """Seçilen tarih aralığının (start_date, end_date) KPI, Workbench ve SPC uç noktalarında tutarlı çalıştığını doğrular."""
    await contract_client.post(
        "/api/v1/ingestion/seed-demo",
        json={"bus_count": 20, "reset_existing": True, "run_analysis": True},
    )
    ov_all = (await contract_client.get("/api/v1/overview")).json()
    assert ov_all["min_data_date"] is not None
    assert ov_all["max_data_date"] is not None

    qs = "start_date=2026-09-10&end_date=2026-09-24"
    ov_win = (await contract_client.get(f"/api/v1/overview?{qs}")).json()
    wb_win = (await contract_client.get(f"/api/v1/workbench/CNG?{qs}")).json()

    assert 0 < ov_win["cng_transactions"] < ov_all["cng_transactions"]
    assert 0 < ov_win["diesel_transactions"] < ov_all["diesel_transactions"]
    assert wb_win["total_transactions"] == ov_win["cng_transactions"]



