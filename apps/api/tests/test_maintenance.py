from datetime import timedelta
from unittest.mock import AsyncMock
from uuid import uuid4

from conftest import login

from geofishing_api import maintenance
from geofishing_api.time import isoformat, utc_now

ADMIN_ID = "00000000-0000-4000-8000-000000000001"


async def seed_token(services, *, jti: str, expires_at: str) -> None:
    await services.refresh_tokens.create(
        {
            "jti": jti,
            "family_id": f"family-{jti}",
            "user_id": ADMIN_ID,
            "token_hash": f"hash-{jti}",
            "issued_at": 0,
            "expires_at": expires_at,
            "created_at": isoformat(utc_now()),
        }
    )


async def seed_registration(services, *, email: str, expires_at: str) -> None:
    now = isoformat(utc_now())
    await services.registrations.upsert(
        {
            "email": email,
            "name": "Angler",
            "password_hash": "hash",
            "code_hash": "fingerprint",
            "expires_at": expires_at,
            "sent_at": now,
            "created_at": now,
        }
    )


async def test_sweep_removes_expired_tokens_and_abandoned_signups_only(context):
    _, services = context
    now = utc_now()

    await seed_token(services, jti="expired", expires_at=isoformat(now - timedelta(days=1)))
    await seed_token(services, jti="live", expires_at=isoformat(now + timedelta(days=1)))
    # A revoked token that has not expired is still evidence: it is what detects a replay
    # of the token it replaced, so only the clock may remove it.
    await seed_token(services, jti="revoked", expires_at=isoformat(now + timedelta(days=1)))
    await services.refresh_tokens.revoke("revoked", isoformat(now))

    await seed_registration(
        services, email="abandoned@example.com", expires_at=isoformat(now - timedelta(days=30))
    )
    # An expired code is not an abandoned signup: resend-verification reads this row to send
    # a fresh one, so it has to outlive the code by a long way.
    await seed_registration(
        services,
        email="expired-code@example.com",
        expires_at=isoformat(now - timedelta(minutes=20)),
    )
    await seed_registration(
        services, email="fresh@example.com", expires_at=isoformat(now + timedelta(minutes=10))
    )

    removed = await maintenance.sweep(services)
    assert removed["expired_tokens"] == 1
    assert removed["abandoned_registrations"] == 1

    remaining = await services.db.fetch_all("SELECT jti FROM refresh_tokens ORDER BY jti")
    assert [row["jti"] for row in remaining] == ["live", "revoked"]
    assert await services.registrations.get("abandoned@example.com") is None
    assert await services.registrations.get("expired-code@example.com") is not None
    assert await services.registrations.get("fresh@example.com") is not None


async def test_a_sweep_deletes_no_more_than_one_batch_at_a_time(context):
    _, services = context
    stale = isoformat(utc_now() - timedelta(days=1))
    for index in range(maintenance.EXPIRED_TOKEN_BATCH + 5):
        await seed_token(services, jti=f"expired-{index:04d}", expires_at=stale)

    # A table that has never been swept can hold far more rows than one request should
    # touch, so the pass is capped and the backlog is worked off across later passes.
    assert (await maintenance.sweep(services))["expired_tokens"] == maintenance.EXPIRED_TOKEN_BATCH
    assert (await maintenance.sweep(services))["expired_tokens"] == 5
    assert (await maintenance.sweep(services))["expired_tokens"] == 0


async def test_chat_attachment_retention_removes_private_bytes_after_metadata(context):
    _, services = context
    services.chats.purge_expired_attachments = AsyncMock(
        return_value=["users/member/chat-attachments/expired"]
    )
    services.chats.purge_retention = AsyncMock(return_value={"chat_audit": 0})
    services.photos.delete_many = AsyncMock()

    removed = await maintenance.purge_chat_retention(services)

    assert removed == {"chat_audit": 0, "chat_attachments": 1}
    services.photos.delete_many.assert_awaited_once_with(["users/member/chat-attachments/expired"])


