from __future__ import annotations

import importlib.util
import json
from pathlib import Path

from httpx import ASGITransport, AsyncClient

STUDIO_APP_PATH = Path(__file__).resolve().parents[3] / "test-studio" / "app.py"


def _load_studio_module():
    spec = importlib.util.spec_from_file_location("test_studio_app", STUDIO_APP_PATH)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


async def test_studio_catalog_single_run_and_visual_step_streaming() -> None:
    """
    Test Stüdyosu'nun:
      1. AST üzerinden 5 kategoriyi ve tüm tekil testlerin Türkçe açıklamalarını/adımlarını keşfettiğini,
      2. Tek bir testi (nodeids) hızlı modda (0ms gecikme) çalıştırıp runtime assert kanıtlarını yakaladığını,
      3. Sunum modunda (visual_mode=True) canlı adım akışı (session_start -> test_start -> assertion_pass -> test_finish -> run_complete) ürettiğini,
      4. Kök neden hata ayrıştırıcısının (_parse_failure_root_cause) beklenen/gerçekleşen farkını çıkardığını
    doğrular.
    """
    studio_mod = _load_studio_module()
    transport = ASGITransport(app=studio_mod.app)

    async with AsyncClient(transport=transport, base_url="http://studio") as client:
        # 1. Katalog keşfi (testleri henüz koşturmadan ne yaptıklarını listeler)
        cat_resp = await client.get("/api/catalog")
        assert cat_resp.status_code == 200
        catalog = cat_resp.json()
        assert catalog["total_catalog_tests"] >= 24
        assert {"matematik", "veri_kalitesi", "api_kontrat", "performans", "ui"}.issubset(
            set(catalog["categories"].keys())
        )

        target_test = next(
            t
            for t in catalog["tests"]
            if t["name"] == "test_ewma_sinsi_artis_yakinsama_dogrulugu"
        )
        assert len(target_test["description_tr"]) > 15
        assert len(target_test["execution_steps_tr"]) >= 2
        assert target_test["planned_assertion_count"] >= 2

        # 2. Tekil test hızlı geliştirici koşusu (visual_mode=False)
        fast_resp = await client.post(
            "/api/run",
            json={
                "nodeids": [target_test["nodeid"]],
                "visual_mode": False,
                "step_delay_ms": 0,
            },
        )
        assert fast_resp.status_code == 200
        fast_data = fast_resp.json()
        assert fast_data["total_tests"] == 1
        assert fast_data["passed"] == 1
        assert len(fast_data["tests"][0]["passed_assertions"]) >= 2

        # 3. Sunum modu canlı NDJSON adım akışı (visual_mode=True, kısa 80ms test gecikmesi)
        stream_resp = await client.post(
            "/api/run-stream",
            json={
                "nodeids": [target_test["nodeid"]],
                "visual_mode": True,
                "step_delay_ms": 80,
            },
        )
        assert stream_resp.status_code == 200
        events = [
            json.loads(line)
            for line in stream_resp.text.splitlines()
            if line.strip()
        ]
        event_types = [e["event"] for e in events]
        assert "session_start" in event_types
        assert "test_start" in event_types
        assert "assertion_pass" in event_types
        assert "test_finish" in event_types
        assert event_types[-1] == "run_complete"

        # 4. Geçersiz nodeid enjeksiyonunun reddedildiğini doğrula
        bad_resp = await client.post("/api/run", json={"nodeids": ["--version"]})
        assert bad_resp.status_code == 400

    # 5. Kök neden hata ayrıştırıcısını birim düzeyinde doğrula
    conftest_path = STUDIO_APP_PATH.parent / "conftest.py"
    c_spec = importlib.util.spec_from_file_location("studio_conftest", conftest_path)
    assert c_spec is not None and c_spec.loader is not None
    c_mod = importlib.util.module_from_spec(c_spec)
    c_spec.loader.exec_module(c_mod)

    sample_repr = (
        "def test_ornek():\n"
        ">       assert hesaplanan == 100.0\n"
        "E       AssertionError: assert 84.5 == 100.0\n"
        "suites/matematik/test_ornek.py:14: AssertionError"
    )
    parsed = c_mod._parse_failure_root_cause(sample_repr)
    assert parsed["error_type"] == "AssertionError"
    assert parsed["failed_expression"] == "assert hesaplanan == 100.0"
    assert "84.5 == 100.0" in parsed["primary_reason"]
