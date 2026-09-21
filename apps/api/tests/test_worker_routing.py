import importlib.util
import sys
from pathlib import Path
from types import ModuleType, SimpleNamespace

import pytest

TRIP_ID = "11111111-1111-4111-8111-111111111111"
CHAT_ID = "10000000-0000-4000-8000-000000000001"
PHOTO_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"
OTHER_PHOTO_ID = "ffffffff-eeee-4ddd-8ccc-bbbbbbbbbbbb"
AVATAR_ID = "22222222-3333-4444-8555-666666666666"
MEMBER_ID = "30000000-0000-4000-8000-000000000001"
MESSAGE_ID = "40000000-0000-4000-8000-000000000001"
ATTACHMENT_ID = "50000000-0000-4000-8000-000000000001"
OTHER_ATTACHMENT_ID = "60000000-0000-4000-8000-000000000001"
ALLOWED_ORIGIN = "https://admin.example.com"


class FakeResponse:
    def __init__(self, body="", *, status=200, headers=None):
        self.body = body
        self.status = status
        self.headers = headers or {}


def assert_secure_cors_error(response, expected_body):
    assert response.body == expected_body
    assert response.headers["Cache-Control"] == "no-store"
    assert response.headers["X-Content-Type-Options"] == "nosniff"
    assert response.headers["Access-Control-Allow-Origin"] == ALLOWED_ORIGIN
    assert response.headers["Vary"] == "Origin"


class FakeDurableStub:
    def __init__(self, response, calls):
        self.response = response
        self.calls = calls

    async def fetch(self, request):
        self.calls.append(request)
        return self.response


class FakeDurableNamespace:
    def __init__(self, response, calls, names):
        self.response = response
        self.calls = calls
        self.names = names

    def getByName(self, name):
        self.names.append(name)
        return FakeDurableStub(self.response, self.calls)


@pytest.fixture
def worker_module(monkeypatch):
    asgi_calls = []
    fake_asgi = ModuleType("asgi")

    async def fetch(app, request, env):
        asgi_calls.append((app, request, env))
        return "asgi-response"

    fake_asgi.fetch = fetch
    fake_workers = ModuleType("workers")
    fake_workers.DurableObject = type("DurableObject", (), {})
    fake_workers.Response = FakeResponse
    fake_workers.WorkerEntrypoint = type("WorkerEntrypoint", (), {})
    fake_workers.asgi = fake_asgi

    async def workers_fetch(*_args, **_kwargs):
        return FakeResponse()

    fake_workers.fetch = workers_fetch
    fake_js = ModuleType("js")

    class FakeStructuredClone(dict):
        pass

    dict_converter = object()
    fake_js.Object = SimpleNamespace(fromEntries=dict_converter)
    fake_js.FakeStructuredClone = FakeStructuredClone
    fake_pyodide = ModuleType("pyodide")
    fake_pyodide.__path__ = []
    fake_ffi = ModuleType("pyodide.ffi")

    def to_js(value, *, dict_converter):
        assert dict_converter is fake_js.Object.fromEntries
        return FakeStructuredClone(value)

    fake_ffi.to_js = to_js
    monkeypatch.setitem(sys.modules, "asgi", fake_asgi)
    monkeypatch.setitem(sys.modules, "js", fake_js)
    monkeypatch.setitem(sys.modules, "pyodide", fake_pyodide)
    monkeypatch.setitem(sys.modules, "pyodide.ffi", fake_ffi)
    monkeypatch.setitem(sys.modules, "workers", fake_workers)

    worker_path = Path(__file__).resolve().parents[1] / "src" / "worker.py"
    spec = importlib.util.spec_from_file_location("geofishing_worker_test", worker_path)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module, asgi_calls


@pytest.mark.parametrize(
    "url",
    [
        "https://api.example.com/api/v1/auth/login",
        "https://api.example.com/api/v1/auth/login?source=admin",
        "https://api.example.com/api/v1/auth/register",
        "https://api.example.com/api/v1/auth/request-password-reset",
        "https://api.example.com/api/v1/auth/reset-password",
        "https://api.example.com/api/v1/auth/%6cogin",
        "https://api.example.com/api%2fv1/auth/register",
        "https://api.example.com/api/v1/me",
    ],
)
def test_password_auth_matcher_accepts_only_exact_password_paths(worker_module, url):
    module, _ = worker_module
    request = SimpleNamespace(method="DELETE" if url.endswith("/me") else "POST", url=url)
    assert module.is_password_auth_request(request)


@pytest.mark.parametrize(
    ("method", "url"),
    [
        ("GET", "https://api.example.com/api/v1/auth/login"),
        ("POST", "https://api.example.com/api/v1/auth/login/"),
        ("POST", "https://api.example.com/api/v1/auth/refresh"),
        ("POST", "https://api.example.com/api/v1/me"),
        ("DELETE", "https://api.example.com/api/v1/me/"),
        ("POST", "https://api.example.com/other/api/v1/auth/register"),
    ],
)
def test_password_auth_matcher_rejects_every_other_route(worker_module, method, url):
    module, _ = worker_module
    request = SimpleNamespace(method=method, url=url)
    assert not module.is_password_auth_request(request)


@pytest.mark.parametrize(
    ("method", "url"),
    [
        (
            "PUT",
            f"https://api.example.com/api/v1/trips/{TRIP_ID}/photos/{PHOTO_ID}",
        ),
        (
            "PUT",
            f"https://api.example.com/api/v1/tr%69ps/{TRIP_ID}/ph%6ftos/{PHOTO_ID}?retry=1",
        ),
        (
            "PUT",
            "https://api.example.com/api/v1/trips/not-a-uuid/photos/also-not-a-uuid",
        ),
        (
            "GET",
            f"https://api.example.com/api/v1/photos/{PHOTO_ID}/content",
        ),
        (
            "GET",
            f"https://api.example.com/api/v1/ph%6ftos/{PHOTO_ID}/c%6fntent?cache=1",
        ),
        (
            "GET",
            "https://api.example.com/api/v1/photos/not-a-uuid/content",
        ),
        (
            "PUT",
            f"https://api.example.com/api/v1/chats/{CHAT_ID}/messages/{MESSAGE_ID}/"
            f"attachments/{ATTACHMENT_ID}",
        ),
        (
            "GET",
            f"https://api.example.com/api/v1/chats/{CHAT_ID}/attachments/"
            f"{ATTACHMENT_ID}/content?download=1",
        ),
        (
            "HEAD",
            f"https://api.example.com/api/v1/chats/{CHAT_ID}/attachments/{ATTACHMENT_ID}/content",
        ),
    ],
)
def test_photo_io_matcher_accepts_exact_once_decoded_routes(worker_module, method, url):
    module, _ = worker_module
    request = SimpleNamespace(method=method, url=url)
    assert module.photo_io_object_name(request) is not None


@pytest.mark.parametrize(
    ("method", "url"),
    [
        (
            "POST",
            f"https://api.example.com/api/v1/trips/{TRIP_ID}/photos/{PHOTO_ID}",
        ),
        (
            "PUT",
            f"https://api.example.com/api/v1/trips/{TRIP_ID}/photos/{PHOTO_ID}/",
        ),
        (
            "PUT",
            f"https://api.example.com/api/v1/trips/{TRIP_ID}%2Fextra/photos/{PHOTO_ID}",
        ),
        (
            "PUT",
            f"https://api.example.com/api/v1/trips/{TRIP_ID}/photos/{PHOTO_ID}%2Fextra",
        ),
        (
            "PUT",
            f"https://api.example.com/api/v1/trips/{TRIP_ID}/ph%256ftos/{PHOTO_ID}",
        ),
        (
            "HEAD",
            f"https://api.example.com/api/v1/photos/{PHOTO_ID}/content",
        ),
        (
            "GET",
            f"https://api.example.com/api/v1/photos/{PHOTO_ID}/content/",
        ),
        (
            "GET",
            f"https://api.example.com/api/v1/photos/{PHOTO_ID}/metadata",
        ),
        (
            "POST",
            f"https://api.example.com/api/v1/chats/{CHAT_ID}/messages/{MESSAGE_ID}/"
            f"attachments/{ATTACHMENT_ID}",
        ),
        (
            "PUT",
            f"https://api.example.com/api/v1/chats/{CHAT_ID}/messages/{MESSAGE_ID}/"
            f"attachments/{ATTACHMENT_ID}/extra",
        ),
        (
            "GET",
            f"https://api.example.com/api/v1/chats/{CHAT_ID}/attachments/{ATTACHMENT_ID}/content/",
        ),
    ],
)
def test_photo_io_matcher_rejects_other_routes_after_one_decode(worker_module, method, url):
    module, _ = worker_module
    request = SimpleNamespace(method=method, url=url)
    assert module.photo_io_object_name(request) is None


