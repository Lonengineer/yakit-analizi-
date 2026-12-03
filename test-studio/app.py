from __future__ import annotations

import ast
import asyncio
import hmac
import json
import os
import subprocess
import sys
import time
import uuid
from collections.abc import AsyncIterator, Awaitable, Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, StreamingResponse
from pydantic import BaseModel, Field

STUDIO_ROOT = Path(__file__).resolve().parent
SUITES_DIR = STUDIO_ROOT / "suites"
RESULTS_DIR = STUDIO_ROOT / "results"
LATEST_REPORT_FILE = RESULTS_DIR / "latest_report.json"
STATE_BY_NODE_FILE = RESULTS_DIR / "state_by_nodeid.json"
BENCHMARK_FILE = RESULTS_DIR / "latest_benchmark.json"
STATIC_INDEX = STUDIO_ROOT / "static" / "index.html"

SUITE_CATEGORIES: dict[str, dict[str, str]] = {
    "all": {
        "title": "Tüm Test Paketleri",
        "short_title": "Tümü",
        "path": "suites",
        "icon": "layers",
        "description": "Matematik, Veri Kalitesi, API Kontrat, Performans (500 Otobüs) ve Arayüz testlerinin tamamı",
    },
    "matematik": {
        "title": "Matematik & İstatistik Doğrulaması",
        "short_title": "Matematik",
        "path": "suites/matematik",
        "icon": "sigma",
        "description": "Benford 1./2. basamak aksiyomları, Shewhart 3σ, EWMA, Winsorized CUSUM, Empirik Bayes ve SHAP",
    },
    "veri_kalitesi": {
        "title": "Veri Alım, Mutabakat & Karantina",
        "short_title": "Veri Kalitesi",
        "path": "suites/veri_kalitesi",
        "icon": "shield",
        "description": "22/20 plaka mutabakatı, akıllı Excel/CSV tekilleştirme, SHA-256 idempotency ve sayaç monotonluk",
    },
    "api_kontrat": {
        "title": "API Kontrat, Tarih Filtresi & İzolasyon",
        "short_title": "API Kontrat",
        "path": "suites/api_kontrat",
        "icon": "server",
        "description": "CNG/Motorin motor sızıntı koruması, dinamik tarih aralığı filtresi, sayfalama ve Zero-Trust token",
    },
    "performans": {
        "title": "Performans & Ölçeklenebilirlik (500 Otobüs)",
        "short_title": "Performans",
        "path": "suites/performans",
        "icon": "zap",
        "description": "500 otobüs ve 20.000+ ikmalde vektörel alım hızı (satır/sn), ML+SHAP süresi ve <250ms API SLA",
    },
    "ui": {
        "title": "Arayüz (UI), Sanal Tablo & Masaüstü .exe",
        "short_title": "Arayüz & .exe",
        "path": "suites/ui",
        "icon": "monitor",
        "description": "Strict TypeScript tip kontrolü, 18 Vitest arayüz bileşen testi ve paketlenmiş Windows .exe testi",
    },
}

