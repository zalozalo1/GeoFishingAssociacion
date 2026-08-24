import hashlib
import json
import logging
from typing import Any
from urllib.parse import unquote, urlsplit
from uuid import UUID

import asgi
from workers import DurableObject, Response, WorkerEntrypoint

from geofishing_api.config import Settings
from geofishing_api.db.d1 import D1Database
from geofishing_api.dependencies import build_services
from geofishing_api.emails import build_email_sender
from geofishing_api.main import create_app
from geofishing_api.request_limits import (
    DEFAULT_MAX_PHOTO_BYTES,
    DEFAULT_MAX_PROFILE_IMAGE_BYTES,
    DEFAULT_MAX_VIDEO_BYTES,
    InvalidContentLength,
    body_bearing_api_request,
    body_limit_error_json,
    body_limit_for_request,
    parse_content_length_values,
    photo_content_id,
    photo_upload_id,
    profile_media_upload_id,
)
from geofishing_api.storage.r2_binding import R2BindingPhotoStorage

logger = logging.getLogger(__name__)


def env_value(env: Any, name: str, default: Any = None) -> Any:
    value = getattr(env, name, default)
    if hasattr(value, "to_py"):
        value = value.to_py()
    return value


def smtp_settings(env: Any) -> dict[str, Any]:
    """Read the optional SMTP bindings; absent values leave email delivery disabled."""
    values: dict[str, Any] = {
        "smtp_host": env_value(env, "APP_SMTP_HOST") or None,
        "smtp_security": env_value(env, "APP_SMTP_SECURITY", "starttls"),
        "smtp_username": env_value(env, "APP_SMTP_USERNAME") or None,
        "smtp_password": env_value(env, "APP_SMTP_PASSWORD") or None,
        "email_from_address": env_value(env, "APP_EMAIL_FROM_ADDRESS") or None,
        "email_from_name": env_value(env, "APP_EMAIL_FROM_NAME", "GeoFishing Associacion"),
    }
    for key, name, default in (
        ("smtp_port", "APP_SMTP_PORT", 587),
        ("email_verification_ttl_minutes", "APP_EMAIL_VERIFICATION_TTL_MINUTES", 15),
        ("email_verification_max_attempts", "APP_EMAIL_VERIFICATION_MAX_ATTEMPTS", 5),
        ("email_verification_resend_seconds", "APP_EMAIL_VERIFICATION_RESEND_SECONDS", 60),
    ):
        values[key] = int(env_value(env, name, default))
    return values


worker_app = create_app(local_runtime=False)

_PASSWORD_AUTH_PATHS = frozenset(
    {
        "/api/v1/auth/login",
        "/api/v1/auth/register",
    }
)
_PASSWORD_AUTH_OBJECT_NAME = "password-auth-v1"
_PHOTO_IO_OBJECT_PREFIX = "photo-io-v1-"
_API_RUNTIME_OBJECT_NAME = "api-runtime-v1"


def normalized_request_path(request: Any) -> str:
    """Mirror the Python ASGI adapter's single percent-decoding pass."""
    return unquote(urlsplit(str(request.url)).path)


def is_password_auth_request(request: Any) -> bool:
    """Match only requests whose Argon2 work must run outside the Free Worker CPU budget."""
    # Cloudflare's Python ASGI adapter applies one urllib.parse.unquote() to
    # URL.pathname when creating scope["path"]. Mirror that normalization here so
    # an encoded spelling such as /auth/%6cogin cannot reach Argon2 in Default.
    normalized_path = normalized_request_path(request)
    return (
        str(request.method) == "POST"
        and normalized_path in _PASSWORD_AUTH_PATHS
    )


def request_header_values(request: Any, header_name: str) -> list[str | bytes]:
    """Read one platform-normalized request-header representation."""
    expected_text = header_name.lower()
    expected_bytes = expected_text.encode()

    # Prefer native JS Headers in workerd. Besides avoiding the SDK's heavier
    # HTTPMessage conversion, this observes the exact coalesced value the platform uses.
    js_headers = getattr(getattr(request, "js_object", None), "headers", None)
    js_get = getattr(js_headers, "get", None)
    if callable(js_get):
        js_has = getattr(js_headers, "has", None)
        if callable(js_has) and not js_has(expected_text):
            return []
        value = js_get(expected_text)
        return [] if value is None else [value]

    headers = getattr(request, "headers", {})

    def is_expected(name: Any) -> bool:
        lowered = name.lower()
        return lowered == expected_text or lowered == expected_bytes

    if isinstance(headers, dict):
        return [
            value
            for name, value in headers.items()
            if is_expected(name)
        ]
    if isinstance(headers, list | tuple):
        return [
            value
            for name, value in headers
            if is_expected(name)
        ]
    get_all = getattr(headers, "get_all", None)
    if callable(get_all):
        return list(get_all(expected_text, []) or [])
    get = getattr(headers, "get", None)
    if callable(get):
        value = get(expected_text)
        return [] if value is None else [value]
    return []


