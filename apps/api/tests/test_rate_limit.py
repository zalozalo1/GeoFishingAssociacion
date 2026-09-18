from unittest.mock import AsyncMock

import pytest
from conftest import login, registered_user
from fastapi import HTTPException, Request

from geofishing_api import rate_limit
from geofishing_api.rate_limit import (
    LOGIN_PER_ACCOUNT,
    LOGIN_PER_ADDRESS,
    REGISTER_PER_ADDRESS,
    LocalBurstLimiter,
    RateLimit,
    bucket_key,
    client_identifier,
    enforce,
)


def request_with(headers: dict[str, str], client_host: str | None = "10.0.0.9") -> Request:
    scope = {
        "type": "http",
        "method": "POST",
        "path": "/api/v1/auth/login",
        "headers": [(key.lower().encode(), value.encode()) for key, value in headers.items()],
        "client": (client_host, 4444) if client_host else None,
    }
    return Request(scope)


def test_a_caller_is_identified_only_from_headers_it_cannot_forge():
    # Cloudflare overwrites this one, so on the Worker it is authoritative.
    assert client_identifier(
        request_with({"cf-connecting-ip": "203.0.113.7", "x-forwarded-for": "1.2.3.4"}), False
    ) == "203.0.113.7"

    # Anyone can send X-Forwarded-For, so it is ignored unless an operator has said a
    # trusted proxy sets it...
    assert client_identifier(request_with({"x-forwarded-for": "1.2.3.4"}), False) == "10.0.0.9"

    # ...and even then only its rightmost hop counts, because a client can prepend to it
    # and would otherwise mint a fresh identity for every request.
    assert client_identifier(
        request_with({"x-forwarded-for": "1.2.3.4, 198.51.100.2"}), True
    ) == "198.51.100.2"

    assert client_identifier(request_with({}, client_host=None), True) == "unknown"


def test_a_bucket_names_a_caller_without_recording_who_they_are():
    key = bucket_key("secret-key", LOGIN_PER_ADDRESS, "203.0.113.7")

    assert "203.0.113.7" not in key
    assert key.startswith("login-ip:")
    assert key == bucket_key("secret-key", LOGIN_PER_ADDRESS, "203.0.113.7")
    # Different caller, different budget, different secret: all distinct.
    assert key != bucket_key("secret-key", LOGIN_PER_ADDRESS, "203.0.113.8")
    assert key != bucket_key("secret-key", LOGIN_PER_ACCOUNT, "203.0.113.7")
    assert key != bucket_key("another-key", LOGIN_PER_ADDRESS, "203.0.113.7")


def test_the_local_map_guard_bounds_a_burst_without_database_state():
    now = [100.0]
    limiter = LocalBurstLimiter(3, 10, clock=lambda: now[0])

    for _ in range(3):
        limiter.enforce("member-a")
    with pytest.raises(HTTPException) as refused:
        limiter.enforce("member-a")
    assert refused.value.status_code == 429
    assert refused.value.headers["Retry-After"] == "10"

    # Budgets are independent and expire without a sweep table or a D1 write.
    limiter.enforce("member-b")
    now[0] += 10
    limiter.enforce("member-a")


async def test_the_spot_map_endpoint_applies_its_read_burst_guard(context):
    client, services = context
    auth = await login(client, "admin@example.com", "AdminPassword123!")
    headers = {"Authorization": f"Bearer {auth['access_token']}"}

    statuses = [
        (await client.get("/api/v1/spots/points", headers=headers)).status_code
        for _ in range(services.map_reads.limit + 1)
    ]
    assert statuses[:-1] == [200] * services.map_reads.limit
    assert statuses[-1] == 429


