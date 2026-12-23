from __future__ import annotations

import hmac
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from fuel_analytics.api.v1.router import router as v1_router
from fuel_analytics.core.config import get_settings
from fuel_analytics.core.exceptions import EntityNotFoundError, FuelAnalyticsError
from fuel_analytics.core.logging import configure_logging
from fuel_analytics.db.session import checkpoint_sqlite_wal, init_db


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    settings = get_settings()
    configure_logging(json_logs=(settings.environment == "production"))
    await init_db()
    yield
    await checkpoint_sqlite_wal(mode="TRUNCATE")


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title=settings.app_name,
        version="1.0.1",
        description="Faz 1: Veri Kalite Hattı ve Ayrıştırılmış CNG / Motorin XAI Anomali Motorları",
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.middleware("http")
    async def _verify_desktop_token(
        request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        expected = settings.desktop_token
        if expected and request.method != "OPTIONS" and request.url.path != "/api/v1/health":
            provided = request.headers.get("X-Desktop-Token", "")
            if not hmac.compare_digest(provided, expected):
                return JSONResponse(
                    status_code=403,
                    content={
                        "error": {
                            "code": "DESKTOP_TOKEN_REQUIRED",
                            "message": "Yetkisiz yerel erişim engellendi (Zero-Trust Masaüstü Koruması).",
                        }
                    },
                )
        return await call_next(request)

    @app.exception_handler(EntityNotFoundError)
    async def _handle_not_found(_req: Request, exc: EntityNotFoundError) -> JSONResponse:
        return JSONResponse(
            status_code=404,
            content={"error": {"code": exc.code, "message": exc.message}},
        )

    @app.exception_handler(FuelAnalyticsError)
    async def _handle_domain_error(_req: Request, exc: FuelAnalyticsError) -> JSONResponse:
        return JSONResponse(
            status_code=400,
            content={"error": {"code": exc.code, "message": exc.message}},
        )

    app.include_router(v1_router)
    return app


app = create_app()