def guarded_json_response(
    body: str, *, status: int, request: Any, env: Any
) -> Response:
    headers = {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Length": str(len(body.encode())),
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
    }
    origins = request_header_values(request, "origin")
    try:
        allowed_origins = json.loads(env_value(env, "APP_ALLOWED_ORIGINS", "[]"))
    except (TypeError, ValueError):
        allowed_origins = []
    origin = origins[0] if len(origins) == 1 else None
    if isinstance(origin, bytes):
        try:
            origin = origin.decode("ascii")
        except UnicodeDecodeError:
            origin = None
    if isinstance(allowed_origins, list) and origin in allowed_origins:
        headers["Access-Control-Allow-Origin"] = origin
        headers["Vary"] = "Origin"
    return Response(body, status=status, headers=headers)


def body_limit_response(status: int, request: Any, env: Any) -> Response:
    return guarded_json_response(
        body_limit_error_json(status), status=status, request=request, env=env
    )


def service_unavailable_response(detail: str, request: Any, env: Any) -> Response:
    body = json.dumps({"detail": detail}, separators=(",", ":"))
    return guarded_json_response(body, status=503, request=request, env=env)


def pre_asgi_body_guard(request: Any, env: Any) -> Response | None:
    """Reject unsafe declared body framing before the Worker ASGI adapter drains it."""
    method = str(request.method)
    normalized_path = normalized_request_path(request)
    try:
        content_length = parse_content_length_values(
            request_header_values(request, "content-length")
        )
    except InvalidContentLength:
        return body_limit_response(400, request, env)
    if not body_bearing_api_request(method, normalized_path):
        # Stream presence cannot be used here. workerd exposes a non-null, empty
        # ReadableStream for an ordinary bodyless POST/DELETE, so `bool(request.body)`
        # is true even when no bytes were sent and no Content-Length was declared.
        # Treating that as a body rejected every admin action and every trip delete
        # with 413. Only a declared positive length proves a body before the ASGI
        # adapter runs; RequestBodyLimitMiddleware still counts streamed bytes against
        # the ordinary 64 KiB limit for these routes.
        if content_length is not None and content_length > 0:
            return body_limit_response(413, request, env)
        return None
    if content_length is None:
        return body_limit_response(411, request, env)
    # The media route carries either a still or a clip and the framing is not parsed yet,
    # so the guard admits the larger ceiling; the endpoint applies the per-kind limit.
    max_media_bytes = max(
        int(env_value(env, "APP_MAX_PHOTO_BYTES", DEFAULT_MAX_PHOTO_BYTES)),
        int(env_value(env, "APP_MAX_VIDEO_BYTES", DEFAULT_MAX_VIDEO_BYTES)),
    )
    if content_length > body_limit_for_request(
        method,
        normalized_path,
        max_media_bytes,
        max_profile_image_bytes=int(
            env_value(
                env, "APP_MAX_PROFILE_IMAGE_BYTES", DEFAULT_MAX_PROFILE_IMAGE_BYTES
            )
        ),
    ):
        return body_limit_response(413, request, env)
    return None


