import json
from collections.abc import Awaitable, Callable, Sequence
from typing import Any

ORDINARY_BODY_BYTES = 64 * 1024
MULTIPART_OVERHEAD_BYTES = 32 * 1024
DEFAULT_MAX_PHOTO_BYTES = 10 * 1024 * 1024
DEFAULT_MAX_VIDEO_BYTES = 25 * 1024 * 1024
DEFAULT_MAX_PROFILE_IMAGE_BYTES = 2 * 1024 * 1024
DEFAULT_MAX_CHAT_IMAGE_BYTES = 10 * 1024 * 1024
DEFAULT_MAX_CHAT_VIDEO_BYTES = 25 * 1024 * 1024
DEFAULT_MAX_CHAT_VOICE_BYTES = 10 * 1024 * 1024
DEFAULT_MAX_CHAT_FILE_BYTES = 10 * 1024 * 1024
# Multipart metadata is small in ordinary clients, but the pre-parser guard cannot inspect
# it. One bounded MiB accommodates fields/headers and an optional <=256 KiB JPEG preview.
CHAT_ATTACHMENT_MULTIPART_OVERHEAD_BYTES = 1024 * 1024
PROFILE_MEDIA_KINDS = frozenset({"avatar", "cover"})

_BODY_LIMIT_DETAILS = {
    400: "Invalid Content-Length",
    411: "Content-Length required",
    413: "Request body too large",
}
_AUTH_BODY_PATHS = frozenset(
    {
        "/api/v1/auth/register",
        "/api/v1/auth/login",
        "/api/v1/auth/refresh",
        "/api/v1/auth/logout",
        "/api/v1/auth/verify-email",
        "/api/v1/auth/resend-verification",
        "/api/v1/auth/request-password-reset",
        "/api/v1/auth/reset-password",
    }
)


class InvalidContentLength(ValueError):
    """The request's Content-Length cannot be trusted."""


class RequestBodyTooLarge(BaseException):
    """Private control-flow signal that body parsers must not translate into a 400."""


def photo_upload_id(method: str, normalized_path: str) -> str | None:
    segments = normalized_path.split("/")
    if not (
        method == "PUT"
        and len(segments) == 7
        and segments[:4] == ["", "api", "v1", "trips"]
        and segments[4]
        and segments[5] == "photos"
        and segments[6]
    ):
        return None
    return segments[6]


def profile_media_upload_id(method: str, normalized_path: str) -> str | None:
    """Match `PUT /api/v1/me/media/{kind}/{media_id}`, the only profile-image write.

    An unknown kind is deliberately not matched: FastAPI answers it with its usual 422,
    and admitting the larger multipart ceiling for a path no endpoint serves would widen
    the guard for nothing.
    """
    segments = normalized_path.split("/")
    if not (
        method == "PUT"
        and len(segments) == 7
        and segments[:5] == ["", "api", "v1", "me", "media"]
        and segments[5] in PROFILE_MEDIA_KINDS
        and segments[6]
    ):
        return None
    return segments[6]


def photo_content_id(method: str, normalized_path: str) -> str | None:
    segments = normalized_path.split("/")
    if not (
        method == "GET"
        and len(segments) == 6
        and segments[:4] == ["", "api", "v1", "photos"]
        and segments[4]
        and segments[5] == "content"
    ):
        return None
    return segments[4]


def chat_attachment_upload_id(method: str, normalized_path: str) -> str | None:
    """Match one staged attachment upload and return its client-generated UUID text."""
    segments = normalized_path.split("/")
    if not (
        method == "PUT"
        and len(segments) == 9
        and segments[:4] == ["", "api", "v1", "chats"]
        and segments[4]
        and segments[5] == "messages"
        and segments[6]
        and segments[7] == "attachments"
        and segments[8]
    ):
        return None
    return segments[8]


def chat_attachment_content_id(method: str, normalized_path: str) -> str | None:
    """Match an authenticated attachment body read, including metadata-only HEAD."""
    segments = normalized_path.split("/")
    if not (
        method in {"GET", "HEAD"}
        and len(segments) == 8
        and segments[:4] == ["", "api", "v1", "chats"]
        and segments[4]
        and segments[5] == "attachments"
        and segments[6]
        and segments[7] == "content"
    ):
        return None
    return segments[6]