def test_photo_io_shards_by_canonical_photo_id(worker_module):
    module, _ = worker_module
    upload = SimpleNamespace(
        method="PUT",
        url=f"https://api.example.com/api/v1/trips/{TRIP_ID}/photos/{PHOTO_ID.upper()}",
    )
    content = SimpleNamespace(
        method="GET",
        url=f"https://api.example.com/api/v1/photos/{PHOTO_ID}/content",
    )
    other = SimpleNamespace(
        method="GET",
        url=f"https://api.example.com/api/v1/photos/{OTHER_PHOTO_ID}/content",
    )

    upload_name = module.photo_io_object_name(upload)
    assert upload_name == module.photo_io_object_name(content)
    assert upload_name != module.photo_io_object_name(other)
    assert upload_name.startswith("photo-io-v1-")


def test_chat_attachment_upload_and_content_share_the_canonical_attachment_shard(
    worker_module,
):
    module, _ = worker_module
    upload = SimpleNamespace(
        method="PUT",
        url=(
            f"https://api.example.com/api/v1/chats/{CHAT_ID}/messages/{MESSAGE_ID}/"
            f"attachments/{ATTACHMENT_ID.upper()}"
        ),
    )
    content = SimpleNamespace(
        method="GET",
        url=(f"https://api.example.com/api/v1/chats/{CHAT_ID}/attachments/{ATTACHMENT_ID}/content"),
    )
    other = SimpleNamespace(
        method="GET",
        url=(
            f"https://api.example.com/api/v1/chats/{CHAT_ID}/attachments/"
            f"{OTHER_ATTACHMENT_ID}/content"
        ),
    )

    assert module.photo_io_object_name(upload) == module.photo_io_object_name(content)
    assert module.photo_io_object_name(upload) != module.photo_io_object_name(other)


@pytest.mark.parametrize(
    ("headers", "expected_status", "expected_body"),
    [
        ({}, 411, '{"detail":"Content-Length required"}'),
        ({"content-length": "not-a-number"}, 400, '{"detail":"Invalid Content-Length"}'),
        ({"content-length": "1, 1"}, 400, '{"detail":"Invalid Content-Length"}'),
        (
            [("content-length", "1"), ("Content-Length", "1")],
            400,
            '{"detail":"Invalid Content-Length"}',
        ),
        (
            {"content-length": str(64 * 1024 + 1)},
            413,
            '{"detail":"Request body too large"}',
        ),
    ],
)
async def test_worker_body_guard_rejects_unsafe_json_framing_before_asgi(
    worker_module, headers, expected_status, expected_body
):
    module, asgi_calls = worker_module
    request = SimpleNamespace(
        method="POST",
        url="https://api.example.com/api/v1/auth/refresh",
        headers=headers,
    )
    entrypoint = module.Default()
    entrypoint.env = SimpleNamespace()

    response = await entrypoint.fetch(request)
    assert response.status == expected_status
    assert response.body == expected_body
    assert response.headers["Cache-Control"] == "no-store"
    assert response.headers["X-Content-Type-Options"] == "nosniff"
    assert asgi_calls == []


async def test_worker_body_guard_accepts_exact_ordinary_boundary(worker_module):
    module, asgi_calls = worker_module
    request = SimpleNamespace(
        method="POST",
        url="https://api.example.com/api/v1/auth/refresh",
        headers={"content-length": str(64 * 1024)},
    )
    durable_calls = []
    names = []
    env = SimpleNamespace(
        API_RUNTIME=FakeDurableNamespace("api-runtime-response", durable_calls, names)
    )
    entrypoint = module.Default()
    entrypoint.env = env

    assert await entrypoint.fetch(request) == "api-runtime-response"
    assert names == ["api-runtime-v1"]
    assert durable_calls == [request]
    assert asgi_calls == []


async def test_worker_body_guard_uses_media_cap_for_encoded_upload_route(worker_module):
    # The upload route carries either a still or a clip, and the guard runs before the
    # multipart framing is parsed, so it admits the larger of the two configured ceilings.
    module, asgi_calls = worker_module
    max_photo_bytes = 1_000
    max_video_bytes = 4_000
    url = f"https://api.example.com/api/v1/tr%69ps/{TRIP_ID}/ph%6ftos/{PHOTO_ID}"
    decoded_path = f"/api/v1/trips/{TRIP_ID}/photos/{PHOTO_ID}"
    limit = module.body_limit_for_request("PUT", decoded_path, max_video_bytes)
    dispatched = []

    class Stub:
        async def fetch(self, request):
            dispatched.append(request)
            return "photo-durable-response"

    class Namespace:
        def getByName(self, _name):
            return Stub()

    entrypoint = module.Default()
    entrypoint.env = SimpleNamespace(
        APP_MAX_PHOTO_BYTES=str(max_photo_bytes),
        APP_MAX_VIDEO_BYTES=str(max_video_bytes),
        PHOTO_IO=Namespace(),
    )
    exact = SimpleNamespace(method="PUT", url=url, headers={"content-length": str(limit)})
    assert await entrypoint.fetch(exact) == "photo-durable-response"
    assert dispatched == [exact]

    oversized = SimpleNamespace(method="PUT", url=url, headers={"content-length": str(limit + 1)})
    response = await entrypoint.fetch(oversized)
    assert response.status == 413
    assert response.body == '{"detail":"Request body too large"}'
    assert dispatched == [exact]
    assert asgi_calls == []


async def test_worker_body_guard_uses_chat_attachment_cap_and_multipart_envelope(
    worker_module,
):
    module, asgi_calls = worker_module
    max_video_bytes = 4_000
    url = (
        f"https://api.example.com/api/v1/chats/{CHAT_ID}/messages/{MESSAGE_ID}/"
        f"attachments/{ATTACHMENT_ID}"
    )
    decoded_path = f"/api/v1/chats/{CHAT_ID}/messages/{MESSAGE_ID}/attachments/{ATTACHMENT_ID}"
    limit = module.body_limit_for_request(
        "PUT",
        decoded_path,
        99_000,
        max_chat_attachment_bytes=max_video_bytes,
    )
    dispatched = []
    names = []
    entrypoint = module.Default()
    entrypoint.env = SimpleNamespace(
        APP_MAX_CHAT_IMAGE_BYTES="1000",
        APP_MAX_CHAT_VIDEO_BYTES=str(max_video_bytes),
        APP_MAX_CHAT_VOICE_BYTES="2000",
        APP_MAX_CHAT_FILE_BYTES="3000",
        PHOTO_IO=FakeDurableNamespace("media-response", dispatched, names),
    )

    exact = SimpleNamespace(method="PUT", url=url, headers={"content-length": str(limit)})
    assert await entrypoint.fetch(exact) == "media-response"
    oversized = SimpleNamespace(method="PUT", url=url, headers={"content-length": str(limit + 1)})
    response = await entrypoint.fetch(oversized)
    assert response.status == 413
    assert dispatched == [exact]
    assert asgi_calls == []


