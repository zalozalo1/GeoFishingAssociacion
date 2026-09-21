import hashlib
import json
import logging
import time
from typing import Any
from urllib.parse import unquote, urlsplit
from uuid import UUID

from workers import DurableObject, Response, WorkerEntrypoint, asgi

from geofishing_api.chat_push import check_push_receipts, drain_push_outbox
from geofishing_api.chat_repository import COMMUNITY_CHAT_ID
from geofishing_api.config import Settings
from geofishing_api.db.d1 import D1Database
from geofishing_api.dependencies import build_services
from geofishing_api.emails import build_email_sender
from geofishing_api.main import create_app
from geofishing_api.maintenance import purge_chat_retention
from geofishing_api.request_limits import (
    DEFAULT_MAX_CHAT_FILE_BYTES,
    DEFAULT_MAX_CHAT_IMAGE_BYTES,
    DEFAULT_MAX_CHAT_VIDEO_BYTES,
    DEFAULT_MAX_CHAT_VOICE_BYTES,
    DEFAULT_MAX_PHOTO_BYTES,
    DEFAULT_MAX_PROFILE_IMAGE_BYTES,
    DEFAULT_MAX_VIDEO_BYTES,
    InvalidContentLength,
    body_bearing_api_request,
    body_limit_error_json,
    body_limit_for_request,
    chat_attachment_content_id,
    chat_attachment_upload_id,
    parse_content_length_values,
    photo_content_id,
    photo_upload_id,
    profile_media_upload_id,
)
from geofishing_api.storage.r2_binding import R2BindingPhotoStorage
from geofishing_api.time import isoformat, utc_now

logger = logging.getLogger(__name__)


def env_value(env: Any, name: str, default: Any = None) -> Any:
    value = getattr(env, name, default)
    if hasattr(value, "to_py"):
        value = value.to_py()
    return value


def structured_clone_value(value: dict[str, Any]):
    """Convert Python dictionaries before passing them to structured-clone APIs."""
    from js import Object
    from pyodide.ffi import to_js

    return to_js(value, dict_converter=Object.fromEntries)


def valid_websocket_close_code(code: int) -> bool:
    """Return whether a received close code may be sent in a close frame."""
    return (
        code
        in {
            1000,
            1001,
            1002,
            1003,
            1007,
            1008,
            1009,
            1010,
            1011,
            1012,
            1013,
            1014,
        }
        or 3000 <= code <= 4999
    )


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
        ("password_reset_ttl_minutes", "APP_PASSWORD_RESET_TTL_MINUTES", 15),
        ("password_reset_max_attempts", "APP_PASSWORD_RESET_MAX_ATTEMPTS", 5),
        ("password_reset_resend_seconds", "APP_PASSWORD_RESET_RESEND_SECONDS", 60),
    ):
        values[key] = int(env_value(env, name, default))
    return values


worker_app = create_app(local_runtime=False)

_PASSWORD_AUTH_PATHS = frozenset(
    {
        "/api/v1/auth/login",
        "/api/v1/auth/register",
        "/api/v1/auth/request-password-reset",
        "/api/v1/auth/reset-password",
    }
)
_PASSWORD_AUTH_OBJECT_NAME = "password-auth-v1"
_PHOTO_IO_OBJECT_PREFIX = "photo-io-v1-"
_API_RUNTIME_OBJECT_NAME = "api-runtime-v1"
_PUSH_DELIVERY_OBJECT_NAME = "push-delivery-v1"
_CHAT_ROOM_OBJECT_PREFIX = "chat-room-v1-"
_CHAT_SOCKET_PROTOCOL = "geofishing-chat-v1"
_CHAT_CONNECTION_SECONDS = 15 * 60
_PUSH_ALARM_RETRY_SECONDS = 60


def normalized_request_path(request: Any) -> str:
    """Mirror the Python ASGI adapter's single percent-decoding pass."""
    return unquote(urlsplit(str(request.url)).path)


