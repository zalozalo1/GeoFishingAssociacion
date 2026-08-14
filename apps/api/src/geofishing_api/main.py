import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from geofishing_api.dependencies import configure_local_services
from geofishing_api.routers import admin, auth, photos, sync

logger = logging.getLogger(__name__)


@asynccontextmanager
async def local_lifespan(app: FastAPI):
    await configure_local_services(app)
    yield


def create_app(*, local_runtime: bool = True) -> FastAPI:
    app = FastAPI(
        title="GeoFishingAssociacion API",
        summary="Offline-first fishing journal API",
        description=(
            "The sync contract uses client-generated UUIDs, monotonically increasing per-entity "
            "versions, idempotent operation UUIDs, tombstones, and a server change cursor. "
            "Clients must retain unacknowledged operations and retry them without modification."
        ),
        version="0.1.0",
        lifespan=local_lifespan if local_runtime else None,
    )
    app.include_router(auth.router, prefix="/api/v1")
    app.include_router(admin.router, prefix="/api/v1")
    app.include_router(sync.router, prefix="/api/v1")
    app.include_router(photos.router, prefix="/api/v1")
    if local_runtime:
        from geofishing_api.config import get_settings
        app.add_middleware(
            CORSMiddleware,
            allow_origins=get_settings().allowed_origins,
            allow_credentials=False,
            allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
            allow_headers=["Authorization", "Content-Type"],
        )

    @app.get("/health", tags=["Operations"])
    async def health(request: Request) -> dict:
        services = request.scope.get("geofishing.services") or getattr(
            request.app.state, "services", None
        )
        await services.db.fetch_one("SELECT 1 AS ok")
        return {"status": "ok", "database": "reachable"}

    @app.exception_handler(Exception)
    async def unhandled(_: Request, exc: Exception):
        # Avoid reflecting implementation details or credentials to clients.
        logger.exception("Unhandled API error", exc_info=exc)
        return JSONResponse(status_code=500, content={"detail": "Internal server error"})

    return app


app = create_app()
