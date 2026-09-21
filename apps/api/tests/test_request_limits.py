from types import SimpleNamespace

import pytest
from starlette.middleware.cors import CORSMiddleware

from geofishing_api.main import create_app
from geofishing_api.request_limits import RequestBodyLimitMiddleware, body_bearing_api_request

CHAT_ID = "10000000-0000-4000-8000-000000000001"
MESSAGE_ID = "20000000-0000-4000-8000-000000000001"
MEMBER_ID = "30000000-0000-4000-8000-000000000001"
ATTACHMENT_ID = "40000000-0000-4000-8000-000000000001"


def http_scope(
    *,
    method: str = "POST",
    path: str = "/api/v1/auth/login",
    headers: list[tuple[bytes, bytes]] | None = None,
    raw_path: bytes | None = None,
) -> dict:
    return {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "scheme": "https",
        "method": method,
        "path": path,
        "raw_path": raw_path or path.encode(),
        "query_string": b"",
        "headers": headers or [],
        "server": ("api.example.com", 443),
        "client": ("127.0.0.1", 12345),
    }


async def run_asgi(app, scope: dict, chunks: list[dict]) -> tuple[list[dict], int]:
    sent: list[dict] = []
    receive_calls = 0

    async def receive():
        nonlocal receive_calls
        receive_calls += 1
        if chunks:
            return chunks.pop(0)
        return {"type": "http.disconnect"}

    async def send(message):
        sent.append(message)

    await app(scope, receive, send)
    return sent, receive_calls


def request_chunk(body: bytes, *, more_body: bool) -> dict:
    return {"type": "http.request", "body": body, "more_body": more_body}


async def consuming_app(scope, receive, send):
    while True:
        message = await receive()
        if message["type"] != "http.request" or not message.get("more_body", False):
            break
    await send({"type": "http.response.start", "status": 204, "headers": []})
    await send({"type": "http.response.body", "body": b""})


def response_status(messages: list[dict]) -> int:
    return next(
        message["status"] for message in messages if message["type"] == "http.response.start"
    )


def response_headers(messages: list[dict]) -> dict[bytes, bytes]:
    start = next(message for message in messages if message["type"] == "http.response.start")
    return dict(start["headers"])


def response_body(messages: list[dict]) -> bytes:
    return b"".join(
        message.get("body", b"") for message in messages if message["type"] == "http.response.body"
    )


@pytest.mark.parametrize(
    "path",
    [
        "/api/v1/auth/request-password-reset",
        "/api/v1/auth/reset-password",
    ],
)
def test_password_reset_json_routes_are_admitted_by_the_pre_asgi_guard(path):
    assert body_bearing_api_request("POST", path)


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("POST", "/api/v1/chats/direct"),
        ("POST", "/api/v1/chats/group"),
        ("POST", f"/api/v1/chats/{CHAT_ID}/messages"),
        ("POST", f"/api/v1/chats/{CHAT_ID}/members"),
        ("POST", f"/api/v1/chats/{CHAT_ID}/messages/{MESSAGE_ID}/reports"),
        ("PATCH", f"/api/v1/chats/{CHAT_ID}"),
        ("PATCH", f"/api/v1/chats/{CHAT_ID}/preferences"),
        ("PATCH", f"/api/v1/chats/{CHAT_ID}/messages/{MESSAGE_ID}"),
        ("PATCH", f"/api/v1/chats/{CHAT_ID}/members/{MEMBER_ID}/role"),
        ("PUT", f"/api/v1/chats/{CHAT_ID}/read"),
        ("PUT", f"/api/v1/chats/{CHAT_ID}/messages/{MESSAGE_ID}/reaction"),
        (
            "PUT",
            f"/api/v1/chats/{CHAT_ID}/messages/{MESSAGE_ID}/attachments/{ATTACHMENT_ID}",
        ),
        ("PUT", "/api/v1/chat-push-devices/physical-device"),
    ],
)
def test_chat_json_routes_are_admitted_by_the_pre_asgi_guard(method, path):
    assert body_bearing_api_request(method, path)


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("POST", f"/api/v1/chats/{CHAT_ID}/messages/{MESSAGE_ID}"),
        ("POST", f"/api/v1/chats/{CHAT_ID}/members/{MEMBER_ID}"),
        ("PUT", "/api/v1/chat-push-devices/"),
        ("PATCH", f"/api/v1/chats/{CHAT_ID}/preferences/extra"),
        (
            "PUT",
            f"/api/v1/chats/{CHAT_ID}/messages/{MESSAGE_ID}/attachments/{ATTACHMENT_ID}/extra",
        ),
    ],
)
def test_chat_body_allowance_does_not_widen_to_neighbouring_paths(method, path):
    assert not body_bearing_api_request(method, path)