_TR_WORD_MAP: dict[str, str] = {
    "benford": "Benford",
    "olasilik": "Olasılık",
    "aksiyomlari": "Aksiyomları",
    "ve": "ve",
    "log10": "Log10",
    "kesinligi": "Kesinliği",
    "shewhart": "Shewhart",
    "spc": "SPC",
    "maskeleme": "Maskeleme",
    "direnci": "Direnci",
    "ewma": "EWMA",
    "sinsi": "Sinsi",
    "artis": "Artış",
    "yakinsama": "Yakınsama",
    "dogrulugu": "Doğruluğu",
    "isolation": "Isolation",
    "forest": "Forest",
    "shap": "SHAP",
    "olcekleme": "Ölçekleme",
    "tutarliligi": "Tutarlılığı",
    "yuksek": "Yüksek",
    "orneklem": "Örneklem",
    "nigrini": "Nigrini",
    "mad": "MAD",
    "korumasi": "Koruması",
    "tabular": "Tabular",
    "cusum": "CUSUM",
    "kalici": "Kalıcı",
    "kucuk": "Küçük",
    "kayma": "Kayma",
    "hassasiyeti": "Hassasiyeti",
    "ikinci": "2.",
    "basamak": "Basamak",
    "sabit": "Sabit",
    "depo": "Depo",
    "kalibrasyonu": "Kalibrasyonu",
    "winsorized": "Winsorized",
    "tekil": "Tekil",
    "sok": "Şok",
    "sonrasi": "Sonrası",
    "hafiza": "Hafıza",
    "empirik": "Empirik",
    "bayes": "Bayes",
    "karma": "Karma",
    "arac": "Araç",
    "sinifi": "Sınıfı",
    "olcek": "Ölçek",
    "degismezligi": "Değişmezliği",
    "karne": "Karne",
    "capraz": "Çapraz",
    "mutabakat": "Mutabakat",
    "csv": "CSV",
    "excel": "Excel",
    "bayt": "Bayt",
    "okuma": "Okuma",
    "idempotency": "Tekilleştirme (Idempotency)",
    "sayac": "Sayaç",
    "monotonluk": "Monotonluk",
    "veri": "Veri",
    "kalite": "Kalite",
    "skoru": "Skoru",
    "akilli": "Akıllı",
    "ust": "Üst",
    "uste": "Üste",
    "binme": "Binme",
    "engeli": "Engeli",
    "degisen": "Değişen",
    "satir": "Satır",
    "guncelleme": "Güncelleme",
    "motorin": "Motorin",
    "aktarim": "Aktarım",
    "sure": "Süre",
    "zinciri": "Zinciri",
    "cng": "CNG",
    "uc": "Uç",
    "nokta": "Nokta",
    "izolasyonu": "İzolasyonu",
    "sunucu": "Sunucu",
    "tarafli": "Taraflı",
    "sayfalama": "Sayfalama",
    "kontrati": "Kontratı",
    "dosya": "Dosya",
    "yukleme": "Yükleme",
    "domain": "Domain",
    "hata": "Hata",
    "zarfi": "Zarfı",
    "masaustu": "Masaüstü",
    "zero": "Zero",
    "trust": "Trust",
    "token": "Token",
    "workbench": "Çalışma Alanı",
    "genel": "Genel",
    "coklu": "Çoklu",
    "tek": "Tek",
    "kapsam": "Kapsam",
    "modlari": "Modları",
    "dinamik": "Dinamik",
    "tarih": "Tarih",
    "araligi": "Aralığı",
    "filtreleme": "Filtreleme",
    "otobus": "Otobüs",
    "ikmal": "İkmal",
    "sifir": "Sıfır",
    "donma": "Donma",
    "hiz": "Hız",
    "testi": "Testi",
    "frontend": "Ön Yüz",
    "typescript": "TypeScript",
    "kati": "Katı",
    "tip": "Tip",
    "kontrolu": "Kontrolü",
    "vitest": "Vitest",
    "sanal": "Sanal",
    "tablo": "Tablo",
    "bilesenleri": "Bileşenleri",
    "windows": "Windows",
    "exe": ".exe",
    "paketi": "Paketi",
    "cift": "Çift",
    "pencere": "Pencere",
    "sidecar": "Sidecar",
}


def _humanize_test_name(func_name: str) -> str:
    clean = func_name[5:] if func_name.startswith("test_") else func_name
    parts = clean.split("_")
    out = [_TR_WORD_MAP.get(p.lower(), p.capitalize()) for p in parts if p]
    return " ".join(out)


def _describe_assertion_tr(expr: str) -> str:
    if "status_code ==" in expr:
        return f"HTTP yanıt durum kodunun beklenen değerde olduğu doğrulanır ({expr})"
    if "is_manipulated_suspect is False" in expr or "not res" in expr:
        return "Doğal dağılımlı veride yanlış pozitif (sahte alarm) üretilmediği doğrulanır"
    if "is_manipulated_suspect" in expr:
        return "Yapay/manipüle edilmiş verinin adli Benford filtresince yakalandığı doğrulanır"
    if "allclose" in expr or "abs(" in expr:
        return f"Sayısal hesaplama sonucunun teorik formülle hassas eşleştiği doğrulanır ({expr})"
    if "returncode == 0" in expr:
        return "Alt sürecin sıfır hata koduyla (başarıyla) tamamlandığı doğrulanır"
    if "in " in expr:
        return f"Beklenen kayıt veya kural çıktısının sonuç kümesinde yer aldığı doğrulanır ({expr})"
    return f"Koşul doğrulanır: {expr}"


