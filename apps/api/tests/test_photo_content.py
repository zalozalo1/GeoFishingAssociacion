from unittest.mock import AsyncMock
from uuid import uuid4

from conftest import login

from geofishing_api.routers.photos import etag_matches


def test_a_validator_is_read_the_way_the_specification_requires():
    assert etag_matches('"abc"', '"abc"')
    assert etag_matches('W/"abc"', '"abc"')
    assert etag_matches('"other", W/"abc"', '"abc"')
    assert etag_matches("*", '"abc"')
    assert not etag_matches('"other"', '"abc"')
    assert not etag_matches(None, '"abc"')
    assert not etag_matches("", '"abc"')


async def stored_photo(client) -> tuple[dict[str, str], str]:
    auth = await login(client, "admin@example.com", "AdminPassword123!")
    headers = {"Authorization": f"Bearer {auth['access_token']}"}
    trip_id, photo_id = uuid4(), uuid4()
    body = {
        "id": str(trip_id), "spot_name": "Rioni", "fishing_mode": "shore",
        "latitude": 42.1, "longitude": 42.0, "participants": [], "target_species": [],
        "equipment": "Rod", "baits": ["Corn"], "notes": None,
        "started_at": "2026-08-20T08:00:00Z", "finished_at": "2026-08-20T12:00:00Z",
    }
    assert (await client.post("/api/v1/trips", headers=headers, json=body)).status_code == 201
    assert (
        await client.put(
            f"/api/v1/trips/{trip_id}/photos/{photo_id}",
            headers=headers,
            files={"file": ("a.jpg", b"photo-bytes", "image/jpeg")},
        )
    ).status_code == 200
    return headers, str(photo_id)


async def test_a_client_that_already_holds_the_bytes_is_told_so_without_reading_them(context):
    client, services = context
    headers, photo_id = await stored_photo(client)

    first = await client.get(f"/api/v1/photos/{photo_id}/content", headers=headers)
    assert first.status_code == 200
    assert first.content == b"photo-bytes"
    etag = first.headers["etag"]
    assert etag and etag.startswith('"')
    # The storage key names the owner; publishing it in a response header would leak the
    # internal layout for nothing.
    assert "users/" not in etag

    reads = AsyncMock(wraps=services.photos.get)
    services.photos.get = reads
    revalidated = await client.get(
        f"/api/v1/photos/{photo_id}/content",
        headers={**headers, "If-None-Match": etag},
    )

    assert revalidated.status_code == 304
    assert revalidated.content == b""
    assert revalidated.headers["etag"] == etag
    # The whole point: the adapter hands back entire objects, so answering a revalidation
    # the long way would materialize the file inside the Worker only to throw it away.
    reads.assert_not_awaited()


async def test_a_stale_validator_still_gets_the_content(context):
    client, _ = context
    headers, photo_id = await stored_photo(client)

    response = await client.get(
        f"/api/v1/photos/{photo_id}/content",
        headers={**headers, "If-None-Match": '"not-the-current-entity"'},
    )

    assert response.status_code == 200
    assert response.content == b"photo-bytes"


async def test_revalidation_still_requires_the_caller_to_be_allowed_the_photo(context):
    client, _ = context
    headers, photo_id = await stored_photo(client)
    etag = (
        await client.get(f"/api/v1/photos/{photo_id}/content", headers=headers)
    ).headers["etag"]

    # A validator is not a capability: it is checked only after the same authorization the
    # full read performs, so presenting one cannot skip that.
    assert (
        await client.get(
            f"/api/v1/photos/{photo_id}/content", headers={"If-None-Match": etag}
        )
    ).status_code == 401


async def test_the_health_probe_does_not_query_once_per_request(context):
    client, services = context

    probes = AsyncMock(wraps=services.db.fetch_one)
    services.db.fetch_one = probes
    statuses = [(await client.get("/health")).status_code for _ in range(10)]

    assert statuses == [200] * 10
    # Unauthenticated and polled by orchestration, so it must not be a way to make the
    # database do work on demand.
    assert probes.await_count <= 1