async def test_declared_oversize_rejects_before_app_or_receive():
    app_called = False

    async def app(scope, receive, send):
        nonlocal app_called
        app_called = True
        await consuming_app(scope, receive, send)

    limited = RequestBodyLimitMiddleware(app, ordinary_body_bytes=8)
    messages, receive_calls = await run_asgi(
        limited,
        http_scope(headers=[(b"content-length", b"9")]),
        [request_chunk(b"should-not-be-read", more_body=False)],
    )

    assert response_status(messages) == 413
    assert response_body(messages) == b'{"detail":"Request body too large"}'
    assert response_headers(messages)[b"cache-control"] == b"no-store"
    assert response_headers(messages)[b"x-content-type-options"] == b"nosniff"
    assert not app_called
    assert receive_calls == 0


@pytest.mark.parametrize(
    "headers",
    [
        [(b"content-length", b"-1")],
        [(b"content-length", b"not-a-number")],
        [(b"content-length", b"1, 1")],
        [(b"content-length", b"1"), (b"Content-Length", b"1")],
    ],
)
async def test_malformed_or_multiple_content_length_fails_closed(headers):
    app_called = False

    async def app(scope, receive, send):
        nonlocal app_called
        app_called = True

    limited = RequestBodyLimitMiddleware(app, ordinary_body_bytes=8)
    messages, receive_calls = await run_asgi(limited, http_scope(headers=headers), [])

    assert response_status(messages) == 400
    assert response_body(messages) == b'{"detail":"Invalid Content-Length"}'
    assert not app_called
    assert receive_calls == 0


@pytest.mark.parametrize("declared_length", [None, 2])
async def test_absent_or_lying_length_stops_at_first_oversized_chunk(declared_length):
    headers = (
        [] if declared_length is None else [(b"content-length", str(declared_length).encode())]
    )
    limited = RequestBodyLimitMiddleware(consuming_app, ordinary_body_bytes=8)
    messages, receive_calls = await run_asgi(
        limited,
        http_scope(headers=headers),
        [
            request_chunk(b"12345", more_body=True),
            request_chunk(b"6789", more_body=True),
            request_chunk(b"this remainder must not be drained", more_body=False),
        ],
    )

    assert response_status(messages) == 413
    assert receive_calls == 2


@pytest.mark.parametrize("declared_length", [None, 8])
async def test_exact_ordinary_boundary_is_accepted(declared_length):
    headers = (
        [] if declared_length is None else [(b"content-length", str(declared_length).encode())]
    )
    limited = RequestBodyLimitMiddleware(consuming_app, ordinary_body_bytes=8)
    messages, receive_calls = await run_asgi(
        limited,
        http_scope(headers=headers),
        [
            request_chunk(b"1234", more_body=True),
            request_chunk(b"5678", more_body=False),
        ],
    )

    assert response_status(messages) == 204
    assert receive_calls == 2


async def test_once_decoded_photo_put_gets_only_the_bounded_multipart_allowance():
    limited = RequestBodyLimitMiddleware(
        consuming_app,
        default_max_photo_bytes=10,
        ordinary_body_bytes=8,
        multipart_overhead_bytes=4,
    )
    decoded_path = "/api/v1/trips/trip-id/photos/photo-id"
    encoded_path = b"/api/v1/tr%69ps/trip-id/ph%6ftos/photo-id"
    photo_messages, _ = await run_asgi(
        limited,
        http_scope(
            method="PUT",
            path=decoded_path,
            raw_path=encoded_path,
            headers=[(b"content-length", b"14")],
        ),
        [request_chunk(b"12345678901234", more_body=False)],
    )
    ordinary_messages, ordinary_receive_calls = await run_asgi(
        limited,
        http_scope(
            method="POST",
            path="/api/v1/trips",
            headers=[(b"content-length", b"14")],
        ),
        [request_chunk(b"12345678901234", more_body=False)],
    )

    assert response_status(photo_messages) == 204
    assert response_status(ordinary_messages) == 413
    assert ordinary_receive_calls == 0