@pytest.mark.parametrize(
    ("method", "url"),
    [
        ("GET", "https://api.example.com/health"),
        ("HEAD", "https://api.example.com/health"),
        ("DELETE", f"https://api.example.com/api/v1/trips/{TRIP_ID}?version=1"),
        ("OPTIONS", "https://api.example.com/api/v1/auth/login"),
        (
            "POST",
            "https://api.example.com/api/v1/admin/users/user-1/approve",
        ),
    ],
)
async def test_worker_does_not_require_length_for_bodyless_routes(worker_module, method, url):
    module, asgi_calls = worker_module
    request = SimpleNamespace(method=method, url=url, headers={})
    durable_calls = []
    names = []
    env = SimpleNamespace(
        API_RUNTIME=FakeDurableNamespace("api-runtime-response", durable_calls, names)
    )
    entrypoint = module.Default()
    entrypoint.env = env

    assert await entrypoint.fetch(request) == "api-runtime-response"
    assert names == ["api-runtime-v1"]
    assert durable_calls == [request]
    assert asgi_calls == []


async def test_worker_accepts_zero_length_bodyless_post(worker_module):
    module, asgi_calls = worker_module
    request = SimpleNamespace(
        method="POST",
        url="https://api.example.com/api/v1/admin/users/user-1/approve",
        headers={"content-length": "0"},
    )
    durable_calls = []
    names = []
    env = SimpleNamespace(
        API_RUNTIME=FakeDurableNamespace("api-runtime-response", durable_calls, names)
    )
    entrypoint = module.Default()
    entrypoint.env = env

    assert await entrypoint.fetch(request) == "api-runtime-response"
    assert names == ["api-runtime-v1"]
    assert durable_calls == [request]
    assert asgi_calls == []


async def test_worker_treats_falsey_native_null_as_an_absent_body(worker_module):
    module, asgi_calls = worker_module

    class NativeNull:
        def __bool__(self):
            return False

    request = SimpleNamespace(
        method="GET",
        url="https://api.example.com/health",
        headers={},
        body=NativeNull(),
    )
    durable_calls = []
    names = []
    env = SimpleNamespace(
        API_RUNTIME=FakeDurableNamespace("api-runtime-response", durable_calls, names)
    )
    entrypoint = module.Default()
    entrypoint.env = env

    assert await entrypoint.fetch(request) == "api-runtime-response"
    assert names == ["api-runtime-v1"]
    assert durable_calls == [request]
    assert asgi_calls == []


async def test_worker_guard_prefers_native_js_headers_without_httpmessage_conversion(
    worker_module,
):
    module, asgi_calls = worker_module

    class RawHeaders:
        values = {"content-length": "0"}

        def has(self, name):
            return name in self.values

        def get(self, name):
            return self.values.get(name)

    class Request:
        method = "GET"
        url = "https://api.example.com/health"
        body = None
        js_object = SimpleNamespace(headers=RawHeaders())

        @property
        def headers(self):
            raise AssertionError("the heavier HTTPMessage conversion must not run")

    request = Request()
    durable_calls = []
    names = []
    env = SimpleNamespace(
        API_RUNTIME=FakeDurableNamespace("api-runtime-response", durable_calls, names)
    )
    entrypoint = module.Default()
    entrypoint.env = env

    assert await entrypoint.fetch(request) == "api-runtime-response"
    assert names == ["api-runtime-v1"]
    assert durable_calls == [request]
    assert asgi_calls == []


@pytest.mark.parametrize(
    ("method", "url"),
    [
        ("GET", "https://api.example.com/health"),
        ("GET", f"https://api.example.com/api/v1/photos/{PHOTO_ID}/content"),
        ("DELETE", f"https://api.example.com/api/v1/trips/{TRIP_ID}?version=1"),
    ],
)
async def test_worker_admits_undeclared_empty_stream_on_other_methods(worker_module, method, url):
    """workerd gives bodyless POST/DELETE a non-null, empty ReadableStream.

    A truthy `request.body` therefore cannot mean "carries a body". Rejecting on it
    made every admin action and every trip delete fail with 413 against a real
    Worker, while these test doubles passed because they omitted `body` entirely.
    Undeclared framing is admitted here; RequestBodyLimitMiddleware still bounds
    anything that actually streams in.
    """
    module, asgi_calls = worker_module
    request = SimpleNamespace(method=method, url=url, headers={}, body=object())
    durable_calls = []
    names = []
    entrypoint = module.Default()
    entrypoint.env = SimpleNamespace(
        PHOTO_IO=FakeDurableNamespace("photo-io-response", durable_calls, names),
        API_RUNTIME=FakeDurableNamespace("api-runtime-response", durable_calls, names),
    )

    response = await entrypoint.fetch(request)
    assert response in ("api-runtime-response", "photo-io-response")
    assert asgi_calls == []


@pytest.mark.parametrize(
    ("method", "url"),
    [
        ("POST", "https://api.example.com/api/v1/admin/users/user-1/approve"),
        ("POST", "https://api.example.com/api/v1/admin/users/user-1/suspend"),
        ("DELETE", f"https://api.example.com/api/v1/trips/{TRIP_ID}?version=1&photo_count=0"),
    ],
)
async def test_worker_admin_actions_and_delete_survive_empty_body_stream(
    worker_module, method, url
):
    """Regression: these are the routes the 413 bug actually broke in production."""
    module, asgi_calls = worker_module
    request = SimpleNamespace(method=method, url=url, headers={}, body=object())
    durable_calls = []
    names = []
    entrypoint = module.Default()
    entrypoint.env = SimpleNamespace(
        API_RUNTIME=FakeDurableNamespace("api-runtime-response", durable_calls, names)
    )

    assert await entrypoint.fetch(request) == "api-runtime-response"
    assert names == ["api-runtime-v1"]
    assert asgi_calls == []


async def test_worker_rejects_declared_get_body_and_preserves_allowed_cors(worker_module):
    module, asgi_calls = worker_module
    request = SimpleNamespace(
        method="GET",
        url="https://api.example.com/health",
        headers={
            "content-length": "1",
            "origin": "https://admin.example.com",
        },
        body=object(),
    )
    entrypoint = module.Default()
    entrypoint.env = SimpleNamespace(APP_ALLOWED_ORIGINS='["https://admin.example.com"]')

    response = await entrypoint.fetch(request)
    assert response.status == 413
    assert response.headers["Access-Control-Allow-Origin"] == "https://admin.example.com"
    assert response.headers["Vary"] == "Origin"
    assert asgi_calls == []


async def test_worker_cors_admits_range_preflight_and_exposes_partial_response_headers(
    worker_module,
):
    module, _ = worker_module
    services = SimpleNamespace(settings=SimpleNamespace(allowed_origins=[ALLOWED_ORIGIN]))

    async def ranged_app(_scope, _receive, send):
        await send({"type": "http.response.start", "status": 206, "headers": []})
        await send({"type": "http.response.body", "body": b"part"})

    middleware = module.DynamicCORSMiddleware(ranged_app)

    def scope(method):
        return {
            "type": "http",
            "asgi": {"version": "3.0"},
            "http_version": "1.1",
            "scheme": "https",
            "method": method,
            "path": "/api/v1/chats/room/attachments/file/content",
            "query_string": b"",
            "headers": [(b"origin", ALLOWED_ORIGIN.encode())],
            "server": ("api.example.com", 443),
            "client": ("127.0.0.1", 12345),
            "geofishing.services": services,
        }

    async def receive():
        return {"type": "http.disconnect"}

    preflight = []

    async def send_preflight(message):
        preflight.append(message)

    await middleware(scope("OPTIONS"), receive, send_preflight)
    preflight_headers = dict(preflight[0]["headers"])
    assert b"HEAD" in preflight_headers[b"access-control-allow-methods"]
    assert b"Range" in preflight_headers[b"access-control-allow-headers"]

    ranged = []

    async def send_ranged(message):
        ranged.append(message)

    await middleware(scope("GET"), receive, send_ranged)
    ranged_headers = dict(ranged[0]["headers"])
    exposed = ranged_headers[b"access-control-expose-headers"]
    assert b"Accept-Ranges" in exposed
    assert b"Content-Range" in exposed
    assert b"ETag" in exposed