def trip_subresource(normalized_path: str, name: str) -> bool:
    """Match the exact `/api/v1/trips/{trip_id}/{name}` shape."""
    segments = normalized_path.split("/")
    return bool(
        len(segments) == 6
        and segments[:4] == ["", "api", "v1", "trips"]
        and segments[4]
        and segments[5] == name
    )


def chat_body_route(method: str, normalized_path: str) -> bool:
    """Match only chat endpoints whose JSON schema requires a body."""
    segments = normalized_path.split("/")
    if method == "POST":
        if normalized_path in ("/api/v1/chats/direct", "/api/v1/chats/group"):
            return True
        if (
            len(segments) == 8
            and segments[:4] == ["", "api", "v1", "chats"]
            and segments[4]
            and segments[5] == "messages"
            and segments[6]
            and segments[7] == "reports"
        ):
            return True
        return bool(
            len(segments) == 6
            and segments[:4] == ["", "api", "v1", "chats"]
            and segments[4]
            and segments[5] in ("messages", "members")
        )
    if method == "PATCH":
        return bool(
            (len(segments) == 5 and segments[:4] == ["", "api", "v1", "chats"] and segments[4])
            or (
                len(segments) == 6
                and segments[:4] == ["", "api", "v1", "chats"]
                and segments[4]
                and segments[5] == "preferences"
            )
            or (
                len(segments) == 7
                and segments[:4] == ["", "api", "v1", "chats"]
                and segments[4]
                and segments[5] == "messages"
                and segments[6]
            )
            or (
                len(segments) == 8
                and segments[:4] == ["", "api", "v1", "chats"]
                and segments[4]
                and segments[5] == "members"
                and segments[6]
                and segments[7] == "role"
            )
        )
    if method == "PUT":
        return bool(
            (
                len(segments) == 6
                and segments[:4] == ["", "api", "v1", "chats"]
                and segments[4]
                and segments[5] == "read"
            )
            or (
                len(segments) == 8
                and segments[:4] == ["", "api", "v1", "chats"]
                and segments[4]
                and segments[5] == "messages"
                and segments[6]
                and segments[7] == "reaction"
            )
            or (
                len(segments) == 5
                and segments[:4] == ["", "api", "v1", "chat-push-devices"]
                and segments[4]
            )
        )
    return False


def body_bearing_api_request(method: str, normalized_path: str) -> bool:
    """Identify current API routes whose endpoint contract requires a request body.

    A route missing from here is not merely unlisted: the Worker and Durable Object
    entrypoints reject any declared body on a path they believe takes none, so a new
    JSON endpoint that is not added here returns 413 in production while working
    normally under a local ASGI server. Reaction *removal* and comment deletion are
    correctly absent -- they carry no body.
    """
    if method == "POST":
        return (
            normalized_path in _AUTH_BODY_PATHS
            or normalized_path == "/api/v1/trips"
            or trip_subresource(normalized_path, "comments")
            or chat_body_route(method, normalized_path)
        )
    # Editing a name or a bio is the only PATCH the API serves. Deleting a profile image
    # is correctly absent: like a reaction removal, it carries no body.
    if method == "PATCH":
        return normalized_path == "/api/v1/me" or chat_body_route(method, normalized_path)
    if method == "DELETE":
        # Account erasure is re-authenticated with a password body. Profile-media deletion
        # remains bodyless and is intentionally not included.
        return normalized_path == "/api/v1/me"
    if method != "PUT":
        return False
    if chat_attachment_upload_id(method, normalized_path) is not None:
        return True
    if photo_upload_id(method, normalized_path) is not None:
        return True
    if profile_media_upload_id(method, normalized_path) is not None:
        return True
    if trip_subresource(normalized_path, "reaction"):
        return True
    if chat_body_route(method, normalized_path):
        return True
    segments = normalized_path.split("/")
    return bool(len(segments) == 5 and segments[:4] == ["", "api", "v1", "trips"] and segments[4])


