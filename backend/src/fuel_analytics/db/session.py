from __future__ import annotations

from collections.abc import AsyncIterator
from typing import Any

from sqlalchemy import event, text
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)

from fuel_analytics.core.config import get_settings
from fuel_analytics.db.base import Base

_engine: AsyncEngine | None = None
_session_factory: async_sessionmaker[AsyncSession] | None = None


def build_async_engine(database_url: str, echo: bool = False) -> AsyncEngine:
    """
    SQLite (WAL + RAM önbellek) ve PostgreSQL (asyncpg havuzu) için yüksek
    eşzamanlılıklı, binlerce aracı kasmadan işleyen AsyncEngine oluşturur.
    """
    is_sqlite = database_url.startswith("sqlite")
    engine_kwargs: dict[str, Any] = {"echo": echo}

    if not is_sqlite:
        engine_kwargs.update(
            {
                "pool_size": 20,
                "max_overflow": 40,
                "pool_pre_ping": True,
            }
        )

    engine = create_async_engine(database_url, **engine_kwargs)

    if is_sqlite:
        @event.listens_for(engine.sync_engine, "connect")
        def _set_sqlite_pragmas(dbapi_connection: Any, _connection_record: Any) -> None:
            cursor = dbapi_connection.cursor()
            # Bellek-içi (:memory:) hariç dosya tabanlı SQLite'ta WAL aktifleştirilir
            cursor.execute("PRAGMA journal_mode=WAL;")
            cursor.execute("PRAGMA synchronous=NORMAL;")
            cursor.execute("PRAGMA foreign_keys=ON;")
            cursor.execute("PRAGMA temp_store=MEMORY;")
            cursor.execute("PRAGMA cache_size=-64000;")
            cursor.execute("PRAGMA busy_timeout=5000;")
            cursor.close()

    return engine


def get_engine() -> AsyncEngine:
    """Paylaşımlı uygulama veritabanı motorunu döner."""
    global _engine
    if _engine is None:
        settings = get_settings()
        _engine = build_async_engine(settings.database_url, echo=settings.debug)
    return _engine


def get_session_factory() -> async_sessionmaker[AsyncSession]:
    """Asenkron oturum fabrikasını döner."""
    global _session_factory
    if _session_factory is None:
        _session_factory = async_sessionmaker(
            bind=get_engine(),
            expire_on_commit=False,
            autoflush=False,
        )
    return _session_factory


async def init_db(engine: AsyncEngine | None = None) -> None:
    """Tabloları ve indeksleri idempotent olarak oluşturur."""
    import fuel_analytics.db.models  # noqa: F401

    target_engine = engine or get_engine()
    async with target_engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)


async def checkpoint_sqlite_wal(
    engine: AsyncEngine | None = None,
    mode: str = "TRUNCATE",
) -> bool:
    """SQLite WAL günlüğünü ana veritabanı dosyasına güvenli biçimde işler."""
    target_engine = engine or get_engine()
    if target_engine.dialect.name != "sqlite":
        return False
    db_name = target_engine.url.database or ""
    if not db_name or db_name == ":memory:":
        return False

    safe_mode = mode if mode in {"PASSIVE", "FULL", "RESTART", "TRUNCATE"} else "PASSIVE"
    try:
        async with target_engine.connect() as conn:
            await conn.execute(text(f"PRAGMA wal_checkpoint({safe_mode});"))
        return True
    except Exception:
        return False


async def get_db_session() -> AsyncIterator[AsyncSession]:
    """FastAPI bağımlılık enjeksiyonu için oturum üreteci."""
    factory = get_session_factory()
    async with factory() as session:
        yield session