async def test_default_dispatches_password_auth_to_durable_object(worker_module):
    module, asgi_calls = worker_module
    request = SimpleNamespace(
        method="POST",
        url="https://api.example.com/api/v1/auth/login",
        headers={"content-length": "2"},
    )
    durable_calls = []

    class Stub:
        async def fetch(self, received):
            durable_calls.append(received)
            return "durable-response"

    class Namespace:
        def getByName(self, name):
            assert name == "password-auth-v1"
            return Stub()

    entrypoint = module.Default()
    entrypoint.env = SimpleNamespace(PASSWORD_AUTH=Namespace())

    assert await entrypoint.fetch(request) == "durable-response"
    assert durable_calls == [request]
    assert asgi_calls == []


async def test_default_fails_closed_when_durable_object_is_unavailable(worker_module):
    module, asgi_calls = worker_module
    request = SimpleNamespace(
        method="POST",
        url="https://api.example.com/api/v1/auth/register",
        headers={"content-length": "2", "origin": ALLOWED_ORIGIN},
    )

    class UnavailableNamespace:
        def getByName(self, _name):
            raise RuntimeError("binding unavailable")

    entrypoint = module.Default()
    entrypoint.env = SimpleNamespace(
        PASSWORD_AUTH=UnavailableNamespace(),
        APP_ALLOWED_ORIGINS=f'["{ALLOWED_ORIGIN}"]',
    )

    response = await entrypoint.fetch(request)
    assert response.status == 503
    assert_secure_cors_error(response, '{"detail":"Authentication service unavailable"}')
    assert asgi_calls == []


@pytest.mark.parametrize(
    ("method", "url"),
    [
        (
            "PUT",
            f"https://api.example.com/api/v1/trips/{TRIP_ID}/photos/{PHOTO_ID}",
        ),
        (
            "GET",
            f"https://api.example.com/api/v1/photos/{PHOTO_ID}/content",
        ),
        (
            "PUT",
            f"https://api.example.com/api/v1/chats/{CHAT_ID}/messages/{MESSAGE_ID}/"
            f"attachments/{ATTACHMENT_ID}",
        ),
        (
            "HEAD",
            f"https://api.example.com/api/v1/chats/{CHAT_ID}/attachments/{ATTACHMENT_ID}/content",
        ),
    ],
)
async def test_default_dispatches_photo_io_to_its_sharded_durable_object(
    worker_module, method, url
):
    module, asgi_calls = worker_module
    request = SimpleNamespace(
        method=method,
        url=url,
        body=object() if method == "PUT" else None,
        headers={"content-length": "100"} if method == "PUT" else {},
    )
    durable_calls = []
    names = []

    class Stub:
        async def fetch(self, received):
            durable_calls.append(received)
            return "photo-durable-response"

    class Namespace:
        def getByName(self, name):
            names.append(name)
            return Stub()

    entrypoint = module.Default()
    entrypoint.env = SimpleNamespace(PHOTO_IO=Namespace())

    assert await entrypoint.fetch(request) == "photo-durable-response"
    assert names == [module.photo_io_object_name(request)]
    assert durable_calls == [request]
    assert asgi_calls == []


@pytest.mark.parametrize(
    ("method", "url"),
    [
        (
            "PUT",
            f"https://api.example.com/api/v1/trips/{TRIP_ID}/photos/{PHOTO_ID}",
        ),
        (
            "GET",
            f"https://api.example.com/api/v1/photos/{PHOTO_ID}/content",
        ),
        (
            "GET",
            f"https://api.example.com/api/v1/chats/{CHAT_ID}/attachments/{ATTACHMENT_ID}/content",
        ),
    ],
)
async def test_default_fails_closed_when_photo_io_object_is_unavailable(worker_module, method, url):
    module, asgi_calls = worker_module
    request = SimpleNamespace(
        method=method,
        url=url,
        headers={
            **({"content-length": "100"} if method == "PUT" else {}),
            "origin": ALLOWED_ORIGIN,
        },
    )

    class UnavailableNamespace:
        def getByName(self, _name):
            raise RuntimeError("binding unavailable")

    entrypoint = module.Default()
    entrypoint.env = SimpleNamespace(
        PHOTO_IO=UnavailableNamespace(),
        APP_ALLOWED_ORIGINS=f'["{ALLOWED_ORIGIN}"]',
    )

    response = await entrypoint.fetch(request)
    assert response.status == 503
    assert_secure_cors_error(response, '{"detail":"Photo service unavailable"}')
    assert asgi_calls == []


async def test_remaining_route_dispatches_to_api_runtime_durable_object(worker_module):
    module, asgi_calls = worker_module
    request = SimpleNamespace(method="GET", url="https://api.example.com/health")
    durable_calls = []
    names = []
    env = SimpleNamespace(
        API_RUNTIME=FakeDurableNamespace("api-runtime-response", durable_calls, names)
    )
    entrypoint = module.Default()
    entrypoint.env = env

    assert await entrypoint.fetch(request) == "api-runtime-response"
    assert names == ["api-runtime-v1"]
    assert durable_calls == [request]
    assert asgi_calls == []


async def test_default_fails_closed_when_api_runtime_is_unavailable(worker_module):
    module, asgi_calls = worker_module
    request = SimpleNamespace(
        method="GET",
        url="https://api.example.com/health",
        headers={"origin": ALLOWED_ORIGIN},
    )

    class UnavailableNamespace:
        def getByName(self, _name):
            raise RuntimeError("binding unavailable")

    entrypoint = module.Default()
    entrypoint.env = SimpleNamespace(
        API_RUNTIME=UnavailableNamespace(),
        APP_ALLOWED_ORIGINS=f'["{ALLOWED_ORIGIN}"]',
    )

    response = await entrypoint.fetch(request)
    assert response.status == 503
    assert_secure_cors_error(response, '{"detail":"API service unavailable"}')
    assert asgi_calls == []


async def test_durable_object_rechecks_its_private_execution_boundary(worker_module):
    module, asgi_calls = worker_module
    durable = module.PasswordAuthDurableObject()
    durable.env = SimpleNamespace()
    invalid = SimpleNamespace(method="POST", url="https://api.example.com/api/v1/auth/refresh")

    response = await durable.fetch(invalid)
    assert response.status == 404
    assert asgi_calls == []

    valid_without_length = SimpleNamespace(
        method="POST",
        url="https://api.example.com/api/v1/auth/login",
        headers={},
    )
    response = await durable.fetch(valid_without_length)
    assert response.status == 411
    assert asgi_calls == []


async def test_photo_durable_object_rechecks_its_private_execution_boundary(worker_module):
    module, asgi_calls = worker_module
    durable = module.PhotoIoDurableObject()
    durable.env = SimpleNamespace()
    invalid = SimpleNamespace(method="GET", url="https://api.example.com/health")

    response = await durable.fetch(invalid)
    assert response.status == 404
    assert asgi_calls == []

    upload_without_length = SimpleNamespace(
        method="PUT",
        url=f"https://api.example.com/api/v1/trips/{TRIP_ID}/photos/{PHOTO_ID}",
        headers={},
    )
    response = await durable.fetch(upload_without_length)
    assert response.status == 411
    assert asgi_calls == []

    valid = SimpleNamespace(
        method="GET",
        url=f"https://api.example.com/api/v1/photos/{PHOTO_ID}/content",
    )
    assert await durable.fetch(valid) == "asgi-response"
    assert asgi_calls == [(module.asgi_app, valid, durable.env)]