async def test_a_failed_object_delete_is_recorded_and_retried_until_it_succeeds(context):
    _, services = context
    now = isoformat(utc_now())

    failing = AsyncMock(side_effect=RuntimeError("storage unavailable"))
    services.photos.delete_many = failing
    await maintenance.delete_or_defer(services, ["users/a/photos/1"], "deleted trip")

    # The request that orphaned the bytes still succeeded; what changed is that the key is
    # written down instead of only logged.
    pending = await services.cleanup.due(10)
    assert [row["storage_key"] for row in pending] == ["users/a/photos/1"]
    assert pending[0]["reason"] == "deleted trip"

    # Recording the same key again is not a second orphan.
    await services.cleanup.record(["users/a/photos/1"], "deleted trip", now)
    assert len(await services.cleanup.due(10)) == 1

    assert (await maintenance.sweep(services))["orphaned_objects"] == 0
    tried = await services.cleanup.due(10)
    assert int(tried[0]["attempts"]) == 1

    deleted: list[list[str]] = []

    async def succeed(keys: list[str]) -> None:
        deleted.append(list(keys))

    services.photos.delete_many = succeed
    assert (await maintenance.sweep(services))["orphaned_objects"] == 1
    assert deleted == [["users/a/photos/1"]]
    assert await services.cleanup.due(10) == []


async def test_a_deleted_trip_that_cannot_reach_storage_still_deletes(context):
    client, services = context
    auth = await login(client, "admin@example.com", "AdminPassword123!")
    headers = {"Authorization": f"Bearer {auth['access_token']}"}

    trip_id = uuid4()
    body = {
        "id": str(trip_id),
        "spot_name": "Rioni",
        "fishing_mode": "shore",
        "latitude": 42.1,
        "longitude": 42.0,
        "participants": [],
        "target_species": [],
        "equipment": "Rod",
        "baits": ["Corn"],
        "notes": None,
        "started_at": "2026-08-20T08:00:00Z",
        "finished_at": "2026-08-20T12:00:00Z",
    }
    assert (await client.post("/api/v1/trips", headers=headers, json=body)).status_code == 201
    photo_id = uuid4()
    assert (
        await client.put(
            f"/api/v1/trips/{trip_id}/photos/{photo_id}",
            headers=headers,
            files={"file": ("a.jpg", b"bytes", "image/jpeg")},
        )
    ).status_code == 200

    services.photos.delete_many = AsyncMock(side_effect=RuntimeError("storage unavailable"))
    removed = await client.delete(
        f"/api/v1/trips/{trip_id}?version=1&photo_count=1", headers=headers
    )
    # The database delete is the authoritative one and must not become ambiguous because
    # the bytes could not be reached.
    assert removed.status_code == 200
    assert (await client.get(f"/api/v1/trips/{trip_id}", headers=headers)).status_code == 404
    assert len(await services.cleanup.due(10)) == 1


async def test_the_sweep_runs_on_an_interval_and_never_fails_the_request(context):
    client, services = context
    maintenance._reset_schedule()

    passes = 0

    async def counting_purge(cutoff: str, limit: int) -> int:
        nonlocal passes
        passes += 1
        return 0

    services.refresh_tokens.purge_expired = counting_purge
    await maintenance.sweep_if_due(services)
    await maintenance.sweep_if_due(services)
    await maintenance.sweep_if_due(services)
    assert passes == 1

    # Housekeeping must never be the reason a member cannot sign in.
    maintenance._reset_schedule()
    services.refresh_tokens.purge_expired = AsyncMock(side_effect=RuntimeError("db down"))
    await maintenance.sweep_if_due(services)
    assert (
        await client.post(
            "/api/v1/auth/login",
            json={"email": "admin@example.com", "password": "AdminPassword123!"},
        )
    ).status_code == 200