def _extract_execution_steps_from_ast(fn_node: ast.FunctionDef | ast.AsyncFunctionDef) -> list[str]:
    steps: list[str] = []
    seen: set[str] = set()

    def _add(txt: str) -> None:
        if txt not in seen:
            seen.add(txt)
            steps.append(txt)

    src = ast.unparse(fn_node)
    if "generate_synthetic_fleet_bundle" in src:
        _add("Kontrollü sentetik filo envanteri ve CNG/Motorin ikmal kayıtları hazırlanır.")
    if "DataFrame" in src or "np.array" in src or "default_rng" in src:
        _add("Matematiksel test vektörleri ve girdi matrisleri bellekte oluşturulur.")
    if "IngestionPipelineService" in src or "ingest_records" in src or "ingest_bytes" in src:
        _add("Veri alım hattı (şema doğrulama, SHA-256 tekilleştirme ve sayaç filtresi) çalıştırılır.")
    if "SmartExcelSyncService" in src or "process_records" in src:
        _add("Akıllı Excel senkronizasyon motoru ile önizleme/fark (INSERT/UPDATE/SKIP) analizi yürütülür.")
    if "compute_robust_spc_bounds" in src or "CngAnomalyEngine" in src:
        _add("CNG 5 katmanlı istatistiksel süreç kontrol (Shewhart, EWMA, CUSUM, MAD, IForest) motoru koşturulur.")
    if "compute_ewma_series" in src or "compute_tabular_cusum_upper" in src:
        _add("Özyinelemeli EWMA ve Page Tabular CUSUM zaman serisi denklemleri hesaplanır.")
    if "evaluate_benford_law" in src:
        _add("Nigrini Benford rakam olasılıkları, Ki-Kare (χ²) ve MAD uygunluk metrikleri hesaplanır.")
    if "IsolationForestXaiScorer" in src or "AnalyticsOrchestratorService" in src:
        _add("Çok boyutlu Isolation Forest anomali skorlaması ve Türkçe TreeSHAP açıklamaları üretilir.")
    if "client.post" in src or "client.get" in src or "contract_client" in src or "c.get" in src:
        _add("FastAPI sunucusuna asenkron HTTP istekleri gönderilerek JSON kontrat yanıtları alınır.")
    if "subprocess.run" in src:
        _add("Harici doğrulama aracı (TypeScript / Vitest / Masaüstü .exe) izole alt süreçte çalıştırılır.")

    if not steps:
        _add("Test ortamı ve girdi parametreleri hazırlanarak hedef fonksiyon çağrılır.")
    _add("Çıktılar tüm matematiksel ve yapısal doğrulama (assert) kurallarından geçirilir.")
    return steps


