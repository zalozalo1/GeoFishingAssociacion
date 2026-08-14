import json
from typing import Any

import asgi
from workers import WorkerEntrypoint

from geofishing_api.config import Settings
from geofishing_api.db.d1 import D1Database
from geofishing_api.dependencies import build_services
from geofishing_api.main import create_app
from geofishing_api.storage.r2_binding import R2BindingPhotoStorage


def env_value(env: Any, name: str, default: Any = None) -> Any:
    value = getattr(env, name, default)
    if hasattr(value, "to_py"):
        value = value.to_py()
    return value


worker_app = create_app(local_runtime=False)


class ServiceInjectionMiddleware:
    """Build request-scoped services from Worker bindings; never mutates process globals."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        env = scope["env"]
        origins = json.loads(env_value(env, "APP_ALLOWED_ORIGINS", "[]"))
        settings = Settings(
            _env_file=None,
            env=env_value(env, "APP_ENV", "production"),
            jwt_secret=env_value(env, "APP_JWT_SECRET", ""),
            jwt_issuer=env_value(env, "APP_JWT_ISSUER", "geofishing-api"),
            jwt_audience=env_value(env, "APP_JWT_AUDIENCE", "geofishing-clients"),
            allowed_origins=origins,
            max_photo_bytes=int(env_value(env, "APP_MAX_PHOTO_BYTES", 10 * 1024 * 1024)),
        )
        scope["geofishing.services"] = build_services(
            settings, D1Database(env.DB), R2BindingPhotoStorage(env.PHOTO_BUCKET)
        )
        await self.app(scope, receive, send)


class DynamicCORSMiddleware:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        headers = dict(scope.get("headers", []))
        origin = headers.get(b"origin", b"").decode()
        services = scope.get("geofishing.services")
        allowed = services and origin in services.settings.allowed_origins
        if scope["method"] == "OPTIONS" and allowed:
            from starlette.responses import Response
            return await Response(status_code=204, headers={
                "Access-Control-Allow-Origin": origin,
                "Access-Control-Allow-Methods": "GET,POST,PUT,DELETE,OPTIONS",
                "Access-Control-Allow-Headers": "Authorization,Content-Type",
                "Access-Control-Max-Age": "600",
                "Vary": "Origin",
            })(scope, receive, send)

        async def cors_send(message):
            if allowed and message["type"] == "http.response.start":
                message.setdefault("headers", []).extend([
                    (b"access-control-allow-origin", origin.encode()),
                    (b"vary", b"Origin"),
                ])
            await send(message)
        await self.app(scope, receive, cors_send)


asgi_app = ServiceInjectionMiddleware(DynamicCORSMiddleware(worker_app))


class Default(WorkerEntrypoint):
    async def fetch(self, request):
        return await asgi.fetch(asgi_app, request, self.env)