@pytest.mark.parametrize(
    ("method", "url", "headers"),
    [
        (
            "POST",
            "https://api.example.com/api/v1/auth/%6cogin",
            {"content-length": "2"},
        ),
        (
            "GET",
            f"https://api.example.com/api/v1/ph%6ftos/{PHOTO_ID}/content",
            {},
        ),
        (
            "GET",
            f"https://api.example.com/api/v1/chats/{CHAT_ID}/attachments/{ATTACHMENT_ID}/content",
            {},
        ),
    ],
)
async def test_api_runtime_rejects_dedicated_routes(worker_module, method, url, headers):
    module, asgi_calls = worker_module
    durable = module.ApiRuntimeDurableObject()
    durable.env = SimpleNamespace()
    request = SimpleNamespace(method=method, url=url, headers=headers)

    response = await durable.fetch(request)
    assert response.status == 404
    assert asgi_calls == []


async def test_api_runtime_executes_remaining_asgi_route(worker_module):
    module, asgi_calls = worker_module
    durable = module.ApiRuntimeDurableObject()
    durable.env = SimpleNamespace()
    request = SimpleNamespace(
        method="POST",
        url="https://api.example.com/api/v1/auth/refresh",
        headers={"content-length": "2"},
    )

    assert await durable.fetch(request) == "asgi-response"
    assert asgi_calls == [(module.asgi_app, request, durable.env)]


@pytest.mark.parametrize(
    ("method", "suffix", "status", "expected_wakeups"),
    [
        ("POST", "comments", 201, 1),
        ("PUT", "reaction", 200, 1),
        ("DELETE", "reaction", 200, 0),
        ("POST", "comments", 404, 0),
    ],
)
async def test_api_runtime_wakes_push_delivery_after_social_activity_commit(
    worker_module, monkeypatch, method, suffix, status, expected_wakeups
):
    module, _ = worker_module
    wakeups = []

    class Coordinator:
        async def schedule_delivery(self):
            wakeups.append("scheduled")

    class Coordinators:
        def getByName(self, name):
            assert name == module._PUSH_DELIVERY_OBJECT_NAME
            return Coordinator()

    async def fetch(_app, _request, _env):
        return FakeResponse(status=status)

    monkeypatch.setattr(module.asgi, "fetch", fetch)
    durable = module.ApiRuntimeDurableObject()
    durable.env = SimpleNamespace(PUSH_DELIVERY=Coordinators())
    request = SimpleNamespace(
        method=method,
        url=f"https://api.example.com/api/v1/trips/{CHAT_ID}/{suffix}",
        headers={"content-length": "2"} if method in {"POST", "PUT"} else {},
    )

    assert (await durable.fetch(request)).status == status
    assert wakeups == ["scheduled"] * expected_wakeups


@pytest.mark.parametrize("status,expected_notifications", [(200, 1), (409, 0)])
async def test_api_runtime_signals_room_after_successful_admin_redaction(
    worker_module, monkeypatch, status, expected_notifications
):
    module, _ = worker_module
    report_id = "40000000-0000-4000-8000-000000000001"
    notifications = []
    looked_up = []

    class Database:
        def __init__(self, binding):
            assert binding == "database"

        async def fetch_one(self, sql, params):
            looked_up.append((sql, params))
            return {"chat_id": CHAT_ID}

    class Room:
        async def notify_event_available(self):
            notifications.append("event.available")

    class Rooms:
        def getByName(self, name):
            assert name == module.chat_room_object_name_for_id(CHAT_ID)
            return Room()

    async def fetch(_app, _request, _env):
        return FakeResponse(status=status)

    monkeypatch.setattr(module, "D1Database", Database)
    monkeypatch.setattr(module.asgi, "fetch", fetch)
    durable = module.ApiRuntimeDurableObject()
    # Model the production JS boundary: a borrowed coroutine cannot outlive the call.
    durable.ctx = SimpleNamespace(waitUntil=lambda coroutine: coroutine.close())
    durable.env = SimpleNamespace(DB="database", CHAT_ROOM=Rooms())
    request = SimpleNamespace(
        method="POST",
        url=f"https://api.example.com/api/v1/admin/chat-reports/{report_id}/redact",
        headers={},
    )

    response = await durable.fetch(request)

    assert response.status == status
    assert notifications == ["event.available"] * expected_notifications
    assert len(looked_up) == expected_notifications


async def test_chat_routes_are_sharded_and_refused_by_the_general_runtime(worker_module):
    module, asgi_calls = worker_module
    request = SimpleNamespace(
        method="GET",
        url=f"https://api.example.com/api/v1/chats/{CHAT_ID}/messages",
        headers={},
    )
    calls = []
    names = []
    entrypoint = module.Default()
    entrypoint.env = SimpleNamespace(
        CHAT_ROOM=FakeDurableNamespace("chat-room-response", calls, names)
    )

    assert await entrypoint.fetch(request) == "chat-room-response"
    assert names == [module.chat_room_object_name(request)]
    assert calls == [request]

    runtime = module.ApiRuntimeDurableObject()
    runtime.env = SimpleNamespace()
    response = await runtime.fetch(request)
    assert response.status == 404
    assert asgi_calls == []


async def test_chat_socket_rejects_an_untrusted_browser_origin_before_ticket_lookup(worker_module):
    module, _ = worker_module
    durable = module.ChatRoomDurableObject()
    durable.env = SimpleNamespace(APP_ALLOWED_ORIGINS=f'["{ALLOWED_ORIGIN}"]')
    request = SimpleNamespace(
        method="GET",
        url=f"https://api.example.com/api/v1/chat-socket/{CHAT_ID}",
        headers={
            "upgrade": "websocket",
            "origin": "https://evil.example.com",
            "sec-websocket-protocol": "geofishing-chat-v1, ticket.secret",
        },
    )

    response = await durable._socket(request)
    assert response.status == 403
    assert response.body == "Origin not allowed"


def test_chat_socket_accepts_normalized_configured_and_api_origins(worker_module):
    module, _ = worker_module
    env = SimpleNamespace(APP_ALLOWED_ORIGINS=f'["{ALLOWED_ORIGIN}/"]')
    request = SimpleNamespace(url=f"wss://API.EXAMPLE.COM:443/api/v1/chat-socket/{CHAT_ID}")

    assert module.websocket_origin_allowed(request, env, "https://api.example.com")
    assert module.websocket_origin_allowed(request, env, ALLOWED_ORIGIN)
    assert not module.websocket_origin_allowed(request, env, "https://evil.example.com")
    assert not module.websocket_origin_allowed(request, env, "https://api.example.com/path")


async def test_chat_socket_closes_noncanonical_typing_frames(worker_module):
    module, _ = worker_module
    durable = module.ChatRoomDurableObject()

    class Socket:
        def __init__(self):
            self.closed = None

        def deserializeAttachment(self):
            return {
                "user_id": MEMBER_ID,
                "connection_id": "one",
                "session_expires_at": module.time.time() + 60,
                "last_typing_at": 0,
            }

        def close(self, code, reason):
            self.closed = (code, reason)

    socket = Socket()
    await durable.webSocketMessage(socket, '{"type":"typing","is_typing":true,"unexpected":true}')
    assert socket.closed == (1008, "Invalid frame")


