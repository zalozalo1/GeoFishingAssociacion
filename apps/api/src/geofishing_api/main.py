import logging
import time
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from geofishing_api.dependencies import configure_local_services
from geofishing_api.request_limits import RequestBodyLimitMiddleware
from geofishing_api.routers import admin, auth, journal, photos, profile, social

logger = logging.getLogger(__name__)


@asynccontextmanager
async def local_lifespan(app: FastAPI):
    await configure_local_services(app)
    try:
        yield
    finally:
        # The local adapter keeps one connection open for the life of the process, so
        # shutdown is the only place that closes it. The Worker's D1 binding has nothing
        # to release, which is why this is asked for rather than assumed.
        close = getattr(app.state.services.db, "close", None)
        if close is not None:
            await close()


def create_app(*, local_runtime: bool = True) -> FastAPI:
    app = FastAPI(
        title="GeoFishingAssociacion API",
        summary="Backend-first fishing journal API",
        description=(
            "The authenticated REST API owns canonical journal state. Writes use client-provided "
            "resource UUIDs for safe retry, server timestamps, and entity versions for optimistic "
            "concurrency. Device storage is a cache, never the source of truth."
        ),
        version="0.1.0",
        lifespan=local_lifespan if local_runtime else None,
    )
    app.include_router(auth.router, prefix="/api/v1")
    app.include_router(admin.router, prefix="/api/v1")
    app.include_router(journal.router, prefix="/api/v1")
    app.include_router(photos.router, prefix="/api/v1")
    app.include_router(profile.router, prefix="/api/v1")
    app.include_router(social.router, prefix="/api/v1")
    app.add_middleware(RequestBodyLimitMiddleware)
    if local_runtime:
        from geofishing_api.config import get_settings
        app.add_middleware(
            CORSMiddleware,
            allow_origins=get_settings().allowed_origins,
            allow_credentials=False,
            allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
            allow_headers=["Authorization", "Content-Type"],
        )

    # `/health` is unauthenticated and is polled by container orchestration, so the
    # database probe behind it is worth exactly one query every few seconds no matter how
    # often it is called. Without this the cheapest request in the API is also a way to
    # make it do metered work, and a probe answered from a result seconds old is still an
    # honest answer to "is this process able to reach its database".
    probe_ttl_seconds = 5.0
    last_probe: list[float] = [0.0]

    @app.get("/health", tags=["Operations"])
    async def health(request: Request) -> dict:
        services = request.scope.get("geofishing.services") or getattr(
            request.app.state, "services", None
        )
        now = time.monotonic()
        if now - last_probe[0] >= probe_ttl_seconds:
            await services.db.fetch_one("SELECT 1 AS ok")
            last_probe[0] = now
        return {"status": "ok", "database": "reachable"}

    @app.exception_handler(Exception)
    async def unhandled(_: Request, exc: Exception):
        # Avoid reflecting implementation details or credentials to clients.
        logger.exception("Unhandled API error", exc_info=exc)
        return JSONResponse(status_code=500, content={"detail": "Internal server error"})

    return app


app = create_app()
