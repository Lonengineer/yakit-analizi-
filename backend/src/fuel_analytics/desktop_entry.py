from __future__ import annotations

import argparse
import contextlib
import multiprocessing
import os
import sys
from pathlib import Path


def _ensure_sqlite_dir() -> None:
    """FUEL_DATABASE_URL içindeki yerel SQLite dosyasının üst klasörünü oluşturur."""
    db_url = os.environ.get("FUEL_DATABASE_URL", "")
    prefix = "sqlite+aiosqlite:///"
    if not db_url.startswith(prefix):
        return
    raw_path = db_url.removeprefix(prefix)
    if not raw_path or raw_path == ":memory:":
        return
    Path(raw_path).parent.mkdir(parents=True, exist_ok=True)


def main() -> None:
    """Derlenmiş bağımsız masaüstü arka uç sunucusunu başlatır."""
    parser = argparse.ArgumentParser(
        description="Belediye Filo Yakıt Analizi - Yerel Arka Uç Servisi"
    )
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args()

    _ensure_sqlite_dir()

    with contextlib.ExitStack() as stack:
        if sys.stdout is None:
            sys.stdout = stack.enter_context(Path(os.devnull).open("w", encoding="utf-8"))
        if sys.stderr is None:
            sys.stderr = stack.enter_context(Path(os.devnull).open("w", encoding="utf-8"))

        import uvicorn

        from fuel_analytics.api.main import app

        uvicorn.run(
            app,
            host=args.host,
            port=args.port,
            log_level="warning",
            access_log=False,
            log_config=None,
        )


if __name__ == "__main__":
    multiprocessing.freeze_support()
    main()
