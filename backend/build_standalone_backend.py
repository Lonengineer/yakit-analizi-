from __future__ import annotations

from pathlib import Path

import PyInstaller.__main__


def build() -> None:
    """Backend servisini kaynak kodsız bağımsız Windows yürütülebilir paketine derler."""
    backend_dir = Path(__file__).resolve().parent
    repo_root = backend_dir.parent
    dist_dir = repo_root / "desktop" / "backend-dist"
    work_dir = backend_dir / "build" / "pyinstaller"
    spec_dir = backend_dir / "build"
    src_dir = backend_dir / "src"
    entry_script = src_dir / "fuel_analytics" / "desktop_entry.py"

    hidden_imports = [
        "fuel_analytics.api.main",
        "uvicorn.logging",
        "uvicorn.loops",
        "uvicorn.loops.auto",
        "uvicorn.protocols",
        "uvicorn.protocols.http",
        "uvicorn.protocols.http.auto",
        "uvicorn.protocols.http.h11_impl",
        "uvicorn.protocols.http.httptools_impl",
        "uvicorn.protocols.websockets",
        "uvicorn.protocols.websockets.auto",
        "uvicorn.lifespan",
        "uvicorn.lifespan.on",
        "aiosqlite",
        "sqlite3",
        "sqlalchemy.dialects.sqlite.aiosqlite",
        "sqlalchemy.sql.default_comparator",
        "pydantic_settings",
        "multipart",
        "python_multipart",
        "structlog",
        "openpyxl",
        "sklearn.utils._typedefs",
        "sklearn.utils._heap",
        "sklearn.utils._sorting",
        "sklearn.utils._vector_sentinel",
        "sklearn.neighbors._partition_nodes",
        "sklearn.tree._utils",
        "scipy.special._cdflib",
        "scipy._lib.messagestream",
        "shap",
        "shap.explainers._tree",
    ]

    args: list[str] = [
        str(entry_script),
        "--onedir",
        "--noconfirm",
        "--clean",
        "--noconsole",
        "--name",
        "fuel-backend",
        "--distpath",
        str(dist_dir),
        "--workpath",
        str(work_dir),
        "--specpath",
        str(spec_dir),
        "--paths",
        str(src_dir),
        "--collect-data",
        "shap",
        "--collect-submodules",
        "sklearn.ensemble",
        "--collect-submodules",
        "sklearn.tree",
        "--exclude-module",
        "pytest",
        "--exclude-module",
        "mypy",
        "--exclude-module",
        "ruff",
        "--exclude-module",
        "pre_commit",
        "--exclude-module",
        "tkinter",
        "--exclude-module",
        "matplotlib",
        "--exclude-module",
        "IPython",
    ]

    for mod in hidden_imports:
        args.extend(["--hidden-import", mod])

    PyInstaller.__main__.run(args)


if __name__ == "__main__":
    build()