def is_password_auth_request(request: Any) -> bool:
    """Match only requests whose Argon2 work must run outside the Free Worker CPU budget."""
    # Cloudflare's Python ASGI adapter applies one urllib.parse.unquote() to
    # URL.pathname when creating scope["path"]. Mirror that normalization here so
    # an encoded spelling such as /auth/%6cogin cannot reach Argon2 in Default.
    normalized_path = normalized_request_path(request)
    return (str(request.method) == "POST" and normalized_path in _PASSWORD_AUTH_PATHS) or (
        str(request.method) == "DELETE" and normalized_path == "/api/v1/me"
    )


def creates_social_notification(request: Any) -> bool:
    """Match only journal writes that can append to the shared notification outbox."""
    method = str(request.method)
    segments = normalized_request_path(request).split("/")
    return bool(
        len(segments) == 6
        and segments[:4] == ["", "api", "v1", "trips"]
        and segments[4]
        and (
            (method == "POST" and segments[5] == "comments")
            or (method == "PUT" and segments[5] == "reaction")
        )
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
        return [value for name, value in headers.items() if is_expected(name)]
    if isinstance(headers, list | tuple):
        return [value for name, value in headers if is_expected(name)]
    get_all = getattr(headers, "get_all", None)
    if callable(get_all):
        return list(get_all(expected_text, []) or [])
    get = getattr(headers, "get", None)
    if callable(get):
        value = get(expected_text)
        return [] if value is None else [value]
    return []


def header_text(value: Any) -> str | None:
    """Normalize a Worker header value without accepting undecodable byte spellings."""
    if hasattr(value, "to_py"):
        value = value.to_py()
    if isinstance(value, bytes):
        try:
            return value.decode("ascii")
        except UnicodeDecodeError:
            return None
    return value if isinstance(value, str) else None


def allowed_origins(env: Any) -> set[str]:
    try:
        value = json.loads(env_value(env, "APP_ALLOWED_ORIGINS", "[]"))
    except (TypeError, ValueError):
        return set()
    if not isinstance(value, list):
        return set()
    return {origin for origin in value if isinstance(origin, str)}


def canonical_http_origin(value: str, *, request_url: bool = False) -> str | None:
    """Return a comparison-safe HTTP origin, rejecting non-origin spellings."""
    try:
        parsed = urlsplit(value)
        port = parsed.port
    except (TypeError, ValueError):
        return None
    scheme = parsed.scheme.lower()
    if scheme == "ws" and request_url:
        scheme = "http"
    elif scheme == "wss" and request_url:
        scheme = "https"
    if (
        scheme not in {"http", "https"}
        or parsed.hostname is None
        or parsed.username is not None
        or parsed.password is not None
        or parsed.query
        or parsed.fragment
        or (not request_url and parsed.path not in {"", "/"})
    ):
        return None
    host = parsed.hostname.lower()
    if ":" in host:
        host = f"[{host}]"
    default_port = (scheme == "http" and port == 80) or (scheme == "https" and port == 443)
    return f"{scheme}://{host}{'' if port is None or default_port else f':{port}'}"


def websocket_origin_allowed(request: Any, env: Any, origin: str) -> bool:
    """Allow configured browser origins and the native client's API-origin header."""
    candidate = canonical_http_origin(origin)
    if candidate is None:
        return False
    request_origin = canonical_http_origin(str(request.url), request_url=True)
    configured = {
        normalized
        for value in allowed_origins(env)
        if (normalized := canonical_http_origin(value)) is not None
    }
    return candidate == request_origin or candidate in configured


def guarded_json_response(body: str, *, status: int, request: Any, env: Any) -> Response:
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
    max_chat_attachment_bytes = max(
        int(env_value(env, "APP_MAX_CHAT_IMAGE_BYTES", DEFAULT_MAX_CHAT_IMAGE_BYTES)),
        int(env_value(env, "APP_MAX_CHAT_VIDEO_BYTES", DEFAULT_MAX_CHAT_VIDEO_BYTES)),
        int(env_value(env, "APP_MAX_CHAT_VOICE_BYTES", DEFAULT_MAX_CHAT_VOICE_BYTES)),
        int(env_value(env, "APP_MAX_CHAT_FILE_BYTES", DEFAULT_MAX_CHAT_FILE_BYTES)),
    )
    if content_length > body_limit_for_request(
        method,
        normalized_path,
        max_media_bytes,
        max_profile_image_bytes=int(
            env_value(env, "APP_MAX_PROFILE_IMAGE_BYTES", DEFAULT_MAX_PROFILE_IMAGE_BYTES)
        ),
        max_chat_attachment_bytes=max_chat_attachment_bytes,
    ):
        return body_limit_response(413, request, env)
    return None


def photo_io_object_name(request: Any) -> str | None:
    """Return the deterministic media shard for exact upload/content routes.

    Profile pictures and cover images are sharded here too, and on the same id space: the
    client names the media id in the upload path and the download is served by the shared
    `/photos/{id}/content` route, so both directions land on one object per image rather
    than serializing every member's upload behind a single shard.
    """
    normalized_path = normalized_request_path(request)
    method = str(request.method)
    photo_id = (
        chat_attachment_upload_id(method, normalized_path)
        or chat_attachment_content_id(method, normalized_path)
        or photo_upload_id(method, normalized_path)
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


def chat_room_id(request: Any) -> str | None:
    segments = normalized_request_path(request).split("/")
    candidate = None
    if len(segments) >= 5 and segments[:4] == ["", "api", "v1", "chats"]:
        candidate = segments[4]
    elif len(segments) == 5 and segments[:4] == ["", "api", "v1", "chat-socket"]:
        candidate = segments[4]
    if not candidate:
        return None
    try:
        return str(UUID(candidate))
    except ValueError:
        return None


def chat_room_object_name(request: Any) -> str | None:
    room_id = chat_room_id(request)
    return chat_room_object_name_for_id(room_id) if room_id is not None else None


def chat_room_object_name_for_id(room_id: str) -> str | None:
    try:
        canonical = str(UUID(room_id))
    except (TypeError, ValueError):
        return None
    return _CHAT_ROOM_OBJECT_PREFIX + hashlib.sha256(canonical.encode()).hexdigest()


def admin_chat_report_redaction_id(request: Any) -> str | None:
    segments = normalized_request_path(request).split("/")
    if not (
        str(request.method) == "POST"
        and len(segments) == 7
        and segments[:5] == ["", "api", "v1", "admin", "chat-reports"]
        and segments[6] == "redact"
    ):
        return None
    try:
        return str(UUID(segments[5]))
    except ValueError:
        return None


def is_chat_socket_request(request: Any) -> bool:
    segments = normalized_request_path(request).split("/")
    return bool(
        str(request.method) == "GET"
        and len(segments) == 5
        and segments[:4] == ["", "api", "v1", "chat-socket"]
        and chat_room_id(request)
    )


def worker_services(env: Any):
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
        max_photo_bytes=int(env_value(env, "APP_MAX_PHOTO_BYTES", DEFAULT_MAX_PHOTO_BYTES)),
        max_video_bytes=int(env_value(env, "APP_MAX_VIDEO_BYTES", DEFAULT_MAX_VIDEO_BYTES)),
        max_chat_image_bytes=int(
            env_value(env, "APP_MAX_CHAT_IMAGE_BYTES", DEFAULT_MAX_CHAT_IMAGE_BYTES)
        ),
        max_chat_video_bytes=int(
            env_value(env, "APP_MAX_CHAT_VIDEO_BYTES", DEFAULT_MAX_CHAT_VIDEO_BYTES)
        ),
        max_chat_voice_bytes=int(
            env_value(env, "APP_MAX_CHAT_VOICE_BYTES", DEFAULT_MAX_CHAT_VOICE_BYTES)
        ),
        max_chat_file_bytes=int(
            env_value(env, "APP_MAX_CHAT_FILE_BYTES", DEFAULT_MAX_CHAT_FILE_BYTES)
        ),
        max_chat_attachment_total_bytes=int(
            env_value(env, "APP_MAX_CHAT_ATTACHMENT_TOTAL_BYTES", 40 * 1024 * 1024)
        ),
        max_profile_image_bytes=int(
            env_value(env, "APP_MAX_PROFILE_IMAGE_BYTES", DEFAULT_MAX_PROFILE_IMAGE_BYTES)
        ),
        expo_access_token=env_value(env, "APP_EXPO_ACCESS_TOKEN") or None,
        expo_push_url=env_value(env, "APP_EXPO_PUSH_URL", "https://exp.host/--/api/v2/push/send"),
        expo_receipts_url=env_value(
            env,
            "APP_EXPO_RECEIPTS_URL",
            "https://exp.host/--/api/v2/push/getReceipts",
        ),
        **smtp_settings(env),
    )
    return build_services(
        settings,
        D1Database(env.DB),
        R2BindingPhotoStorage(env.PHOTO_BUCKET),
        build_email_sender(settings, workers_runtime=True),
        chat_realtime_available=True,
    )


class ServiceInjectionMiddleware:
    """Build request-scoped services from Worker bindings; never mutates process globals."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        env = scope["env"]
        scope["geofishing.services"] = worker_services(env)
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

            return await Response(
                status_code=204,
                headers={
                    "Access-Control-Allow-Origin": origin,
                    "Access-Control-Allow-Methods": "GET,HEAD,POST,PUT,PATCH,DELETE,OPTIONS",
                    "Access-Control-Allow-Headers": "Authorization,Content-Type,Range",
                    "Access-Control-Max-Age": "600",
                    "Vary": "Origin",
                },
            )(scope, receive, send)

        async def cors_send(message):
            if allowed and message["type"] == "http.response.start":
                message.setdefault("headers", []).extend(
                    [
                        (b"access-control-allow-origin", origin.encode()),
                        (
                            b"access-control-expose-headers",
                            b"Accept-Ranges,Content-Disposition,Content-Length,Content-Range,ETag",
                        ),
                        (b"vary", b"Origin"),
                    ]
                )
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
    """Run bounded private-media upload/download work outside the top-level CPU budget."""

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

    async def warm(self) -> None:
        """Private Cron RPC that keeps the general API isolate ready for members."""

    async def _notify_redacted_chat(self, report_id: str) -> None:
        """Signal the owning room after the general API transaction has committed."""
        try:
            report = await D1Database(self.env.DB).fetch_one(
                "SELECT chat_id FROM chat_reports WHERE id=?", (report_id,)
            )
            room_id = report.get("chat_id") if report else None
            room_name = chat_room_object_name_for_id(room_id) if isinstance(room_id, str) else None
            if room_name is None:
                return
            room = self.env.CHAT_ROOM.getByName(room_name)
            await room.notify_event_available()
        except Exception:
            # Moderation already committed. Reconnect/polling will still recover the
            # ordered D1 event, so a best-effort signal must not change the response.
            logger.exception("Redacted chat room notification failed")

    async def _schedule_push_delivery(self) -> None:
        """Wake the existing coordinator after a social outbox write commits."""
        try:
            coordinator = self.env.PUSH_DELIVERY.getByName(_PUSH_DELIVERY_OBJECT_NAME)
            await coordinator.schedule_delivery()
        except Exception:
            # Cron is the durable recovery path; the social write itself already committed.
            logger.exception("Immediate social notification scheduling failed")

    async def fetch(self, request):
        # Password and photo work have narrower execution boundaries. Refuse those
        # routes here even though this namespace is private so dispatch changes
        # cannot silently collapse the reviewed isolation model.
        if (
            is_password_auth_request(request)
            or photo_io_object_name(request) is not None
            or chat_room_object_name(request) is not None
        ):
            return Response("Not found", status=404)
        body_guard = pre_asgi_body_guard(request, self.env)
        if body_guard is not None:
            return body_guard
        response = await asgi.fetch(asgi_app, request, self.env)
        report_id = admin_chat_report_redaction_id(request)
        if report_id is not None and 200 <= int(response.status) < 300:
            await self._notify_redacted_chat(report_id)
        if creates_social_notification(request) and 200 <= int(response.status) < 300:
            await self._schedule_push_delivery()
        return response


class PushDeliveryDurableObject(DurableObject):
    """Serialize global Expo outbox work away from latency-sensitive API writes."""

    async def _set_alarm(self, delay_seconds: float) -> None:
        await self.ctx.storage.setAlarm(int((time.time() + delay_seconds) * 1000))

    async def schedule_delivery(self) -> None:
        """Private RPC used by room writes and Cron recovery to wake the outbox."""
        scheduled = await self.ctx.storage.getAlarm()
        # A new message must not sit behind another room's provider retry backoff.
        if scheduled is None or scheduled > int(time.time() * 1000) + 1000:
            await self._set_alarm(0)

    async def scheduled_maintenance(self) -> None:
        """Run one bounded receipt/retention pass and make sure delivery is awake."""
        from workers import fetch as workers_fetch

        await self.schedule_delivery()
        services = worker_services(self.env)
        await check_push_receipts(services, workers_fetch)
        await purge_chat_retention(services)

    async def alarm(self, _alarm_info=None) -> None:
        """Drain one D1-safe provider batch; chain another invocation only for work."""
        from workers import fetch as workers_fetch

        try:
            result = await drain_push_outbox(worker_services(self.env), workers_fetch)
        except Exception:
            # Alarms only receive a finite automatic retry budget. Explicitly leave a
            # future alarm behind so a longer D1/provider incident cannot strand work.
            logger.exception("Alarm-driven push delivery failed")
            await self._set_alarm(_PUSH_ALARM_RETRY_SECONDS)
            return
        retry_after = int(result.get("retry_after_seconds") or 0)
        if retry_after > 0:
            await self._set_alarm(retry_after)
        elif result["push_outbox"] or result["push_devices"]:
            # A full provider batch may have more recipients, and a completed row may
            # be followed by another outbox row. One empty pass ends the chain.
            await self._set_alarm(0)


class ChatRoomDurableObject(DurableObject):
    """One hibernatable signal hub per canonical chat room; D1 remains history."""

    def _websockets(self):
        getter = getattr(self.ctx, "get_websockets", None) or getattr(
            self.ctx, "getWebSockets", None
        )
        return list(getter()) if getter else []

    @staticmethod
    def _attachment(ws):
        value = ws.deserializeAttachment()
        if hasattr(value, "to_py"):
            try:
                value = value.to_py(dict_converter=dict)
            except TypeError:
                value = value.to_py()
        return value if isinstance(value, dict) else {}

    def _broadcast(self, payload: dict[str, Any], *, excluding_user: str | None = None) -> None:
        encoded = json.dumps(payload, separators=(",", ":"))
        for socket in self._websockets():
            attachment = self._attachment(socket)
            if excluding_user and attachment.get("user_id") == excluding_user:
                continue
            try:
                if time.time() >= float(attachment.get("session_expires_at", 0)):
                    socket.close(4001, "Session expired")
                    continue
                socket.send(encoded)
            except Exception:
                logger.exception("Chat WebSocket signal send failed")

    async def notify_event_available(self) -> None:
        """Private RPC used when a mutation was committed outside this room object."""
        self._broadcast({"type": "event.available"})

    def _broadcast_typing_stopped(self, ws) -> None:
        attachment = self._attachment(ws)
        user_id = attachment.get("user_id")
        connection_id = attachment.get("connection_id")
        if not isinstance(user_id, str):
            return
        for other in self._websockets():
            other_attachment = self._attachment(other)
            if (
                other_attachment.get("user_id") == user_id
                and other_attachment.get("connection_id") != connection_id
                and time.time() < float(other_attachment.get("session_expires_at", 0))
            ):
                return
        self._broadcast(
            {
                "type": "typing",
                "user_id": user_id,
                "display_name": attachment.get("display_name"),
                "is_typing": False,
            },
            excluding_user=user_id,
        )

    async def _schedule_push_delivery(self) -> None:
        """Wake the isolated push coordinator after the canonical D1 write commits."""
        try:
            coordinator = self.env.PUSH_DELIVERY.getByName(_PUSH_DELIVERY_OBJECT_NAME)
            await coordinator.schedule_delivery()
        except Exception:
            # The five-minute Cron pass calls the same coordinator, so failing this
            # low-latency signal cannot change an already committed message response.
            logger.exception("Immediate chat push scheduling failed")

    async def _socket(self, request):
        upgrades = request_header_values(request, "upgrade")
        upgrade = header_text(upgrades[0]) if len(upgrades) == 1 else None
        if upgrade is None or upgrade.lower() != "websocket":
            return Response("WebSocket upgrade required", status=426)
        origins = request_header_values(request, "origin")
        if origins:
            origin = header_text(origins[0]) if len(origins) == 1 else None
            if origin is None or not websocket_origin_allowed(request, self.env, origin):
                return Response("Origin not allowed", status=403)
        protocols = request_header_values(request, "sec-websocket-protocol")
        protocol_header = header_text(protocols[0]) if len(protocols) == 1 else None
        offered = [item.strip() for item in protocol_header.split(",")] if protocol_header else []
        ticket_values = [item[7:] for item in offered if item.startswith("ticket.")]
        if (
            _CHAT_SOCKET_PROTOCOL not in offered
            or len(ticket_values) != 1
            or not ticket_values[0]
            or len(ticket_values[0]) > 256
        ):
            return Response("Invalid socket ticket", status=401)
        room_id = chat_room_id(request)
        now = isoformat(utc_now())
        result = await D1Database(self.env.DB).execute(
            "UPDATE chat_socket_tickets SET used_at=? WHERE token_hash=? AND chat_id=? "
            "AND used_at IS NULL AND expires_at>? AND EXISTS(SELECT 1 FROM users u "
            "WHERE u.id=chat_socket_tickets.user_id AND u.status='active') RETURNING user_id",
            (now, hashlib.sha256(ticket_values[0].encode()).hexdigest(), room_id, now),
        )
        if not result.rows:
            return Response("Invalid or expired socket ticket", status=401)
        identity = await D1Database(self.env.DB).fetch_one(
            "SELECT name FROM users WHERE id=? AND status='active'",
            (result.rows[0]["user_id"],),
        )
        if identity is None:
            return Response("Invalid or expired socket ticket", status=401)
        from js import WebSocketPair

        client, server = WebSocketPair.new().object_values()
        self.ctx.acceptWebSocket(server)
        server.serializeAttachment(
            structured_clone_value(
                {
                    "user_id": result.rows[0]["user_id"],
                    "display_name": identity["name"],
                    "connection_id": hashlib.sha256(ticket_values[0].encode()).hexdigest()[:16],
                    "session_expires_at": time.time() + _CHAT_CONNECTION_SECONDS,
                    "last_typing_at": 0.0,
                }
            )
        )
        return Response(
            None,
            status=101,
            headers={"Sec-WebSocket-Protocol": _CHAT_SOCKET_PROTOCOL},
            web_socket=client,
        )

    async def fetch(self, request):
        if chat_room_object_name(request) is None:
            return Response("Not found", status=404)
        if is_chat_socket_request(request):
            return await self._socket(request)
        body_guard = pre_asgi_body_guard(request, self.env)
        if body_guard is not None:
            return body_guard
        response = await asgi.fetch(asgi_app, request, self.env)
        if (
            str(request.method) in {"POST", "PUT", "PATCH", "DELETE"}
            and 200 <= int(response.status) < 300
        ):
            path = normalized_request_path(request)
            room_id = chat_room_id(request)
            has_event = not (
                path.endswith(("/socket-ticket", "/preferences", "/block"))
                or "/reports" in path
                or (room_id == COMMUNITY_CHAT_ID and path.endswith("/read"))
            )
            if has_event:
                self._broadcast({"type": "event.available"})
            if (
                str(request.method) == "POST"
                and room_id is not None
                and path == f"/api/v1/chats/{room_id}/messages"
            ):
                # Confirm the durable wake-up before acknowledging the write. Passing
                # a bare Python coroutine to JS waitUntil destroys its borrowed proxy
                # before it runs, silently leaving delivery to the five-minute Cron.
                # This RPC only persists an alarm; Expo delivery runs in that alarm.
                await self._schedule_push_delivery()
        return response

    async def webSocketMessage(self, ws, message):
        attachment = self._attachment(ws)
        if time.time() >= float(attachment.get("session_expires_at", 0)):
            ws.close(4001, "Session expired")
            return
        if not isinstance(message, str) or len(message) > 256:
            ws.close(1003, "Unsupported frame")
            return
        try:
            value = json.loads(message)
        except json.JSONDecodeError:
            ws.close(1008, "Invalid frame")
            return
        if (
            not isinstance(value, dict)
            or set(value) != {"type", "is_typing"}
            or value.get("type") != "typing"
            or not isinstance(value.get("is_typing"), bool)
        ):
            ws.close(1008, "Invalid frame")
            return
        now = time.time()
        if now - float(attachment.get("last_typing_at", 0)) < 1.0:
            return
        identity = await D1Database(self.env.DB).fetch_one(
            "SELECT name FROM users WHERE id=? AND status='active'",
            (attachment["user_id"],),
        )
        if identity is None:
            ws.close(4003, "Account unavailable")
            return
        attachment["last_typing_at"] = now
        attachment["display_name"] = identity["name"]
        ws.serializeAttachment(structured_clone_value(attachment))
        self._broadcast(
            {
                "type": "typing",
                "user_id": attachment["user_id"],
                "display_name": attachment["display_name"],
                "is_typing": value["is_typing"],
            },
            excluding_user=attachment["user_id"],
        )

    async def webSocketClose(self, ws, code, reason, was_clean):
        self._broadcast_typing_stopped(ws)
        # Newer runtimes auto-reply before invoking this handler. Calling close is
        # harmless there and preserves a complete handshake on Python runtimes that
        # have not yet adopted that behavior. Never echo reserved codes such as 1006.
        if valid_websocket_close_code(code):
            ws.close(code, reason)

    async def webSocketError(self, ws, error):
        _ = error
        logger.error("Chat WebSocket closed after an error")
        self._broadcast_typing_stopped(ws)
        ws.close(1011, "WebSocket error")


class Default(WorkerEntrypoint):
    async def fetch(self, request):
        body_guard = pre_asgi_body_guard(request, self.env)
        if body_guard is not None:
            return body_guard
        if is_password_auth_request(request):
            try:
                password_auth = self.env.PASSWORD_AUTH.getByName(_PASSWORD_AUTH_OBJECT_NAME)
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
                return service_unavailable_response("Photo service unavailable", request, self.env)
        chat_room_name = chat_room_object_name(request)
        if chat_room_name is not None:
            try:
                room = self.env.CHAT_ROOM.getByName(chat_room_name)
                return await room.fetch(request)
            except Exception:
                logger.exception("Chat room Durable Object request failed")
                return service_unavailable_response("Chat service unavailable", request, self.env)
        try:
            api_runtime = self.env.API_RUNTIME.getByName(_API_RUNTIME_OBJECT_NAME)
            return await api_runtime.fetch(request)
        except Exception:
            # Python/FastAPI/Pydantic execution has not been proven inside the
            # top-level Free-plan 10 ms CPU allowance. Never fall back there.
            logger.exception("API runtime Durable Object request failed")
            return service_unavailable_response("API service unavailable", request, self.env)

    async def scheduled(self, _controller, env, _ctx):
        # Current Python Workers production may populate the entrypoint binding
        # while passing None for the documented env argument. Support both forms.
        event_env = env if env is not None else self.env
        try:
            api_runtime = event_env.API_RUNTIME.getByName(_API_RUNTIME_OBJECT_NAME)
            await api_runtime.warm()
        except Exception:
            # Warming is an optimization. Push delivery and retention still need to
            # run when this optional pass fails.
            logger.exception("Scheduled API runtime warm-up failed")
        try:
            coordinator = event_env.PUSH_DELIVERY.getByName(_PUSH_DELIVERY_OBJECT_NAME)
            await coordinator.scheduled_maintenance()
        except Exception:
            logger.exception("Scheduled notification delivery/retention pass failed")
            raise
