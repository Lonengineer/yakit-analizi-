from __future__ import annotations

import asyncio

from httpx import ASGITransport, AsyncClient

from fuel_analytics.api.main import app
from fuel_analytics.db.session import get_engine, init_db


async def seed_initial_reference_db() -> None:
    """Yerel veritabanını 20 otobüslük (999 ikmal + 22 karne) referans veriyle hazırlar."""
    await init_db()
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://local") as client:
        resp = await client.post(
            "/api/v1/ingestion/seed-demo",
            json={"bus_count": 20, "reset_existing": True, "run_analysis": True},
        )
        print("Initial DB Seed:", resp.status_code, resp.json())
    await get_engine().dispose()


if __name__ == "__main__":
    asyncio.run(seed_initial_reference_db())
