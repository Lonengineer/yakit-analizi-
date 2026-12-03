from __future__ import annotations

from collections.abc import AsyncIterator
from pathlib import Path

import pytest
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from fuel_analytics.api.main import create_app
from fuel_analytics.db.session import build_async_engine, get_db_session, init_db


@pytest.fixture
async def api_client(tmp_path: Path) -> AsyncIterator[AsyncClient]:
    db_file = (tmp_path / "api_test.db").as_posix()
    engine = build_async_engine(f"sqlite+aiosqlite:///{db_file}")
    await init_db(engine)
    factory = async_sessionmaker(bind=engine, expire_on_commit=False)

    async def _override_session() -> AsyncIterator[AsyncSession]:
        async with factory() as session:
            yield session

    app = create_app()
    app.dependency_overrides[get_db_session] = _override_session
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://testserver") as client:
        yield client
    await engine.dispose()


async def test_seed_overview_and_isolated_anomaly_endpoints(api_client: AsyncClient) -> None:
    """API üzerinden 20 otobüslük referans kurulum, KPI, SPC, Benford ve izolasyonu doğrular."""
    health = await api_client.get("/api/v1/health")
    assert health.status_code == 200

    seed_resp = await api_client.post(
        "/api/v1/ingestion/seed-demo",
        json={"bus_count": 20, "reset_existing": True, "run_analysis": True},
    )
    assert seed_resp.status_code == 200
    seed_data = seed_resp.json()
    assert seed_data["total_vehicles"] == 20
    assert seed_data["cng_valid_rows"] == 453
    assert seed_data["diesel_valid_rows"] == 546

    ov = (await api_client.get("/api/v1/overview")).json()
    assert ov["total_vehicles"] == 20
    assert ov["duplicate_plates_reconciled"] == 2
    assert ov["cng_anomalies_count"] >= 2
    assert ov["diesel_anomalies_count"] >= 2

    cng_anoms = (await api_client.get("/api/v1/anomalies/CNG")).json()
    assert cng_anoms["total"] >= 2
    assert all(item["engine_type"] == "CNG" for item in cng_anoms["items"])

    dsl_anoms = (await api_client.get("/api/v1/anomalies/DIESEL")).json()
    assert dsl_anoms["total"] >= 2
    assert all(item["engine_type"] == "DIESEL" for item in dsl_anoms["items"])

    # CNG araç listesi ve SPC zaman serisi kontrolü
    cng_vehicles = (await api_client.get("/api/v1/vehicles?fuel_type=CNG")).json()
    first_cng_id = cng_vehicles["items"][0]["id"]
    spc = await api_client.get(f"/api/v1/cng/vehicles/{first_cng_id}/spc-series")
    assert spc.status_code == 200
    assert len(spc.json()["points"]) > 10

    # Benford ve İstasyon Isı Haritası kontrolü
    benford = await api_client.get("/api/v1/forensics/benford")
    assert benford.status_code == 200
    assert len(benford.json()) >= 4

    heatmap = await api_client.get("/api/v1/diesel/station-heatmap")
    assert heatmap.status_code == 200
    assert len(heatmap.json()) > 0

    # Tüm Otobüsler Komuta Panosu ve 360° Araç Karnesi kontrolü
    cmd = await api_client.get("/api/v1/fleet/command-center")
    assert cmd.status_code == 200
    cmd_json = cmd.json()
    assert cmd_json["total_vehicles"] == 20
    assert len(cmd_json["items"]) == 20

    dossier = await api_client.get(f"/api/v1/fleet/vehicles/{first_cng_id}/dossier")
    assert dossier.status_code == 200
    assert dossier.json()["vehicle"]["vehicle_id"] == first_cng_id
    assert len(dossier.json()["monthly_fuel"]) >= 1