@pytest.mark.parametrize(
    "active,expected_close", [(True, None), (False, (4003, "Account unavailable"))]
)
async def test_chat_typing_rechecks_account_and_carries_identity(
    worker_module, monkeypatch, active, expected_close
):
    module, _ = worker_module
    broadcasts = []

    class Database:
        def __init__(self, binding):
            assert binding == "database"

        async def fetch_one(self, sql, params):
            assert "status='active'" in sql
            assert params == (MEMBER_ID,)
            return {"name": "Community Angler"} if active else None

    class Socket:
        def __init__(self):
            self.closed = None
            self.attachment = {
                "user_id": MEMBER_ID,
                "connection_id": "one",
                "session_expires_at": module.time.time() + 60,
                "last_typing_at": 0,
            }

        def deserializeAttachment(self):
            return self.attachment

        def serializeAttachment(self, value):
            self.attachment = value

        def close(self, code, reason):
            self.closed = (code, reason)

    monkeypatch.setattr(module, "D1Database", Database)
    durable = module.ChatRoomDurableObject()
    durable.env = SimpleNamespace(DB="database")
    durable._broadcast = lambda payload, **kwargs: broadcasts.append((payload, kwargs))
    socket = Socket()

    await durable.webSocketMessage(socket, '{"type":"typing","is_typing":true}')

    assert socket.closed == expected_close
    if active:
        assert broadcasts == [
            (
                {
                    "type": "typing",
                    "user_id": MEMBER_ID,
                    "display_name": "Community Angler",
                    "is_typing": True,
                },
                {"excluding_user": MEMBER_ID},
            )
        ]
        assert socket.attachment["display_name"] == "Community Angler"
    else:
        assert broadcasts == []


def test_chat_attachment_is_converted_to_a_structured_clone_value(worker_module):
    module, _ = worker_module
    value = {"user_id": MEMBER_ID}

    converted = module.structured_clone_value(value)

    assert converted == value
    assert type(converted).__name__ == "FakeStructuredClone"
    assert converted is not value


async def test_chat_close_handler_does_not_echo_reserved_close_code(worker_module):
    module, _ = worker_module
    calls = []

    class Socket:
        def close(self, *_args):
            pytest.fail("A Durable Object close handler must not echo the close frame")

    durable = module.ChatRoomDurableObject()
    durable._broadcast_typing_stopped = lambda ws: calls.append(ws)
    socket = Socket()

    await durable.webSocketClose(socket, 1006, "", False)

    assert calls == [socket]


async def test_chat_close_handler_acknowledges_valid_close_code(worker_module):
    module, _ = worker_module
    closed = []

    class Socket:
        def close(self, code, reason):
            closed.append((code, reason))

    durable = module.ChatRoomDurableObject()
    durable._broadcast_typing_stopped = lambda _ws: None

    await durable.webSocketClose(Socket(), 1000, "complete", True)

    assert closed == [(1000, "complete")]


async def test_chat_room_wakes_isolated_push_coordinator(worker_module):
    module, _ = worker_module
    calls = []

    class Coordinator:
        async def schedule_delivery(self):
            calls.append("scheduled")

    class Coordinators:
        def getByName(self, name):
            assert name == module._PUSH_DELIVERY_OBJECT_NAME
            return Coordinator()

    durable = module.ChatRoomDurableObject()
    durable.env = SimpleNamespace(PUSH_DELIVERY=Coordinators())

    await durable._schedule_push_delivery()

    assert calls == ["scheduled"]


@pytest.mark.parametrize("scheduling_fails", [False, True])
async def test_chat_message_confirms_push_wakeup_before_acknowledgement(
    worker_module, monkeypatch, scheduling_fails
):
    module, _ = worker_module
    calls = []

    class Coordinator:
        async def schedule_delivery(self):
            calls.append("wake-up")
            if scheduling_fails:
                raise RuntimeError("coordinator unavailable")

    class Coordinators:
        def getByName(self, _name):
            return Coordinator()

    async def fetch(_app, _request, _env):
        calls.append("committed")
        return FakeResponse(status=201)

    monkeypatch.setattr(module.asgi, "fetch", fetch)
    durable = module.ChatRoomDurableObject()
    durable.env = SimpleNamespace(PUSH_DELIVERY=Coordinators())
    durable.ctx = SimpleNamespace(waitUntil=lambda coroutine: coroutine.close())
    durable._broadcast = lambda _payload: calls.append("socket signal")
    request = SimpleNamespace(
        method="POST",
        url=f"https://api.example.com/api/v1/chats/{CHAT_ID}/messages",
        headers={"content-length": "2"},
    )

    response = await durable.fetch(request)
    calls.append("acknowledged")

    # A failed wake-up must preserve the committed message and Cron recovery. A
    # successful one must run even if the runtime drops background coroutine proxies.
    assert response.status == 201
    assert calls == ["committed", "socket signal", "wake-up", "acknowledged"]


@pytest.mark.parametrize("method,status", [("POST", 409), ("GET", 200)])
async def test_chat_read_or_rejected_message_does_not_schedule_delivery(
    worker_module, monkeypatch, method, status
):
    module, _ = worker_module

    async def fetch(_app, _request, _env):
        return FakeResponse(status=status)

    async def unexpected_wakeup():
        pytest.fail("Only a committed message should wake notification delivery")

    monkeypatch.setattr(module.asgi, "fetch", fetch)
    durable = module.ChatRoomDurableObject()
    durable.env = SimpleNamespace()
    durable._schedule_push_delivery = unexpected_wakeup
    durable._broadcast = lambda _payload: pytest.fail("No event was committed")
    request = SimpleNamespace(
        method=method,
        url=f"https://api.example.com/api/v1/chats/{CHAT_ID}/messages",
        headers={"content-length": "2"} if method == "POST" else {},
    )

    assert (await durable.fetch(request)).status == status


async def test_scheduled_chat_pass_uses_event_env_and_propagates_failure(
    worker_module, monkeypatch
):
    module, _ = worker_module
    calls = []

    class Runtime:
        async def warm(self):
            calls.append("warmed")

    class Runtimes:
        def getByName(self, name):
            assert name == module._API_RUNTIME_OBJECT_NAME
            return Runtime()

    class Coordinator:
        async def scheduled_maintenance(self):
            calls.append("scheduled")

    class Coordinators:
        def getByName(self, name):
            assert name == module._PUSH_DELIVERY_OBJECT_NAME
            return Coordinator()

    expected_env = SimpleNamespace(API_RUNTIME=Runtimes(), PUSH_DELIVERY=Coordinators())
    await module.Default().scheduled(SimpleNamespace(), expected_env, SimpleNamespace())
    assert calls == ["warmed", "scheduled"]

    class FailingCoordinator:
        async def scheduled_maintenance(self):
            raise RuntimeError("provider unavailable")

    class FailingCoordinators:
        def getByName(self, _name):
            return FailingCoordinator()

    expected_env.PUSH_DELIVERY = FailingCoordinators()
    with pytest.raises(RuntimeError, match="provider unavailable"):
        await module.Default().scheduled(SimpleNamespace(), expected_env, SimpleNamespace())


async def test_scheduled_chat_pass_continues_when_optional_api_warmup_fails(
    worker_module,
):
    module, _ = worker_module
    calls = []

    class FailingRuntime:
        async def warm(self):
            raise RuntimeError("warmup unavailable")

    class Runtimes:
        def getByName(self, name):
            assert name == module._API_RUNTIME_OBJECT_NAME
            return FailingRuntime()

    class Coordinator:
        async def scheduled_maintenance(self):
            calls.append("scheduled")

    class Coordinators:
        def getByName(self, name):
            assert name == module._PUSH_DELIVERY_OBJECT_NAME
            return Coordinator()

    env = SimpleNamespace(API_RUNTIME=Runtimes(), PUSH_DELIVERY=Coordinators())
    await module.Default().scheduled(SimpleNamespace(), env, SimpleNamespace())

    assert calls == ["scheduled"]