async def test_a_budget_admits_exactly_its_limit_then_refuses(context):
    _, services = context
    budget = RateLimit("probe", 3, 300)

    for _ in range(3):
        await enforce(services, budget, "caller")

    with pytest.raises(HTTPException) as refused:
        await enforce(services, budget, "caller")
    assert refused.value.status_code == 429
    assert refused.value.headers["Retry-After"] == "300"

    # The budget is per caller, so one exhausted identity does not affect anyone else.
    await enforce(services, budget, "somebody-else")


async def test_a_closed_window_starts_the_count_again(context):
    _, services = context
    budget = RateLimit("probe", 2, 300)
    await enforce(services, budget, "caller")
    await enforce(services, budget, "caller")

    # Walk the stored window back, as the clock crossing a boundary would.
    await services.db.execute("UPDATE rate_limits SET window_start = 0")
    await enforce(services, budget, "caller")

    # ...and the row was replaced in place rather than accumulating one row per window.
    rows = await services.db.fetch_all("SELECT bucket,hits FROM rate_limits")
    assert len(rows) == 1
    assert int(rows[0]["hits"]) == 1


async def test_a_broken_counter_never_locks_anyone_out(context):
    _, services = context
    services.rate_limits.hit = AsyncMock(side_effect=RuntimeError("counter unavailable"))

    # Failing open is deliberate: every endpoint guarded here needs the same database for
    # its real work, so a failure at this point is about to surface on its own merits.
    await enforce(services, RateLimit("probe", 1, 300), "caller")


async def test_login_refuses_before_it_reaches_the_password_hash(context):
    client, services = context
    await registered_user(services=services, client=client, email="member@example.com")
    verify = services.security.verify_password
    calls = 0

    def counting_verify(password_hash: str, password: str) -> bool:
        nonlocal calls
        calls += 1
        return verify(password_hash, password)

    services.security.verify_password = counting_verify

    # Both budgets guard this endpoint, so the tighter one is what a single source working
    # through one account's passwords actually meets.
    allowed = min(LOGIN_PER_ADDRESS.limit, LOGIN_PER_ACCOUNT.limit)
    statuses = [
        (
            await client.post(
                "/api/v1/auth/login",
                json={"email": "member@example.com", "password": "WrongPassword123!"},
            )
        ).status_code
        for _ in range(allowed + 3)
    ]

    assert statuses[:allowed] == [401] * allowed
    assert statuses[allowed:] == [429] * 3
    # Argon2id at 19 MiB is the most expensive thing this API does. A refused attempt must
    # not pay for it, or the limiter would be the attack rather than the defence.
    assert calls == allowed


async def test_registration_cannot_be_used_to_mail_an_address_without_limit(context):
    client, services = context

    statuses = [
        (
            await client.post(
                "/api/v1/auth/register",
                json={
                    "name": "Angler",
                    "email": f"target{index}@example.com",
                    "password": "StrongPassword123!",
                    "terms_accepted": True,
                },
            )
        ).status_code
        for index in range(REGISTER_PER_ADDRESS.limit + 2)
    ]

    # A different address every time, so the per-registration resend throttle cannot help:
    # only a budget held by the source bounds this.
    assert statuses[: REGISTER_PER_ADDRESS.limit] == [201] * REGISTER_PER_ADDRESS.limit
    assert statuses[REGISTER_PER_ADDRESS.limit :] == [429, 429]
    assert len(services.emails.messages) == REGISTER_PER_ADDRESS.limit


async def test_the_sweep_drops_counters_whose_window_has_long_closed(context):
    _, services = context
    await enforce(services, RateLimit("probe", 5, 300), "caller")
    await services.db.execute("UPDATE rate_limits SET window_start = 0")

    from geofishing_api.maintenance import sweep

    assert (await sweep(services))["stale_rate_limits"] == 1
    assert await services.db.fetch_all("SELECT bucket FROM rate_limits") == []


def test_every_declared_budget_is_positive():
    budgets = [
        value for value in vars(rate_limit).values() if isinstance(value, RateLimit)
    ]
    assert budgets
    for budget in budgets:
        assert budget.limit > 0 and budget.window_seconds > 0, budget
