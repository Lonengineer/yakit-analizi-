from __future__ import annotations

import json
import os
import time
from datetime import UTC, datetime
from typing import Any

import pytest

_COLLECTED_DOCS: dict[str, str] = {}
_PASSED_ASSERTIONS: dict[str, list[dict[str, Any]]] = {}
_RESULTS: list[dict[str, Any]] = []
_SESSION_START: float = 0.0
_STEP_DELAY_SEC: float = 0.0
_STREAM_PATH: str | None = None


def _normalize_nodeid(nodeid: str) -> str:
    return nodeid.replace("\\", "/")


def _detect_category(nodeid: str) -> str:
    norm = _normalize_nodeid(nodeid)
    for cat in ("matematik", "veri_kalitesi", "api_kontrat", "performans", "ui"):
        if f"suites/{cat}/" in norm or f"{cat}/" in norm:
            return cat
    return "genel"


def _emit_stream_event(event_type: str, payload: dict[str, Any]) -> None:
    if not _STREAM_PATH:
        return
    record = {
        "event": event_type,
        "ts": datetime.now(UTC).isoformat(),
        **payload,
    }
    try:
        with open(_STREAM_PATH, "a", encoding="utf-8", newline="\n") as f:
            f.write(json.dumps(record, ensure_ascii=False) + "\n")
            f.flush()
    except OSError:
        pass


def _parse_failure_root_cause(longrepr_str: str) -> dict[str, Any]:
    """
    Pytest hata çıktısını ayrıştırarak kullanıcıya 'Hangi satırda, hangi koşulda
    ve neden geçmediğini' yapılandırılmış olarak sunar.
    """
    lines = [ln.rstrip() for ln in longrepr_str.splitlines() if ln.strip()]
    failed_expr = ""
    diff_lines: list[str] = []
    error_type = "AssertionError"
    location = ""

    for ln in lines:
        stripped = ln.strip()
        if stripped.startswith(">"):
            failed_expr = stripped.lstrip(">").strip()
        elif stripped.startswith("E "):
            clean_e = stripped[2:].strip()
            diff_lines.append(clean_e)
            if ":" in clean_e and not clean_e.startswith("+") and not clean_e.startswith("where"):
                head = clean_e.split(":", 1)[0].strip()
                if head.endswith("Error") or head.endswith("Exception") or head == "Failed":
                    error_type = head

    for ln in reversed(lines):
        if ".py:" in ln and ":" in ln:
            location = ln.strip()
            break

    primary_reason = diff_lines[0] if diff_lines else (lines[-1] if lines else "Bilinmeyen test hatası")
    return {
        "error_type": error_type,
        "location": location,
        "failed_expression": failed_expr,
        "primary_reason": primary_reason,
        "diff_explanation": diff_lines[:8],
    }


def pytest_sessionstart(session: pytest.Session) -> None:
    global _SESSION_START, _STEP_DELAY_SEC, _STREAM_PATH
    _SESSION_START = time.perf_counter()
    _RESULTS.clear()
    _COLLECTED_DOCS.clear()
    _PASSED_ASSERTIONS.clear()

    raw_delay = os.environ.get("STUDIO_STEP_DELAY_MS", "0").strip()
    try:
        _STEP_DELAY_SEC = max(0.0, min(5.0, float(raw_delay) / 1000.0))
    except ValueError:
        _STEP_DELAY_SEC = 0.0

    _STREAM_PATH = os.environ.get("STUDIO_STREAM_FILE") or None
    if _STREAM_PATH:
        os.makedirs(os.path.dirname(_STREAM_PATH), exist_ok=True)


def pytest_collection_modifyitems(
    session: pytest.Session, config: pytest.Config, items: list[pytest.Item]
) -> None:
    _emit_stream_event(
        "session_start",
        {
            "total_expected": len(items),
            "visual_mode": _STEP_DELAY_SEC > 0.0,
            "step_delay_ms": round(_STEP_DELAY_SEC * 1000.0),
            "queued_nodeids": [_normalize_nodeid(it.nodeid) for it in items],
        },
    )