async def test_no_body_request_is_not_read_or_rejected():
    async def no_body_app(scope, receive, send):
        await send({"type": "http.response.start", "status": 204, "headers": []})
        await send({"type": "http.response.body", "body": b""})

    limited = RequestBodyLimitMiddleware(no_body_app, ordinary_body_bytes=8)
    messages, receive_calls = await run_asgi(
        limited,
        http_scope(method="GET", path="/health"),
        [request_chunk(b"ignored", more_body=False)],
    )

    assert response_status(messages) == 204
    assert receive_calls == 0


async def test_cors_wrap_preserves_origin_header_on_limit_response():
    limited = RequestBodyLimitMiddleware(consuming_app, ordinary_body_bytes=8)
    app = CORSMiddleware(
        limited,
        allow_origins=["https://admin.example.com"],
        allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type"],
    )
    messages, receive_calls = await run_asgi(
        app,
        http_scope(
            headers=[
                (b"content-length", b"9"),
                (b"origin", b"https://admin.example.com"),
            ]
        ),
        [request_chunk(b"should-not-be-read", more_body=False)],
    )

    assert response_status(messages) == 413
    assert (
        response_headers(messages)[b"access-control-allow-origin"] == b"https://admin.example.com"
    )
    assert receive_calls == 0


async def test_scope_services_override_default_photo_limit():
    scope = http_scope(method="PUT", path="/api/v1/trips/trip-id/photos/photo-id")
    scope["geofishing.services"] = SimpleNamespace(settings=SimpleNamespace(max_photo_bytes=1_234))
    middleware = RequestBodyLimitMiddleware(
        consuming_app,
        default_max_photo_bytes=10,
        multipart_overhead_bytes=4,
    )
    scope["headers"] = [(b"content-length", b"100")]
    messages, _ = await run_asgi(
        middleware,
        scope,
        [request_chunk(b"x" * 100, more_body=False)],
    )

    assert response_status(messages) == 204


async def test_profile_image_upload_gets_its_own_allowance_not_the_photo_one():
    """A profile image is multipart like a trip photo but must not inherit its ceiling."""
    limited = RequestBodyLimitMiddleware(
        consuming_app,
        default_max_photo_bytes=100,
        default_max_profile_image_bytes=10,
        ordinary_body_bytes=8,
        multipart_overhead_bytes=4,
    )
    path = "/api/v1/me/media/avatar/media-id"

    within, _ = await run_asgi(
        limited,
        http_scope(method="PUT", path=path, headers=[(b"content-length", b"14")]),
        [request_chunk(b"x" * 14, more_body=False)],
    )
    over, over_receive_calls = await run_asgi(
        limited,
        http_scope(method="PUT", path=path, headers=[(b"content-length", b"15")]),
        [request_chunk(b"x" * 15, more_body=False)],
    )

    assert response_status(within) == 204
    assert response_status(over) == 413
    assert over_receive_calls == 0


async def test_chat_attachment_gets_one_file_plus_a_bounded_multipart_envelope():
    limited = RequestBodyLimitMiddleware(
        consuming_app,
        default_max_chat_attachment_bytes=10,
        ordinary_body_bytes=8,
        multipart_overhead_bytes=2,
        chat_attachment_multipart_overhead_bytes=4,
    )
    path = f"/api/v1/chats/{CHAT_ID}/messages/{MESSAGE_ID}/attachments/{ATTACHMENT_ID}"

    within, _ = await run_asgi(
        limited,
        http_scope(method="PUT", path=path, headers=[(b"content-length", b"14")]),
        [request_chunk(b"x" * 14, more_body=False)],
    )
    over, receive_calls = await run_asgi(
        limited,
        http_scope(method="PUT", path=path, headers=[(b"content-length", b"15")]),
        [request_chunk(b"x" * 15, more_body=False)],
    )

    assert response_status(within) == 204
    assert response_status(over) == 413
    assert receive_calls == 0


async def test_scope_services_override_default_chat_attachment_limit():
    path = f"/api/v1/chats/{CHAT_ID}/messages/{MESSAGE_ID}/attachments/{ATTACHMENT_ID}"
    scope = http_scope(method="PUT", path=path, headers=[(b"content-length", b"104")])
    scope["geofishing.services"] = SimpleNamespace(
        settings=SimpleNamespace(
            max_chat_image_bytes=10,
            max_chat_video_bytes=100,
            max_chat_voice_bytes=20,
            max_chat_file_bytes=30,
        )
    )
    limited = RequestBodyLimitMiddleware(
        consuming_app,
        default_max_chat_attachment_bytes=10,
        chat_attachment_multipart_overhead_bytes=4,
    )
    messages, _ = await run_asgi(
        limited,
        scope,
        [request_chunk(b"x" * 104, more_body=False)],
    )
    assert response_status(messages) == 204