async def test_smart_column_synonyms_and_shifted_headers(api_client: AsyncClient) -> None:
    """Farklı isimli eş anlamlı kolonların ve yeni ek başlıkların algılandığını doğrular."""
    csv_bytes = (
        "Plaka;Alım tarihi ve saati;Yakıt Alınan İstasyon;Alınan litre;Ürün;Ekstra Not\n"
        "ARC_7893B2;2026-09-24 11:35:57;GÖDENE TESİSLERİ;182.21;MOTORİN;Vardiya-1\n"
    ).encode("utf-8")

    prev = await api_client.post(
        "/api/v1/ingestion/smart-preview",
        data={"source_type": "AUTO_WORKBOOK"},
        files={"file": ("test_motorin.csv", csv_bytes, "text/csv")},
    )
    assert prev.status_code == 200
    pdata = prev.json()
    assert pdata["inserted_count"] == 1
    assert "Ekstra Not" in pdata["new_extra_columns"]
    mapped_fields = {m["raw_header"]: m["canonical_field"] for m in pdata["column_mappings"]}
    assert mapped_fields["Alım tarihi ve saati"] == "refuel_timestamp"
    assert mapped_fields["Yakıt Alınan İstasyon"] == "station_name"
    assert mapped_fields["Alınan litre"] == "volume_liters"


async def test_dynamic_date_window_filtering_across_endpoints(api_client: AsyncClient) -> None:
    """
    Kullanıcının seçtiği tarih aralığının (ör. Son 7 Gün / Özel Tarih) tüm KPI,
    filo panosu, anomali, SPC ve Benford uç noktalarında tutarlı çalıştığını doğrular.
    """
    await api_client.post(
        "/api/v1/ingestion/seed-demo",
        json={"bus_count": 20, "reset_existing": True, "run_analysis": True},
    )

    ov_all = (await api_client.get("/api/v1/overview")).json()
    assert ov_all["min_data_date"] is not None
    assert ov_all["max_data_date"] is not None

    # 15 günlük alt inceleme penceresini sorgula (hem CNG hem Motorin kayıtlarını kapsayan aralık)
    from datetime import date

    start_d = date(2026, 9, 10)
    end_d = date(2026, 9, 24)
    qs = f"start_date={start_d.isoformat()}&end_date={end_d.isoformat()}"

    ov_7d = (await api_client.get(f"/api/v1/overview?{qs}")).json()
    assert 0 < ov_7d["cng_transactions"] < ov_all["cng_transactions"]
    assert 0 < ov_7d["diesel_transactions"] < ov_all["diesel_transactions"]
    assert ov_7d["cng_anomalies_count"] <= ov_all["cng_anomalies_count"]
    assert ov_7d["min_data_date"] == ov_all["min_data_date"]
    assert ov_7d["active_start_date"] == start_d.isoformat()

    cmd_7d = (await api_client.get(f"/api/v1/fleet/command-center?{qs}")).json()
    assert cmd_7d["total_vehicles"] == 20
    assert cmd_7d["total_cng_volume_m3"] < 50_000

    wb_7d = (await api_client.get(f"/api/v1/workbench/CNG?{qs}")).json()
    assert wb_7d["total_transactions"] == ov_7d["cng_transactions"]

    first_vid = wb_7d["vehicle_rankings"][0]["vehicle_id"]
    spc_all = (await api_client.get(f"/api/v1/cng/vehicles/{first_vid}/spc-series")).json()
    spc_7d = (await api_client.get(f"/api/v1/cng/vehicles/{first_vid}/spc-series?{qs}")).json()
    # Kısa pencerede dahi aracın tarihsel sağlam baz ortalaması ve 3σ sınırı bozulmamalı!
    assert spc_7d["baseline_mean"] == spc_all["baseline_mean"]
    assert spc_7d["spc_ucl"] == spc_all["spc_ucl"]
    assert len(spc_7d["points"]) < len(spc_all["points"])

    benf_7d = await api_client.get(f"/api/v1/forensics/benford?{qs}")
    assert benf_7d.status_code == 200
    assert len(benf_7d.json()) >= 2

    exec_all = await api_client.get("/api/v1/executive-intelligence")
    assert exec_all.status_code == 200
    exec_body = exec_all.json()
    assert exec_body["carbon_impact"]["total_co2e_kg"] >= 0.0
    assert "chronic_peer_outliers" in exec_body
    assert "action_attributions" in exec_body
    # SPC noktalarında sade grafik etiket alanı (point_callout_tr / triggered_rules) bulunmalı
    assert all("triggered_rules" in pt and "point_callout_tr" in pt for pt in spc_all["points"])

