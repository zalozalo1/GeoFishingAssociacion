import asyncio
import logging
import time
from contextlib import asynccontextmanager, suppress

import httpx
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from geofishing_api.chat_push import check_push_receipts, drain_push_outbox
from geofishing_api.dependencies import configure_local_services
from geofishing_api.request_limits import RequestBodyLimitMiddleware
from geofishing_api.routers import (
    admin,
    auth,
    chat,
    journal,
    legal,
    notifications,
    photos,
    profile,
    social,
)

logger = logging.getLogger(__name__)
LOCAL_PUSH_POLL_SECONDS = 5


async def local_push_delivery_loop(services) -> None:
    """Drain Expo work in Docker/local deployments; atomic claims make replicas safe."""
    async with httpx.AsyncClient(timeout=15.0) as client:

        async def fetcher(url: str, **kwargs):
            body = kwargs.pop("body", None)
            return await client.request(url, content=body, **kwargs)

        while True:
            try:
                await check_push_receipts(services, fetcher)
                for _ in range(5):
                    result = await drain_push_outbox(services, fetcher)
                    if not result["push_outbox"] and not result["push_devices"]:
                        break
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("Local notification delivery pass failed")
            await asyncio.sleep(LOCAL_PUSH_POLL_SECONDS)


@asynccontextmanager
async def local_lifespan(app: FastAPI):
    await configure_local_services(app)
    push_task = asyncio.create_task(local_push_delivery_loop(app.state.services))
    try:
        yield
    finally:
        push_task.cancel()
        with suppress(asyncio.CancelledError):
            await push_task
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
    app.include_router(notifications.router, prefix="/api/v1")
    app.include_router(chat.router, prefix="/api/v1")
    app.include_router(legal.router)
    app.add_middleware(RequestBodyLimitMiddleware)
    if local_runtime:
        from geofishing_api.config import get_settings

        app.add_middleware(
            CORSMiddleware,
            allow_origins=get_settings().allowed_origins,
            allow_credentials=False,
            allow_methods=["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
            allow_headers=["Authorization", "Content-Type", "Range"],
            expose_headers=[
                "Accept-Ranges",
                "Content-Disposition",
                "Content-Length",
                "Content-Range",
                "ETag",
            ],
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
