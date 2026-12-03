from __future__ import annotations

from collections.abc import AsyncIterator
from pathlib import Path

import pytest
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker

from fuel_analytics.db.session import build_async_engine, init_db


@pytest.fixture
async def db_engine(tmp_path: Path) -> AsyncIterator[AsyncEngine]:
    """Her test için WAL modlu izole geçici SQLite motoru sağlar."""
    db_path = (tmp_path / "test_fuel.db").as_posix()
    engine = build_async_engine(f"sqlite+aiosqlite:///{db_path}", echo=False)
    await init_db(engine)
    yield engine
    await engine.dispose()


@pytest.fixture
async def db_session(db_engine: AsyncEngine) -> AsyncIterator[AsyncSession]:
    """İzole veritabanı oturumu sağlar."""
    factory = async_sessionmaker(bind=db_engine, expire_on_commit=False, autoflush=False)
    async with factory() as session:
        yield session