def photo_io_object_name(request: Any) -> str | None:
    """Return the deterministic photo shard for exact upload/content routes.

    Profile pictures and cover images are sharded here too, and on the same id space: the
    client names the media id in the upload path and the download is served by the shared
    `/photos/{id}/content` route, so both directions land on one object per image rather
    than serializing every member's upload behind a single shard.
    """
    normalized_path = normalized_request_path(request)
    method = str(request.method)
    photo_id = (
        photo_upload_id(method, normalized_path)
        or profile_media_upload_id(method, normalized_path)
        or photo_content_id(method, normalized_path)
    )

    if photo_id is None:
        return None
    try:
        # FastAPI canonicalizes valid UUID path parameters. Do the same here so
        # alternate textual spellings of one photo cannot land on different objects.
        shard_source = str(UUID(photo_id))
    except ValueError:
        # Invalid UUIDs still belong in the DO, where FastAPI returns its normal 422.
        shard_source = photo_id
    digest = hashlib.sha256(shard_source.encode()).hexdigest()
    return f"{_PHOTO_IO_OBJECT_PREFIX}{digest}"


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
            refresh_rotation_grace_seconds=int(
                env_value(env, "APP_REFRESH_ROTATION_GRACE_SECONDS", 10)
            ),
            allowed_origins=origins,
            max_photo_bytes=int(
                env_value(env, "APP_MAX_PHOTO_BYTES", DEFAULT_MAX_PHOTO_BYTES)
            ),
            max_video_bytes=int(
                env_value(env, "APP_MAX_VIDEO_BYTES", DEFAULT_MAX_VIDEO_BYTES)
            ),
            **smtp_settings(env),
        )
        scope["geofishing.services"] = build_services(
            settings,
            D1Database(env.DB),
            R2BindingPhotoStorage(env.PHOTO_BUCKET),
            # Pyodide has no socket layer, so smtplib cannot run here. The Workers
            # transport speaks SMTP over cloudflare:sockets instead.
            build_email_sender(settings, workers_runtime=True),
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


class PasswordAuthDurableObject(DurableObject):
    """Run password-bearing FastAPI endpoints with the Durable Object CPU allowance."""

    async def fetch(self, request):
        # The binding is private, but keep the execution boundary narrow even if routing changes.
        if not is_password_auth_request(request):
            return Response("Not found", status=404)
        body_guard = pre_asgi_body_guard(request, self.env)
        if body_guard is not None:
            return body_guard
        return await asgi.fetch(asgi_app, request, self.env)


class PhotoIoDurableObject(DurableObject):
    """Run bounded photo upload/download work outside the top-level CPU budget."""

    async def fetch(self, request):
        # Keep this private execution boundary exact even if dispatch changes later.
        if photo_io_object_name(request) is None:
            return Response("Not found", status=404)
        body_guard = pre_asgi_body_guard(request, self.env)
        if body_guard is not None:
            return body_guard
        return await asgi.fetch(asgi_app, request, self.env)


class ApiRuntimeDurableObject(DurableObject):
    """Run every remaining FastAPI route outside the top-level Free CPU budget."""

    async def fetch(self, request):
        # Password and photo work have narrower execution boundaries. Refuse those
        # routes here even though this namespace is private so dispatch changes
        # cannot silently collapse the reviewed isolation model.
        if is_password_auth_request(request) or photo_io_object_name(request) is not None:
            return Response("Not found", status=404)
        body_guard = pre_asgi_body_guard(request, self.env)
        if body_guard is not None:
            return body_guard
        return await asgi.fetch(asgi_app, request, self.env)


class Default(WorkerEntrypoint):
    async def fetch(self, request):
        body_guard = pre_asgi_body_guard(request, self.env)
        if body_guard is not None:
            return body_guard
        if is_password_auth_request(request):
            try:
                password_auth = self.env.PASSWORD_AUTH.getByName(
                    _PASSWORD_AUTH_OBJECT_NAME
                )
                return await password_auth.fetch(request)
            except Exception:
                # Never fall back to Argon2 in the 10 ms top-level Worker invocation.
                logger.exception("Password authentication Durable Object request failed")
                return service_unavailable_response(
                    "Authentication service unavailable", request, self.env
                )
        photo_io_name = photo_io_object_name(request)
        if photo_io_name is not None:
            try:
                photo_io = self.env.PHOTO_IO.getByName(photo_io_name)
                return await photo_io.fetch(request)
            except Exception:
                # Large payload parsing/content materialization must never fall back
                # to the top-level 10 ms Worker invocation.
                logger.exception("Photo I/O Durable Object request failed")
                return service_unavailable_response(
                    "Photo service unavailable", request, self.env
                )
        try:
            api_runtime = self.env.API_RUNTIME.getByName(_API_RUNTIME_OBJECT_NAME)
            return await api_runtime.fetch(request)
        except Exception:
            # Python/FastAPI/Pydantic execution has not been proven inside the
            # top-level Free-plan 10 ms CPU allowance. Never fall back there.
            logger.exception("API runtime Durable Object request failed")
            return service_unavailable_response(
                "API service unavailable", request, self.env
            )