def pytest_runtest_setup(item: pytest.Item) -> None:
    nid = _normalize_nodeid(item.nodeid)
    doc = (item.obj.__doc__ or "").strip() if hasattr(item, "obj") else ""
    clean_doc = " ".join(doc.split())
    _COLLECTED_DOCS[nid] = clean_doc
    _PASSED_ASSERTIONS[nid] = []

    _emit_stream_event(
        "test_start",
        {
            "nodeid": nid,
            "name": item.name,
            "category": _detect_category(nid),
            "description_tr": clean_doc,
        },
    )
    if _STEP_DELAY_SEC > 0.0:
        time.sleep(_STEP_DELAY_SEC * 0.55)


def pytest_assertion_pass(item: pytest.Item, lineno: int, orig: str, expl: str) -> None:
    nid = _normalize_nodeid(item.nodeid)
    clean_orig = " ".join(orig.strip().split())
    clean_expl = " ".join(expl.strip().splitlines()[0].split()) if expl else clean_orig
    entry = {
        "lineno": int(lineno),
        "expr": clean_orig,
        "evaluated": clean_expl[:240],
    }
    _PASSED_ASSERTIONS.setdefault(nid, []).append(entry)

    if _STREAM_PATH:
        _emit_stream_event(
            "assertion_pass",
            {
                "nodeid": nid,
                "name": item.name,
                "step_index": len(_PASSED_ASSERTIONS[nid]),
                "lineno": int(lineno),
                "expr": clean_orig,
                "evaluated": clean_expl[:240],
            },
        )
    if _STEP_DELAY_SEC > 0.0:
        time.sleep(_STEP_DELAY_SEC)


@pytest.hookimpl(hookwrapper=True)
def pytest_runtest_makereport(item: pytest.Item, call: pytest.CallInfo[None]) -> Any:
    outcome = yield
    report = outcome.get_result()
    nid = _normalize_nodeid(item.nodeid)
    if nid not in _COLLECTED_DOCS:
        doc = (item.obj.__doc__ or "").strip() if hasattr(item, "obj") else ""
        _COLLECTED_DOCS[nid] = " ".join(doc.split())

    if report.when == "call" or (report.when == "setup" and report.failed):
        status = "PASSED" if report.passed else ("SKIPPED" if report.skipped else "FAILED")
        err_str = str(report.longrepr) if report.failed else None
        failure_analysis = _parse_failure_root_cause(err_str) if err_str else None
        passed_checks = list(_PASSED_ASSERTIONS.get(nid, []))

        rec = {
            "nodeid": nid,
            "name": item.name,
            "category": _detect_category(nid),
            "description_tr": _COLLECTED_DOCS.get(nid, ""),
            "status": status,
            "duration_ms": round(report.duration * 1000.0, 2),
            "passed_assertions": passed_checks,
            "passed_assertion_count": len(passed_checks),
            "failure_analysis": failure_analysis,
            "error_detail": err_str,
        }
        _RESULTS.append(rec)
        _emit_stream_event("test_finish", rec)
        if _STEP_DELAY_SEC > 0.0:
            time.sleep(_STEP_DELAY_SEC * 0.35)


def pytest_sessionfinish(session: pytest.Session, exitstatus: int) -> None:
    total_ms = round((time.perf_counter() - _SESSION_START) * 1000.0, 2)
    passed = sum(1 for r in _RESULTS if r["status"] == "PASSED")
    failed = sum(1 for r in _RESULTS if r["status"] == "FAILED")

    payload = {
        "generated_at": datetime.now(UTC).isoformat(),
        "exit_code": int(exitstatus),
        "visual_mode": _STEP_DELAY_SEC > 0.0,
        "total_tests": len(_RESULTS),
        "passed": passed,
        "failed": failed,
        "pass_rate_pct": round((passed / max(len(_RESULTS), 1)) * 100.0, 1),
        "total_duration_ms": total_ms,
        "tests": _RESULTS,
    }
    _emit_stream_event("session_finish", payload)

    out_path = os.environ.get("STUDIO_JSON_REPORT")
    if not out_path:
        return
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)