def _load_saved_node_states() -> dict[str, dict[str, Any]]:
    if not STATE_BY_NODE_FILE.exists():
        return {}
    try:
        data = json.loads(STATE_BY_NODE_FILE.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def _save_node_states(states: dict[str, dict[str, Any]]) -> None:
    RESULTS_DIR.mkdir(parents=True, exist_ok=True)
    STATE_BY_NODE_FILE.write_text(
        json.dumps(states, ensure_ascii=False, indent=2), encoding="utf-8"
    )


def discover_test_catalog() -> dict[str, Any]:
    """
    Test dosyalarını AST ile tarayarak koşturmadan önce dahi tüm kategorileri,
    tekil testlerin ne yaptığını, adımlarını ve doğrulama kurallarını döner.
    """
    saved_states = _load_saved_node_states()
    items: list[dict[str, Any]] = []

    py_files = sorted(SUITES_DIR.rglob("test_*.py"))
    for fp in py_files:
        rel_path = fp.relative_to(STUDIO_ROOT).as_posix()
        parts = rel_path.split("/")
        category = parts[1] if len(parts) >= 3 else "genel"
        raw_text = fp.read_text(encoding="utf-8")
        src_lines = raw_text.splitlines()
        tree = ast.parse(raw_text, filename=rel_path)

        for node in tree.body:
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name.startswith("test_"):
                nodeid = f"{rel_path}::{node.name}"
                doc = (ast.get_docstring(node) or "").strip()
                clean_doc = " ".join(doc.split())

                assertions: list[dict[str, Any]] = []
                for sub in ast.walk(node):
                    if isinstance(sub, ast.Assert):
                        expr_str = ast.unparse(sub.test)
                        assertions.append(
                            {
                                "lineno": int(sub.lineno),
                                "expr": expr_str,
                                "explanation_tr": _describe_assertion_tr(expr_str),
                            }
                        )

                start_ln = max(1, int(node.lineno))
                end_ln = int(getattr(node, "end_lineno", start_ln + 15))
                snippet = "\n".join(src_lines[start_ln - 1 : end_ln])

                prev = saved_states.get(nodeid, {})
                items.append(
                    {
                        "nodeid": nodeid,
                        "name": node.name,
                        "title_tr": _humanize_test_name(node.name),
                        "category": category,
                        "category_title": SUITE_CATEGORIES.get(category, {}).get("title", category),
                        "file_path": rel_path,
                        "line_no": start_ln,
                        "is_async": isinstance(node, ast.AsyncFunctionDef),
                        "description_tr": clean_doc,
                        "execution_steps_tr": _extract_execution_steps_from_ast(node),
                        "planned_assertions": assertions,
                        "planned_assertion_count": len(assertions),
                        "source_code": snippet,
                        "status": prev.get("status", "NOT_RUN"),
                        "duration_ms": prev.get("duration_ms"),
                        "last_run_at": prev.get("last_run_at"),
                        "passed_assertions": prev.get("passed_assertions", []),
                        "failure_analysis": prev.get("failure_analysis"),
                        "error_detail": prev.get("error_detail"),
                    }
                )

    cat_summary: dict[str, dict[str, Any]] = {}
    for key, meta in SUITE_CATEGORIES.items():
        scoped = items if key == "all" else [it for it in items if it["category"] == key]
        passed_c = sum(1 for it in scoped if it["status"] == "PASSED")
        failed_c = sum(1 for it in scoped if it["status"] == "FAILED")
        cat_summary[key] = {
            **meta,
            "total_count": len(scoped),
            "passed_count": passed_c,
            "failed_count": failed_c,
            "not_run_count": len(scoped) - passed_c - failed_c,
        }

    return {
        "categories": cat_summary,
        "tests": items,
        "total_catalog_tests": len(items),
        "benchmark": json.loads(BENCHMARK_FILE.read_text(encoding="utf-8"))
        if BENCHMARK_FILE.exists()
        else None,
    }


def _persist_run_into_catalog_state(report_data: dict[str, Any]) -> None:
    states = _load_saved_node_states()
    now_iso = report_data.get("generated_at") or datetime.now(UTC).isoformat()
    for t in report_data.get("tests", []):
        nid = str(t.get("nodeid", "")).replace("\\", "/")
        if not nid:
            continue
        states[nid] = {
            "status": t.get("status", "PASSED"),
            "duration_ms": t.get("duration_ms", 0.0),
            "last_run_at": now_iso,
            "passed_assertions": t.get("passed_assertions", []),
            "failure_analysis": t.get("failure_analysis"),
            "error_detail": t.get("error_detail"),
        }
    _save_node_states(states)


app = FastAPI(
    title="Yakıt Analizi - Etkileşimli Test, Sunum ve Kök Neden Stüdyosu",
    version="0.2.0",
)


@app.middleware("http")
async def _studio_zero_trust_guard(
    request: Request, call_next: Callable[[Request], Awaitable[Response]]
) -> Response:
    expected = os.environ.get("FUEL_DESKTOP_TOKEN")
    if expected and request.url.path.startswith("/api/") and request.url.path != "/api/health":
        provided = request.headers.get("X-Desktop-Token", "")
        if not hmac.compare_digest(provided, expected):
            return JSONResponse(status_code=403, content={"detail": "Yetkisiz masaüstü erişimi."})
    return await call_next(request)


@app.get("/api/health")
async def studio_health() -> dict[str, str]:
    return {"status": "healthy", "service": "test-studio"}


class RunSuiteRequest(BaseModel):
    category: str = "all"
    nodeids: list[str] | None = None
    visual_mode: bool = False
    step_delay_ms: int = Field(default=650, ge=0, le=4000)


def _resolve_pytest_targets(req: RunSuiteRequest) -> tuple[list[str], str]:
    catalog = discover_test_catalog()
    valid_nodeids = {t["nodeid"] for t in catalog["tests"]}

    if req.nodeids:
        cleaned: list[str] = []
        for raw_id in req.nodeids:
            norm = raw_id.replace("\\", "/").strip()
            if norm not in valid_nodeids:
                raise HTTPException(status_code=400, detail=f"Geçersiz veya tanımsız test: {raw_id}")
            cleaned.append(norm)
        label = cleaned[0].split("::")[-1] if len(cleaned) == 1 else f"{len(cleaned)} Seçili Test"
        return cleaned, label

    if req.category not in SUITE_CATEGORIES:
        raise HTTPException(status_code=400, detail=f"Geçersiz test kategorisi: {req.category}")
    return [SUITE_CATEGORIES[req.category]["path"]], req.category


def _run_pytest_sync(req: RunSuiteRequest) -> dict[str, Any]:
    targets, scope_label = _resolve_pytest_targets(req)
    RESULTS_DIR.mkdir(parents=True, exist_ok=True)
    run_tag = uuid.uuid4().hex[:8]
    report_file = RESULTS_DIR / f"report_{run_tag}.json"

    env = os.environ.copy()
    env["STUDIO_JSON_REPORT"] = str(report_file)
    env["STUDIO_STEP_DELAY_MS"] = str(req.step_delay_ms if req.visual_mode else 0)

    proc = subprocess.run(
        [sys.executable, "-m", "pytest", *targets, "-q"],
        cwd=str(STUDIO_ROOT),
        env=env,
        capture_output=True,
        text=True,
        timeout=300,
        check=False,
    )

    if report_file.exists():
        data: dict[str, Any] = json.loads(report_file.read_text(encoding="utf-8"))
        try:
            report_file.unlink()
        except OSError:
            pass
    else:
        data = {
            "generated_at": datetime.now(UTC).isoformat(),
            "exit_code": proc.returncode,
            "total_tests": 0,
            "passed": 0,
            "failed": 1 if proc.returncode != 0 else 0,
            "pass_rate_pct": 0.0,
            "total_duration_ms": 0.0,
            "tests": [],
        }

    data["selected_category"] = scope_label
    data["raw_stdout"] = proc.stdout[-4000:]
    data["raw_stderr"] = proc.stderr[-4000:]
    data["benchmark"] = (
        json.loads(BENCHMARK_FILE.read_text(encoding="utf-8")) if BENCHMARK_FILE.exists() else None
    )

    _persist_run_into_catalog_state(data)
    LATEST_REPORT_FILE.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    return data


@app.get("/", response_class=HTMLResponse)
async def serve_studio_ui() -> FileResponse:
    return FileResponse(STATIC_INDEX)


@app.get("/api/categories")
async def get_categories() -> dict[str, dict[str, str]]:
    return SUITE_CATEGORIES


@app.get("/api/catalog")
async def get_studio_catalog() -> dict[str, Any]:
    return await asyncio.to_thread(discover_test_catalog)


@app.post("/api/reset-history")
async def reset_test_history() -> dict[str, Any]:
    if STATE_BY_NODE_FILE.exists():
        STATE_BY_NODE_FILE.unlink()
    if LATEST_REPORT_FILE.exists():
        LATEST_REPORT_FILE.unlink()
    return await asyncio.to_thread(discover_test_catalog)


@app.get("/api/latest")
async def get_latest_results() -> dict[str, Any]:
    if LATEST_REPORT_FILE.exists():
        data: dict[str, Any] = json.loads(LATEST_REPORT_FILE.read_text(encoding="utf-8"))
        if BENCHMARK_FILE.exists():
            data["benchmark"] = json.loads(BENCHMARK_FILE.read_text(encoding="utf-8"))
        return data
    return {
        "generated_at": None,
        "total_tests": 0,
        "passed": 0,
        "failed": 0,
        "pass_rate_pct": 0.0,
        "total_duration_ms": 0.0,
        "tests": [],
        "benchmark": json.loads(BENCHMARK_FILE.read_text(encoding="utf-8"))
        if BENCHMARK_FILE.exists()
        else None,
    }


@app.post("/api/run")
async def run_test_suite(req: RunSuiteRequest) -> dict[str, Any]:
    return await asyncio.to_thread(_run_pytest_sync, req)


@app.post("/api/run-stream")
async def run_test_suite_stream(req: RunSuiteRequest) -> StreamingResponse:
    """
    Hem Geliştirici Hızlı Modunda hem Sunum (Adım Adım Görsel İzleme) Modunda
    test başlangıçlarını, doğrulanan her bir assert adımını ve nihai raporu
    NDJSON (Newline-Delimited JSON) akışı olarak canlı iletir.
    """
    targets, scope_label = _resolve_pytest_targets(req)
    RESULTS_DIR.mkdir(parents=True, exist_ok=True)
    run_tag = uuid.uuid4().hex[:10]
    stream_file = RESULTS_DIR / f"stream_{run_tag}.jsonl"
    report_file = RESULTS_DIR / f"report_{run_tag}.json"
    stream_file.write_text("", encoding="utf-8")

    env = os.environ.copy()
    env["STUDIO_STREAM_FILE"] = str(stream_file)
    env["STUDIO_JSON_REPORT"] = str(report_file)
    env["STUDIO_STEP_DELAY_MS"] = str(req.step_delay_ms if req.visual_mode else 0)

    async def _event_generator() -> AsyncIterator[bytes]:
        t0 = time.perf_counter()
        proc = subprocess.Popen(
            [sys.executable, "-m", "pytest", *targets, "-q"],
            cwd=str(STUDIO_ROOT),
            env=env,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        read_offset = 0
        try:
            while True:
                if stream_file.exists():
                    with open(stream_file, "rb") as sf:
                        sf.seek(read_offset)
                        chunk_bytes = sf.read()
                        if chunk_bytes:
                            last_nl = chunk_bytes.rfind(b"\n")
                            if last_nl != -1:
                                complete_bytes = chunk_bytes[: last_nl + 1]
                                read_offset += len(complete_bytes)
                                yield complete_bytes

                ret = proc.poll()
                if ret is not None:
                    if stream_file.exists():
                        with open(stream_file, "rb") as sf:
                            sf.seek(read_offset)
                            rem_bytes = sf.read().strip()
                            if rem_bytes:
                                yield rem_bytes + b"\n"
                    break

                if (time.perf_counter() - t0) > 360:
                    proc.kill()
                    break
                await asyncio.sleep(0.06)

            out_str, err_str = proc.communicate(timeout=5)
            if report_file.exists():
                final_report: dict[str, Any] = json.loads(report_file.read_text(encoding="utf-8"))
            else:
                final_report = {
                    "generated_at": datetime.now(UTC).isoformat(),
                    "exit_code": proc.returncode or 0,
                    "total_tests": 0,
                    "passed": 0,
                    "failed": 1 if proc.returncode else 0,
                    "pass_rate_pct": 0.0,
                    "total_duration_ms": round((time.perf_counter() - t0) * 1000.0, 2),
                    "tests": [],
                }

            final_report["selected_category"] = scope_label
            final_report["raw_stdout"] = (out_str or "")[-4000:]
            final_report["raw_stderr"] = (err_str or "")[-4000:]
            final_report["benchmark"] = (
                json.loads(BENCHMARK_FILE.read_text(encoding="utf-8"))
                if BENCHMARK_FILE.exists()
                else None
            )

            _persist_run_into_catalog_state(final_report)
            LATEST_REPORT_FILE.write_text(
                json.dumps(final_report, ensure_ascii=False, indent=2), encoding="utf-8"
            )
            updated_catalog = discover_test_catalog()

            done_evt = {
                "event": "run_complete",
                "report": final_report,
                "catalog": updated_catalog,
            }
            yield (json.dumps(done_evt, ensure_ascii=False) + "\n").encode("utf-8")
        finally:
            if proc.poll() is None:
                proc.kill()
            for tmp_f in (stream_file, report_file):
                try:
                    if tmp_f.exists():
                        tmp_f.unlink()
                except OSError:
                    pass

    return StreamingResponse(_event_generator(), media_type="application/x-ndjson")