async def test_profile_edit_is_admitted_at_the_ordinary_body_size():
    """PATCH /me is the API's only PATCH; leaving it out would 413 every bio edit."""
    limited = RequestBodyLimitMiddleware(consuming_app, ordinary_body_bytes=8)
    messages, _ = await run_asgi(
        limited,
        http_scope(method="PATCH", path="/api/v1/me", headers=[(b"content-length", b"8")]),
        [request_chunk(b"x" * 8, more_body=False)],
    )
    assert response_status(messages) == 204

    oversized, receive_calls = await run_asgi(
        limited,
        http_scope(method="PATCH", path="/api/v1/me", headers=[(b"content-length", b"9")]),
        [request_chunk(b"x" * 9, more_body=False)],
    )
    assert response_status(oversized) == 413
    assert receive_calls == 0


async def test_scope_services_override_the_default_profile_image_limit():
    scope = http_scope(method="PUT", path="/api/v1/me/media/cover/media-id")
    scope["geofishing.services"] = SimpleNamespace(
        settings=SimpleNamespace(max_photo_bytes=10, max_profile_image_bytes=1_234)
    )
    scope["headers"] = [(b"content-length", b"100")]
    middleware = RequestBodyLimitMiddleware(
        consuming_app,
        default_max_photo_bytes=10,
        default_max_profile_image_bytes=10,
        multipart_overhead_bytes=4,
    )
    messages, _ = await run_asgi(middleware, scope, [request_chunk(b"x" * 100, more_body=False)])

    assert response_status(messages) == 204


async def test_fastapi_json_parser_preserves_streamed_413(context):
    _, services = context
    app = create_app(local_runtime=False)
    app.state.services = services
    messages, receive_calls = await run_asgi(
        app,
        http_scope(
            path="/api/v1/auth/login",
            headers=[
                (b"content-type", b"application/json"),
                (b"content-length", b"2"),
            ],
        ),
        [
            request_chunk(b'{"email":"' + b"a" * 40_000, more_body=True),
            request_chunk(b"b" * 30_000, more_body=False),
            request_chunk(b"must-not-be-read", more_body=False),
        ],
    )

    assert response_status(messages) == 413
    assert response_body(messages) == b'{"detail":"Request body too large"}'
    assert response_headers(messages)[b"cache-control"] == b"no-store"
    assert response_headers(messages)[b"x-content-type-options"] == b"nosniff"
    assert receive_calls == 2


async def test_fastapi_multipart_parser_preserves_streamed_413(context):
    _, services = context
    # The guard admits the larger of the two media ceilings, so both must be lowered
    # for this request to trip it.
    services.settings.max_photo_bytes = 1_024
    services.settings.max_video_bytes = 1_024
    admin = await services.users.by_email("admin@example.com")
    access_token, _ = services.security.create_access_token(admin["id"], admin["role"])
    app = create_app(local_runtime=False)
    app.state.services = services
    boundary = b"body-limit-boundary"
    multipart = (
        b"--"
        + boundary
        + b'\r\nContent-Disposition: form-data; name="file"; filename="photo.jpg"'
        + b"\r\nContent-Type: image/jpeg\r\n\r\n"
        + b"x" * 34_000
        + b"\r\n--"
        + boundary
        + b"--\r\n"
    )
    messages, receive_calls = await run_asgi(
        app,
        http_scope(
            method="PUT",
            path=(
                "/api/v1/trips/11111111-1111-4111-8111-111111111111/photos/"
                "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"
            ),
            headers=[
                (b"authorization", f"Bearer {access_token}".encode()),
                (b"content-type", b"multipart/form-data; boundary=" + boundary),
                (b"content-length", b"100"),
            ],
        ),
        [
            request_chunk(multipart[:20_000], more_body=True),
            request_chunk(multipart[20_000:], more_body=False),
            request_chunk(b"must-not-be-read", more_body=False),
        ],
    )

    assert response_status(messages) == 413
    assert response_body(messages) == b'{"detail":"Request body too large"}'
    assert response_headers(messages)[b"cache-control"] == b"no-store"
    assert response_headers(messages)[b"x-content-type-options"] == b"nosniff"
    assert receive_calls == 2