async def test_scheduled_pass_falls_back_to_entrypoint_env(worker_module):
    module, _ = worker_module
    calls = []

    class Runtime:
        async def warm(self):
            calls.append("warmed")

    class Runtimes:
        def getByName(self, name):
            assert name == module._API_RUNTIME_OBJECT_NAME
            return Runtime()

    class Coordinator:
        async def scheduled_maintenance(self):
            calls.append("scheduled")

    class Coordinators:
        def getByName(self, name):
            assert name == module._PUSH_DELIVERY_OBJECT_NAME
            return Coordinator()

    entrypoint = module.Default()
    entrypoint.env = SimpleNamespace(API_RUNTIME=Runtimes(), PUSH_DELIVERY=Coordinators())
    await entrypoint.scheduled(SimpleNamespace(), None, SimpleNamespace())

    assert calls == ["warmed", "scheduled"]


async def test_push_delivery_object_uses_alarm_chain_and_bounded_maintenance(
    worker_module, monkeypatch
):
    module, _ = worker_module
    services = object()
    calls = []

    class Storage:
        def __init__(self):
            self.alarm = None
            self.set_calls = []

        async def getAlarm(self):
            return self.alarm

        async def setAlarm(self, value):
            self.alarm = value
            self.set_calls.append(value)

    async def receipts(current_services, _fetcher):
        assert current_services is services
        calls.append("receipts")
        return {"push_receipts": 0, "invalid_push_devices": 0}

    async def purge(current_services):
        assert current_services is services
        calls.append("purge")

    delivery_results = [
        {"push_outbox": 1, "push_devices": 100, "retry_after_seconds": 0},
        {"push_outbox": 0, "push_devices": 0, "retry_after_seconds": 60},
        {"push_outbox": 0, "push_devices": 0, "retry_after_seconds": 0},
    ]

    async def drain(current_services, _fetcher):
        assert current_services is services
        calls.append("drain")
        return delivery_results.pop(0)

    monkeypatch.setattr(module, "worker_services", lambda _env: services)
    monkeypatch.setattr(module, "check_push_receipts", receipts)
    monkeypatch.setattr(module, "purge_chat_retention", purge)
    monkeypatch.setattr(module, "drain_push_outbox", drain)
    storage = Storage()
    durable = module.PushDeliveryDurableObject()
    durable.ctx = SimpleNamespace(storage=storage)
    durable.env = object()

    await durable.schedule_delivery()
    first_alarm = storage.alarm
    assert first_alarm is not None
    await durable.schedule_delivery()
    assert storage.set_calls == [first_alarm]

    storage.alarm = first_alarm + 60_000
    await durable.schedule_delivery()
    assert storage.alarm < first_alarm + 1_000

    storage.alarm = None
    await durable.alarm()
    immediate_continuation = storage.alarm
    assert immediate_continuation is not None

    storage.alarm = None
    await durable.alarm()
    retry_alarm = storage.alarm
    assert retry_alarm - immediate_continuation >= 59_000

    storage.alarm = None
    await durable.alarm()
    assert storage.alarm is None

    await durable.scheduled_maintenance()
    assert storage.alarm is not None
    assert calls == ["drain", "drain", "drain", "receipts", "purge"]


@pytest.mark.parametrize(
    ("worker_request", "expected_status"),
    [
        (
            SimpleNamespace(
                method="POST",
                url="https://api.example.com/api/v1/auth/refresh",
                headers={},
            ),
            411,
        ),
        (
            # A declared length is the only proof of a body on a bodyless route:
            # workerd hands an empty stream to ordinary bodyless requests too.
            SimpleNamespace(
                method="GET",
                url="https://api.example.com/health",
                headers={"content-length": "1"},
                body=object(),
            ),
            413,
        ),
    ],
)
async def test_api_runtime_rechecks_body_framing_before_asgi(
    worker_module, worker_request, expected_status
):
    module, asgi_calls = worker_module
    durable = module.ApiRuntimeDurableObject()
    durable.env = SimpleNamespace()

    response = await durable.fetch(worker_request)
    assert response.status == expected_status
    assert asgi_calls == []


COMMENT_ID = "cccccccc-dddd-4eee-8fff-999999999999"


@pytest.mark.parametrize(
    ("method", "url"),
    [
        ("POST", f"https://api.example.com/api/v1/trips/{TRIP_ID}/comments"),
        ("PUT", f"https://api.example.com/api/v1/trips/{TRIP_ID}/reaction"),
    ],
)
async def test_worker_admits_declared_bodies_on_social_write_routes(worker_module, method, url):
    """Regression guard for the shape of the 413 bug, on the newest write routes.

    `body_bearing_api_request` matches paths exactly. A social write left out of it
    would be treated as a bodyless route, so its declared Content-Length would be
    rejected with 413 at the Worker boundary -- in production only, because a local
    ASGI server never runs this guard.
    """
    module, asgi_calls = worker_module
    request = SimpleNamespace(method=method, url=url, headers={"content-length": "256"})
    durable_calls = []
    names = []
    entrypoint = module.Default()
    entrypoint.env = SimpleNamespace(
        API_RUNTIME=FakeDurableNamespace("api-runtime-response", durable_calls, names)
    )

    assert await entrypoint.fetch(request) == "api-runtime-response"
    assert names == ["api-runtime-v1"]
    assert durable_calls == [request]
    assert asgi_calls == []


@pytest.mark.parametrize(
    ("method", "url"),
    [
        ("POST", f"https://api.example.com/api/v1/trips/{TRIP_ID}/comments"),
        ("PUT", f"https://api.example.com/api/v1/trips/{TRIP_ID}/reaction"),
    ],
)
async def test_worker_requires_declared_length_on_social_write_routes(worker_module, method, url):
    module, asgi_calls = worker_module
    request = SimpleNamespace(method=method, url=url, headers={})
    entrypoint = module.Default()
    entrypoint.env = SimpleNamespace()

    response = await entrypoint.fetch(request)
    assert response.status == 411
    assert response.body == '{"detail":"Content-Length required"}'
    assert asgi_calls == []


@pytest.mark.parametrize(
    ("method", "url"),
    [
        ("DELETE", f"https://api.example.com/api/v1/trips/{TRIP_ID}/reaction"),
        ("DELETE", f"https://api.example.com/api/v1/comments/{COMMENT_ID}"),
        ("GET", f"https://api.example.com/api/v1/trips/{TRIP_ID}/comments"),
        ("GET", f"https://api.example.com/api/v1/trips/{TRIP_ID}/reactions"),
        ("GET", f"https://api.example.com/api/v1/comments/{COMMENT_ID}/replies"),
    ],
)
async def test_worker_keeps_social_read_and_delete_routes_bodyless(worker_module, method, url):
    """Removing a reaction or a comment carries no body, so none may be declared."""
    module, asgi_calls = worker_module
    durable_calls = []
    names = []
    entrypoint = module.Default()
    entrypoint.env = SimpleNamespace(
        API_RUNTIME=FakeDurableNamespace("api-runtime-response", durable_calls, names)
    )

    empty_stream = SimpleNamespace(method=method, url=url, headers={}, body=object())
    assert await entrypoint.fetch(empty_stream) == "api-runtime-response"

    declared = SimpleNamespace(method=method, url=url, headers={"content-length": "1"})
    response = await entrypoint.fetch(declared)
    assert response.status == 413
    assert response.body == '{"detail":"Request body too large"}'
    assert asgi_calls == []


@pytest.mark.parametrize(
    "url",
    [
        f"https://api.example.com/api/v1/trips/{TRIP_ID}/comments/extra",
        f"https://api.example.com/api/v1/trips/{TRIP_ID}/comment",
        f"https://api.example.com/api/v1/trips/{TRIP_ID}/reactions",
        f"https://api.example.com/api/v1/trips/{TRIP_ID}/comments/",
        "https://api.example.com/api/v1/trips//comments",
    ],
)
async def test_worker_social_body_allowance_does_not_widen_to_neighbouring_paths(
    worker_module, url
):
    """The allowance is the exact route, not a prefix: a near miss stays bodyless."""
    module, asgi_calls = worker_module
    entrypoint = module.Default()
    entrypoint.env = SimpleNamespace()

    response = await entrypoint.fetch(
        SimpleNamespace(method="POST", url=url, headers={"content-length": "1"})
    )
    assert response.status == 413
    assert asgi_calls == []