def body_limit_for_request(
    method: str,
    normalized_path: str,
    max_photo_bytes: int,
    *,
    max_profile_image_bytes: int = DEFAULT_MAX_PROFILE_IMAGE_BYTES,
    max_chat_attachment_bytes: int = DEFAULT_MAX_CHAT_VIDEO_BYTES,
    ordinary_body_bytes: int = ORDINARY_BODY_BYTES,
    multipart_overhead_bytes: int = MULTIPART_OVERHEAD_BYTES,
    chat_attachment_multipart_overhead_bytes: int = CHAT_ATTACHMENT_MULTIPART_OVERHEAD_BYTES,
) -> int:
    if chat_attachment_upload_id(method, normalized_path) is not None:
        return max_chat_attachment_bytes + chat_attachment_multipart_overhead_bytes
    if photo_upload_id(method, normalized_path) is not None:
        return max_photo_bytes + multipart_overhead_bytes
    # A profile image keeps its own, much tighter ceiling: it is fetched on every screen
    # that names its owner, so it must not be admitted at trip-media size.
    if profile_media_upload_id(method, normalized_path) is not None:
        return max_profile_image_bytes + multipart_overhead_bytes
    return ordinary_body_bytes


def parse_content_length_values(values: Sequence[str | bytes]) -> int | None:
    """Parse one Content-Length value; duplicates and combined values are invalid."""
    if not values:
        return None
    if len(values) != 1:
        raise InvalidContentLength
    raw_value = values[0]
    if isinstance(raw_value, bytes):
        try:
            raw = raw_value.decode("ascii")
        except UnicodeDecodeError as exc:
            raise InvalidContentLength from exc
    else:
        raw = raw_value
    raw = raw.strip()
    # A short decimal bound avoids expensive arbitrary-precision parsing of hostile input.
    if not raw or len(raw) > 20 or not raw.isascii() or not raw.isdecimal():
        raise InvalidContentLength
    try:
        return int(raw)
    except ValueError as exc:  # pragma: no cover - guarded above, retained for fail-closed safety
        raise InvalidContentLength from exc


def asgi_content_length_values(scope: dict[str, Any]) -> list[bytes]:
    return [
        value
        for name, value in scope.get("headers", [])
        if bytes(name).lower() == b"content-length"
    ]


def _settings_from_scope(scope: dict[str, Any]) -> Any:
    services = scope.get("geofishing.services")
    if services is None:
        app = scope.get("app")
        services = getattr(getattr(app, "state", None), "services", None)
    return getattr(services, "settings", None)


def max_profile_image_bytes_from_scope(scope: dict[str, Any], fallback: int) -> int:
    configured = getattr(_settings_from_scope(scope), "max_profile_image_bytes", fallback)
    try:
        value = int(configured)
    except (TypeError, ValueError):
        return fallback
    return value if value > 0 else fallback


def max_photo_bytes_from_scope(scope: dict[str, Any], fallback: int) -> int:
    """Resolve the upload ceiling this deployment allows for one media item.

    The guard runs before the multipart body is parsed, so it cannot yet know whether the
    part is a still or a clip. `max_media_bytes` is the larger of the two ceilings; the
    upload endpoint applies the per-kind limit once the content type is known.
    """
    settings = _settings_from_scope(scope)
    configured = getattr(
        settings, "max_media_bytes", getattr(settings, "max_photo_bytes", fallback)
    )
    try:
        value = int(configured)
    except (TypeError, ValueError):
        return fallback
    return value if value > 0 else fallback


def max_chat_attachment_bytes_from_scope(scope: dict[str, Any], fallback: int) -> int:
    """Resolve the largest configured kind before multipart metadata reveals the kind."""
    settings = _settings_from_scope(scope)
    configured = getattr(settings, "max_chat_attachment_bytes", None)
    if configured is None and settings is not None:
        candidates = [
            getattr(settings, name, None)
            for name in (
                "max_chat_image_bytes",
                "max_chat_video_bytes",
                "max_chat_voice_bytes",
                "max_chat_file_bytes",
            )
        ]
        try:
            configured = max(int(value) for value in candidates if value is not None)
        except (TypeError, ValueError):
            configured = None
    try:
        value = int(configured) if configured is not None else fallback
    except (TypeError, ValueError):
        return fallback
    return value if value > 0 else fallback


def body_limit_error_json(status: int) -> str:
    return json.dumps({"detail": _BODY_LIMIT_DETAILS[status]}, separators=(",", ":"))


async def send_body_limit_error(
    send: Callable[[dict[str, Any]], Awaitable[None]], status: int
) -> None:
    body = body_limit_error_json(status).encode()
    await send(
        {
            "type": "http.response.start",
            "status": status,
            "headers": [
                (b"content-type", b"application/json; charset=utf-8"),
                (b"content-length", str(len(body)).encode()),
                (b"cache-control", b"no-store"),
                (b"x-content-type-options", b"nosniff"),
            ],
        }
    )
    await send({"type": "http.response.body", "body": body})


class RequestBodyLimitMiddleware:
    """Reject oversized HTTP bodies before FastAPI parses JSON or multipart data."""

    def __init__(
        self,
        app,
        *,
        default_max_photo_bytes: int = DEFAULT_MAX_PHOTO_BYTES,
        default_max_profile_image_bytes: int = DEFAULT_MAX_PROFILE_IMAGE_BYTES,
        default_max_chat_attachment_bytes: int = DEFAULT_MAX_CHAT_VIDEO_BYTES,
        ordinary_body_bytes: int = ORDINARY_BODY_BYTES,
        multipart_overhead_bytes: int = MULTIPART_OVERHEAD_BYTES,
        chat_attachment_multipart_overhead_bytes: int = CHAT_ATTACHMENT_MULTIPART_OVERHEAD_BYTES,
    ) -> None:
        self.app = app
        self.default_max_photo_bytes = default_max_photo_bytes
        self.default_max_profile_image_bytes = default_max_profile_image_bytes
        self.default_max_chat_attachment_bytes = default_max_chat_attachment_bytes
        self.ordinary_body_bytes = ordinary_body_bytes
        self.multipart_overhead_bytes = multipart_overhead_bytes
        self.chat_attachment_multipart_overhead_bytes = chat_attachment_multipart_overhead_bytes

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        method = str(scope["method"])
        # ASGI scope["path"] has already undergone the server/adapter's single decode pass.
        normalized_path = str(scope.get("path", ""))
        max_photo_bytes = max_photo_bytes_from_scope(scope, self.default_max_photo_bytes)
        limit = body_limit_for_request(
            method,
            normalized_path,
            max_photo_bytes,
            max_profile_image_bytes=max_profile_image_bytes_from_scope(
                scope, self.default_max_profile_image_bytes
            ),
            max_chat_attachment_bytes=max_chat_attachment_bytes_from_scope(
                scope, self.default_max_chat_attachment_bytes
            ),
            ordinary_body_bytes=self.ordinary_body_bytes,
            multipart_overhead_bytes=self.multipart_overhead_bytes,
            chat_attachment_multipart_overhead_bytes=(
                self.chat_attachment_multipart_overhead_bytes
            ),
        )
        try:
            content_length = parse_content_length_values(asgi_content_length_values(scope))
        except InvalidContentLength:
            await send_body_limit_error(send, 400)
            return
        if content_length is not None and content_length > limit:
            await send_body_limit_error(send, 413)
            return

        received = 0

        async def limited_receive():
            nonlocal received
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b""))
                if received > limit:
                    raise RequestBodyTooLarge
            return message

        response_started = False

        async def tracked_send(message):
            nonlocal response_started
            if message["type"] == "http.response.start":
                response_started = True
            await send(message)

        try:
            await self.app(scope, limited_receive, tracked_send)
        except RequestBodyTooLarge:
            # FastAPI consumes request models/forms before it starts a response. Stop at
            # the first over-limit chunk and never request/drain the remainder.
            if response_started:
                raise
            await send_body_limit_error(send, 413)