async def test_social_writes_reach_the_general_runtime_not_the_photo_shards(
    worker_module,
):
    """Social routes are ordinary API work; they must not claim a photo-I/O shard."""
    module, asgi_calls = worker_module
    durable_calls = []
    names = []
    entrypoint = module.Default()
    entrypoint.env = SimpleNamespace(
        PHOTO_IO=FakeDurableNamespace("photo-io-response", durable_calls, names),
        API_RUNTIME=FakeDurableNamespace("api-runtime-response", durable_calls, names),
    )

    request = SimpleNamespace(
        method="POST",
        url=f"https://api.example.com/api/v1/trips/{TRIP_ID}/comments",
        headers={"content-length": "64"},
    )
    assert await entrypoint.fetch(request) == "api-runtime-response"
    assert names == ["api-runtime-v1"]
    assert module.photo_io_object_name(request) is None
    assert asgi_calls == []


@pytest.mark.parametrize(
    "url",
    [
        f"https://api.example.com/api/v1/me/media/avatar/{AVATAR_ID}",
        f"https://api.example.com/api/v1/me/media/cover/{AVATAR_ID}",
        f"https://api.example.com/api/v1/me/m%65dia/avatar/{AVATAR_ID}?retry=1",
        "https://api.example.com/api/v1/me/media/avatar/not-a-uuid",
    ],
)
def test_profile_media_uploads_claim_a_photo_shard(worker_module, url):
    """A profile image is R2 I/O like any other, so it belongs on the photo shards."""
    module, _ = worker_module
    request = SimpleNamespace(method="PUT", url=url)
    assert module.photo_io_object_name(request) is not None


@pytest.mark.parametrize(
    ("method", "url"),
    [
        ("POST", f"https://api.example.com/api/v1/me/media/avatar/{AVATAR_ID}"),
        ("PUT", f"https://api.example.com/api/v1/me/media/avatar/{AVATAR_ID}/"),
        ("PUT", f"https://api.example.com/api/v1/me/media/banner/{AVATAR_ID}"),
        ("PUT", f"https://api.example.com/api/v1/me/media/avatar/{AVATAR_ID}%2Fextra"),
        ("PUT", "https://api.example.com/api/v1/me/media/avatar"),
        ("PATCH", "https://api.example.com/api/v1/me"),
        ("DELETE", "https://api.example.com/api/v1/me/media/avatar"),
    ],
)
def test_profile_routes_that_move_no_bytes_stay_off_the_photo_shards(worker_module, method, url):
    module, _ = worker_module
    request = SimpleNamespace(method=method, url=url)
    assert module.photo_io_object_name(request) is None


def test_profile_media_shards_per_image_not_per_slot(worker_module):
    """Two members changing a picture at once must not queue behind one shared object."""
    module, _ = worker_module
    mine = SimpleNamespace(
        method="PUT", url=f"https://api.example.com/api/v1/me/media/avatar/{AVATAR_ID}"
    )
    theirs = SimpleNamespace(
        method="PUT", url=f"https://api.example.com/api/v1/me/media/avatar/{PHOTO_ID}"
    )
    # The download travels the shared photo route, so it lands where the upload did.
    download = SimpleNamespace(
        method="GET", url=f"https://api.example.com/api/v1/photos/{AVATAR_ID}/content"
    )
    assert module.photo_io_object_name(mine) != module.photo_io_object_name(theirs)
    assert module.photo_io_object_name(mine) == module.photo_io_object_name(download)


async def test_worker_admits_the_profile_edit_and_image_upload_bodies(worker_module):
    """Regression guard for the 413-in-production shape, on the profile write routes.

    `body_bearing_api_request` matches exactly. A profile route left out of it would be
    treated as bodyless and its declared Content-Length rejected at the Worker boundary,
    while a local ASGI server -- which never runs this guard -- kept working.
    """
    module, asgi_calls = worker_module
    durable_calls = []
    names = []
    entrypoint = module.Default()
    entrypoint.env = SimpleNamespace(
        API_RUNTIME=FakeDurableNamespace("api-runtime-response", durable_calls, names),
        PHOTO_IO=FakeDurableNamespace("photo-io-response", durable_calls, names),
    )

    edit = SimpleNamespace(
        method="PATCH",
        url="https://api.example.com/api/v1/me",
        headers={"content-length": "256"},
    )
    assert await entrypoint.fetch(edit) == "api-runtime-response"

    upload = SimpleNamespace(
        method="PUT",
        url=f"https://api.example.com/api/v1/me/media/avatar/{AVATAR_ID}",
        headers={"content-length": "65536"},
    )
    assert await entrypoint.fetch(upload) == "photo-io-response"
    assert asgi_calls == []


async def test_worker_holds_profile_images_to_their_own_ceiling(worker_module):
    """A profile image is read on every screen naming its owner, so it stays small.

    The guard must not admit it at trip-media size just because both are multipart.
    """
    module, asgi_calls = worker_module
    max_profile_image_bytes = 2_000
    url = f"https://api.example.com/api/v1/me/media/avatar/{AVATAR_ID}"
    limit = module.body_limit_for_request(
        "PUT",
        f"/api/v1/me/media/avatar/{AVATAR_ID}",
        50_000,
        max_profile_image_bytes=max_profile_image_bytes,
    )
    assert limit < 50_000
    dispatched = []
    names = []
    entrypoint = module.Default()
    entrypoint.env = SimpleNamespace(
        APP_MAX_PHOTO_BYTES="50000",
        APP_MAX_VIDEO_BYTES="50000",
        APP_MAX_PROFILE_IMAGE_BYTES=str(max_profile_image_bytes),
        PHOTO_IO=FakeDurableNamespace("photo-io-response", dispatched, names),
    )

    exact = SimpleNamespace(method="PUT", url=url, headers={"content-length": str(limit)})
    assert await entrypoint.fetch(exact) == "photo-io-response"

    oversized = SimpleNamespace(method="PUT", url=url, headers={"content-length": str(limit + 1)})
    response = await entrypoint.fetch(oversized)
    assert response.status == 413
    assert response.body == '{"detail":"Request body too large"}'
    assert dispatched == [exact]
    assert asgi_calls == []


async def test_worker_keeps_profile_image_removal_bodyless(worker_module):
    """Clearing a picture carries no body, so none may be declared on that route."""
    module, asgi_calls = worker_module
    durable_calls = []
    names = []
    entrypoint = module.Default()
    entrypoint.env = SimpleNamespace(
        API_RUNTIME=FakeDurableNamespace("api-runtime-response", durable_calls, names)
    )
    url = "https://api.example.com/api/v1/me/media/avatar"

    empty_stream = SimpleNamespace(method="DELETE", url=url, headers={}, body=object())
    assert await entrypoint.fetch(empty_stream) == "api-runtime-response"

    declared = SimpleNamespace(method="DELETE", url=url, headers={"content-length": "1"})
    response = await entrypoint.fetch(declared)
    assert response.status == 413
    assert asgi_calls == []


@pytest.mark.parametrize(
    "url",
    [
        "https://api.example.com/api/v1/me/",
        "https://api.example.com/api/v1/me/media",
        "https://api.example.com/api/v1/members",
    ],
)
async def test_profile_edit_allowance_does_not_widen_to_neighbouring_paths(worker_module, url):
    module, asgi_calls = worker_module
    entrypoint = module.Default()
    entrypoint.env = SimpleNamespace()

    response = await entrypoint.fetch(
        SimpleNamespace(method="PATCH", url=url, headers={"content-length": "1"})
    )
    assert response.status == 413
    assert asgi_calls == []
