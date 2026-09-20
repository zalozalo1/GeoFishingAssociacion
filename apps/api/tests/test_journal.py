import asyncio
from datetime import datetime
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from conftest import login

from geofishing_api.enums import UserRole, UserStatus
from geofishing_api.time import isoformat, utc_now

ADMIN_ID = "00000000-0000-4000-8000-000000000001"


def trip_body(
    trip_id,
    *,
    spot_name: str = "Tbilisi Sea",
    started_at: str = "2026-08-20T08:00:00Z",
    finished_at: str = "2026-08-20T12:00:00Z",
    latitude: float = 41.742,
    longitude: float = 44.847,
) -> dict:
    return {
        "id": str(trip_id),
        "spot_name": spot_name,
        "fishing_mode": "shore",
        "latitude": latitude,
        "longitude": longitude,
        "participants": [" Admin ", "Guest"],
        "target_species": ["Carp"],
        "equipment": " Feeder rod ",
        "baits": [" Corn ", "Maggot", "corn"],
        "water_temperature": 19.5,
        "air_temperature_c": 23.4,
        "wind_speed_kph": 8.2,
        "air_pressure_hpa": 1012.3,
        "weather_summary": "Clear",
        "weather_description": "  Calm morning  ",
        "weather_source": "Open-Meteo",
        "weather_observed_at": "2026-08-20T07:55:00+00:00",
        "catch_rating": 4,
        "catch_review": "  Productive session  ",
        "notes": "  Near the reeds  ",
        "started_at": started_at,
        "finished_at": finished_at,
    }


def update_body(created: dict, *, version: int, spot_name: str) -> dict:
    fields = {
        key: created[key]
        for key in trip_body(created["id"])
        if key != "id"
    }
    fields.update(version=version, spot_name=spot_name)
    return fields


async def auth_headers(client) -> dict[str, str]:
    auth = await login(client, "admin@example.com", "AdminPassword123!")
    return {"Authorization": f"Bearer {auth['access_token']}"}


async def create_active_user(services) -> tuple[str, dict[str, str]]:
    user_id = str(uuid4())
    admin = await services.users.get(ADMIN_ID)
    now = isoformat(utc_now())
    await services.users.create(
        {
            "id": user_id,
            "name": "Other Angler",
            "email": f"{user_id}@example.com",
            "password_hash": admin["password_hash"],
            "status": UserStatus.ACTIVE,
            "role": UserRole.USER,
            "email_verified_at": now,
            "created_at": now,
            "updated_at": now,
        }
    )
    token, _ = services.security.create_access_token(user_id, UserRole.USER)
    return user_id, {"Authorization": f"Bearer {token}"}


async def test_trip_crud_overview_cursor_points_and_ownership(context):
    client, services = context
    headers = await auth_headers(client)

    assert (await client.get("/api/v1/trips")).status_code == 401
    empty = await client.get("/api/v1/journal/overview", headers=headers)
    assert empty.status_code == 200
    assert empty.json() == {"total_trips": 0, "recent_trip": None}

    trip_ids = [uuid4(), uuid4(), uuid4()]
    created = []
    for trip_id, name, started_at in (
        (trip_ids[0], "Oldest", "2026-08-18T08:00:00Z"),
        (trip_ids[1], "Middle", "2026-08-19T08:00:00Z"),
        (trip_ids[2], "Newest", "2026-08-20T08:00:00Z"),
    ):
        response = await client.post(
            "/api/v1/trips",
            headers=headers,
            json=trip_body(trip_id, spot_name=name, started_at=started_at),
        )
        assert response.status_code == 201, response.text
        created.append(response.json())

    oldest = created[0]
    assert oldest["id"] == str(trip_ids[0])
    assert oldest["user_id"] == ADMIN_ID
    assert oldest["participants"] == ["Admin", "Guest"]
    assert oldest["equipment"] == "Feeder rod"
    assert oldest["weather_description"] == "Calm morning"
    assert oldest["catch_review"] == "Productive session"
    assert oldest["notes"] == "Near the reeds"
    assert oldest["version"] == 1
    assert oldest["photo_count"] == 0
    assert oldest["cover_photo_id"] is None
    assert datetime.fromisoformat(oldest["updated_at"].replace("Z", "+00:00")).tzinfo

    retry = await client.post(
        "/api/v1/trips",
        headers=headers,
        json=trip_body(trip_ids[0], spot_name="Oldest", started_at="2026-08-18T08:00:00Z"),
    )
    assert retry.status_code == 201
    assert retry.json()["spot_name"] == "Oldest"
    assert retry.json()["version"] == 1

    mismatched_retry = await client.post(
        "/api/v1/trips",
        headers=headers,
        json=trip_body(
            trip_ids[0],
            spot_name="A retry must not pretend this was saved",
            started_at="2026-08-18T08:00:00Z",
        ),
    )
    assert mismatched_retry.status_code == 409
    assert "different data" in mismatched_retry.json()["detail"]

    first_page = await client.get("/api/v1/trips?limit=2", headers=headers)
    assert first_page.status_code == 200
    first_json = first_page.json()
    assert [item["spot_name"] for item in first_json["items"]] == ["Newest", "Middle"]
    assert first_json["next_cursor"]
    second_page = await client.get(
        "/api/v1/trips",
        headers=headers,
        params={"limit": 2, "cursor": first_json["next_cursor"]},
    )
    assert second_page.status_code == 200
    assert [item["spot_name"] for item in second_page.json()["items"]] == ["Oldest"]
    assert second_page.json()["next_cursor"] is None
    assert (await client.get("/api/v1/trips?limit=51", headers=headers)).status_code == 422
    assert (
        await client.get("/api/v1/trips?cursor=not-a-cursor", headers=headers)
    ).status_code == 400

    points = (await client.get("/api/v1/trips/points", headers=headers)).json()["items"]
    assert [point["spot_name"] for point in points] == ["Newest", "Middle", "Oldest"]
    assert set(points[0]) == {
        "id",
        "author",
        "spot_name",
        "latitude",
        "longitude",
        "started_at",
        "is_own",
    }
    assert points[0]["is_own"] is True

    overview = (await client.get("/api/v1/journal/overview", headers=headers)).json()
    assert overview["total_trips"] == 3
    assert overview["recent_trip"]["id"] == str(trip_ids[2])

    batch_spy = AsyncMock(wraps=services.db.batch)
    services.db.batch = batch_spy
    updated = await client.put(
        f"/api/v1/trips/{trip_ids[0]}",
        headers=headers,
        json=update_body(oldest, version=1, spot_name="Updated"),
    )
    assert updated.status_code == 200, updated.text
    assert updated.json()["spot_name"] == "Updated"
    assert updated.json()["version"] == 2
    # A changed location creates a distinct canonical spot and cleans it up if the guarded
    # trip write loses a race. Creation, update, cleanup and both read-backs stay in one
    # bounded D1 batch.
    assert len(batch_spy.await_args.args[0]) == 5

    stale = await client.put(
        f"/api/v1/trips/{trip_ids[0]}",
        headers=headers,
        json=update_body(oldest, version=1, spot_name="Stale"),
    )
    assert stale.status_code == 409
    assert "current version is 2" in stale.json()["detail"]

    detail = await client.get(f"/api/v1/trips/{trip_ids[0]}", headers=headers)
    assert detail.status_code == 200
    assert detail.json()["trip"]["spot_name"] == "Updated"
    assert detail.json()["photos"] == []

    other_id, other_headers = await create_active_user(services)
    # The journal is shared: another member reads the whole feed, including this trip.
    shared_feed = await client.get("/api/v1/trips", headers=other_headers)
    assert shared_feed.status_code == 200
    assert {item["id"] for item in shared_feed.json()["items"]} == {str(t) for t in trip_ids}
    assert shared_feed.json()["items"][0]["author"] == {
        "id": ADMIN_ID, "name": "Admin", "avatar_media_id": None, "avatar_version": None,
    }

    # `author=me` narrows the same endpoint back to the caller, which is what the
    # journal screen's "Mine" view requests. The other member has written nothing.
    assert (
        await client.get("/api/v1/trips?author=me", headers=other_headers)
    ).json()["items"] == []
    mine = await client.get("/api/v1/trips?author=me", headers=headers)
    assert {item["id"] for item in mine.json()["items"]} == {str(t) for t in trip_ids}
    assert (
        await client.get(f"/api/v1/trips?author={ADMIN_ID}", headers=other_headers)
    ).json()["items"][0]["author"]["id"] == ADMIN_ID
    assert (
        await client.get("/api/v1/trips?author=not-a-member", headers=other_headers)
    ).status_code == 400

    visible = await client.get(f"/api/v1/trips/{trip_ids[0]}", headers=other_headers)
    assert visible.status_code == 200
    assert visible.json()["trip"]["author"]["name"] == "Admin"

    # Reading is public; writing is not. A trip the caller can see but does not own is
    # forbidden rather than missing -- 404 would claim a visible trip does not exist.
    assert (
        await client.put(
            f"/api/v1/trips/{trip_ids[0]}",
            headers=other_headers,
            json=update_body(oldest, version=2, spot_name="Not mine"),
        )
    ).status_code == 403
    assert (
        await client.delete(
            f"/api/v1/trips/{trip_ids[0]}?version=2&photo_count=0", headers=other_headers
        )
    ).status_code == 403
    assert (
        await client.post(
            "/api/v1/trips",
            headers=other_headers,
            json=trip_body(trip_ids[0], spot_name="Collision"),
        )
    ).status_code == 409

    # Suspending an author withdraws their trips from every shared surface.
    await services.users.transition_status(
        ADMIN_ID, UserStatus.ACTIVE, UserStatus.SUSPENDED, isoformat(utc_now())
    )
    assert (await client.get("/api/v1/trips", headers=other_headers)).json()["items"] == []
    assert (
        await client.get(f"/api/v1/trips/{trip_ids[0]}", headers=other_headers)
    ).status_code == 404
    assert (await client.get("/api/v1/trips/points", headers=other_headers)).json()["items"] == []
    await services.users.transition_status(
        ADMIN_ID, UserStatus.SUSPENDED, UserStatus.ACTIVE, isoformat(utc_now())
    )
    assert len((await client.get("/api/v1/trips", headers=other_headers)).json()["items"]) == 3
    assert other_id != ADMIN_ID

    stale_delete = await client.delete(
        f"/api/v1/trips/{trip_ids[0]}?version=1&photo_count=0", headers=headers
    )
    assert stale_delete.status_code == 409
    batch_spy.reset_mock()
    deleted = await client.delete(
        f"/api/v1/trips/{trip_ids[0]}?version=2&photo_count=0", headers=headers
    )
    assert deleted.status_code == 200, deleted.text
    assert deleted.json() == {"trip_id": str(trip_ids[0])}
    # Summary, storage keys, delete, and the same authorship probe.
    assert len(batch_spy.await_args.args[0]) == 4
    assert await services.db.fetch_one("SELECT 1 FROM trips WHERE id=?", (str(trip_ids[0]),)) is None


async def test_a_written_trip_must_have_an_end_but_legacy_rows_stay_readable(context):
    """A trip is logged after it is fished, so `finished_at` is part of writing one.

    The optional end time was the live-session marker for "still on the water". Rows the
    retired flow wrote can still hold NULL, so reads stay permissive while writes do not.
    """
    client, services = context
    headers = await auth_headers(client)

    open_ended = trip_body(uuid4())
    open_ended["finished_at"] = None
    assert (
        await client.post("/api/v1/trips", headers=headers, json=open_ended)
    ).status_code == 422
    del open_ended["finished_at"]
    assert (
        await client.post("/api/v1/trips", headers=headers, json=open_ended)
    ).status_code == 422

    legacy_id = uuid4()
    assert (
        await client.post("/api/v1/trips", headers=headers, json=trip_body(legacy_id))
    ).status_code == 201
    await services.db.execute(
        "UPDATE trips SET finished_at=NULL WHERE id=?", (str(legacy_id),)
    )

    detail = await client.get(f"/api/v1/trips/{legacy_id}", headers=headers)
    assert detail.status_code == 200, detail.text
    assert detail.json()["trip"]["finished_at"] is None
    feed = await client.get("/api/v1/trips", headers=headers)
    assert feed.status_code == 200
    assert feed.json()["items"][0]["finished_at"] is None

    # Saving such a trip must close it. Echoing the NULL straight back is refused, which is
    # why the mobile mapper falls back to `started_at` when the stored end time is missing.
    legacy_trip = detail.json()["trip"]
    unchanged = update_body(legacy_trip, version=1, spot_name="Still open")
    assert (
        await client.put(f"/api/v1/trips/{legacy_id}", headers=headers, json=unchanged)
    ).status_code == 422

    closed = update_body(legacy_trip, version=1, spot_name="Now closed")
    closed["finished_at"] = legacy_trip["started_at"]
    repaired = await client.put(f"/api/v1/trips/{legacy_id}", headers=headers, json=closed)
    assert repaired.status_code == 200, repaired.text
    assert repaired.json()["finished_at"] == legacy_trip["started_at"]


async def test_detail_immutable_photo_and_cascade_cleanup(context):
    client, services = context
    headers = await auth_headers(client)
    trip_id, second_trip_id, photo_id = uuid4(), uuid4(), uuid4()
    created = await client.post("/api/v1/trips", headers=headers, json=trip_body(trip_id))
    assert created.status_code == 201
    await client.post(
        "/api/v1/trips",
        headers=headers,
        json=trip_body(second_trip_id, spot_name="Second trip"),
    )

    recorded_at = "2026-08-20T09:00:00.000Z"
    missing_parent = await client.put(
        f"/api/v1/trips/{uuid4()}/photos/{uuid4()}",
        headers=headers,
        files={"file": ("catch.jpg", b"photo", "image/jpeg")},
    )
    assert missing_parent.status_code == 404
    unsupported = await client.put(
        f"/api/v1/trips/{trip_id}/photos/{uuid4()}",
        headers=headers,
        files={"file": ("catch.gif", b"gif", "image/gif")},
    )
    assert unsupported.status_code == 415

    storage_put = AsyncMock(wraps=services.photos.put)
    services.photos.put = storage_put
    uploaded = await client.put(
        f"/api/v1/trips/{trip_id}/photos/{photo_id}",
        headers=headers,
        data={"captured_at": recorded_at},
        files={"file": ("catch.jpg", b"original-photo", "image/jpeg")},
    )
    assert uploaded.status_code == 200, uploaded.text
    uploaded_json = uploaded.json()
    assert uploaded_json["id"] == str(photo_id)
    assert uploaded_json["trip_id"] == str(trip_id)
    assert uploaded_json["content_type"] == "image/jpeg"
    assert uploaded_json["byte_size"] == len(b"original-photo")
    assert uploaded_json["version"] == 1
    assert storage_put.await_count == 1

    retry = await client.put(
        f"/api/v1/trips/{trip_id}/photos/{photo_id}",
        headers=headers,
        data={"captured_at": "2026-08-21T10:00:00Z"},
        files={"file": ("replacement.png", b"replacement", "image/png")},
    )
    assert retry.status_code == 200
    assert retry.json() == uploaded_json
    assert storage_put.await_count == 1

    collision = await client.put(
        f"/api/v1/trips/{second_trip_id}/photos/{photo_id}",
        headers=headers,
        files={"file": ("other.jpg", b"other", "image/jpeg")},
    )
    assert collision.status_code == 409
    assert storage_put.await_count == 1

    downloaded = await client.get(f"/api/v1/photos/{photo_id}/content", headers=headers)
    assert downloaded.status_code == 200
    assert downloaded.content == b"original-photo"
    assert downloaded.headers["content-type"] == "image/jpeg"
    assert downloaded.headers["content-length"] == str(len(b"original-photo"))
    assert downloaded.headers["cache-control"] == "private, max-age=31536000, immutable"

    # Trip photos follow the trip: any active member can read them, and the response
    # stays privately cached because it is served per-viewer against a bearer token.
    _, other_headers = await create_active_user(services)
    shared_photo = await client.get(
        f"/api/v1/photos/{photo_id}/content", headers=other_headers
    )
    assert shared_photo.status_code == 200
    assert shared_photo.content == b"original-photo"
    assert shared_photo.headers["cache-control"] == "private, max-age=31536000, immutable"
    assert (
        await client.get(f"/api/v1/photos/{uuid4()}/content", headers=other_headers)
    ).status_code == 404

    detail = await client.get(f"/api/v1/trips/{trip_id}", headers=headers)
    assert detail.status_code == 200, detail.text
    detail_json = detail.json()
    assert detail_json["trip"]["photo_count"] == 1
    assert detail_json["trip"]["cover_photo_id"] == str(photo_id)
    assert detail_json["photos"] == [uploaded_json]

    stored_row = await services.db.fetch_one(
        "SELECT storage_key FROM photos WHERE id=?", (str(photo_id),)
    )
    storage_key = stored_row["storage_key"]
    storage_delete_many = AsyncMock(wraps=services.photos.delete_many)
    services.photos.delete_many = storage_delete_many
    stale_aggregate = await client.delete(
        f"/api/v1/trips/{trip_id}?version=1&photo_count=0", headers=headers
    )
    assert stale_aggregate.status_code == 409
    assert "photo count 1" in stale_aggregate.json()["detail"]
    assert await services.photos.get(storage_key) is not None

    deleted = await client.delete(
        f"/api/v1/trips/{trip_id}?version=1&photo_count=1", headers=headers
    )
    assert deleted.status_code == 200, deleted.text
    assert deleted.json() == {"trip_id": str(trip_id)}
    storage_delete_many.assert_awaited_once_with([storage_key])
    assert await services.photos.get(storage_key) is None
    assert await services.db.fetch_one("SELECT 1 FROM trips WHERE id=?", (str(trip_id),)) is None
    assert await services.db.fetch_one("SELECT 1 FROM photos WHERE id=?", (str(photo_id),)) is None


async def test_photo_content_requires_a_live_parent_trip(context):
    client, services = context
    headers = await auth_headers(client)
    trip_id, photo_id = uuid4(), uuid4()
    assert (
        await client.post("/api/v1/trips", headers=headers, json=trip_body(trip_id))
    ).status_code == 201
    uploaded = await client.put(
        f"/api/v1/trips/{trip_id}/photos/{photo_id}",
        headers=headers,
        files={"file": ("legacy.jpg", b"legacy-photo", "image/jpeg")},
    )
    assert uploaded.status_code == 200, uploaded.text

    # Old sync clients could soft-delete a trip without marking its children. Direct
    # media authorization must still follow the aggregate's live/deleted boundary.
    await services.db.execute(
        "UPDATE trips SET deleted_at=?,updated_at=? WHERE id=?",
        (isoformat(utc_now()), isoformat(utc_now()), str(trip_id)),
    )

    assert (
        await client.get(f"/api/v1/photos/{photo_id}/content", headers=headers)
    ).status_code == 404


async def test_setup_photo_stays_out_of_the_story_gallery_and_feed_cover(context):
    client, _services = context
    headers = await auth_headers(client)
    trip_id, setup_id, gallery_id = uuid4(), uuid4(), uuid4()
    assert (
        await client.post("/api/v1/trips", headers=headers, json=trip_body(trip_id))
    ).status_code == 201

    setup = await client.put(
        f"/api/v1/trips/{trip_id}/photos/{setup_id}",
        headers=headers,
        data={"purpose": "setup"},
        files={"file": ("rig.jpg", b"setup-reference", "image/jpeg")},
    )
    assert setup.status_code == 200, setup.text
    assert setup.json()["purpose"] == "setup"

    setup_only = (await client.get(f"/api/v1/trips/{trip_id}", headers=headers)).json()
    assert setup_only["trip"]["photo_count"] == 1
    assert setup_only["trip"]["gallery_media_count"] == 0
    assert setup_only["trip"]["cover_photo_id"] is None
    assert setup_only["photos"][0]["purpose"] == "setup"

    gallery = await client.put(
        f"/api/v1/trips/{trip_id}/photos/{gallery_id}",
        headers=headers,
        files={"file": ("catch.jpg", b"story-photo", "image/jpeg")},
    )
    assert gallery.status_code == 200, gallery.text
    assert gallery.json()["purpose"] == "gallery"

    mixed = (await client.get(f"/api/v1/trips/{trip_id}", headers=headers)).json()
    assert mixed["trip"]["photo_count"] == 2
    assert mixed["trip"]["gallery_media_count"] == 1
    assert mixed["trip"]["cover_photo_id"] == str(gallery_id)
    assert {photo["purpose"] for photo in mixed["photos"]} == {"gallery", "setup"}

    feed_trip = (await client.get("/api/v1/trips", headers=headers)).json()["items"][0]
    assert feed_trip["gallery_media_count"] == 1
    assert feed_trip["cover_photo_id"] == str(gallery_id)


async def test_delete_is_authoritative_when_object_cleanup_fails(context):
    client, services = context
    headers = await auth_headers(client)
    trip_id, photo_id = uuid4(), uuid4()
    assert (
        await client.post("/api/v1/trips", headers=headers, json=trip_body(trip_id))
    ).status_code == 201
    assert (
        await client.put(
            f"/api/v1/trips/{trip_id}/photos/{photo_id}",
            headers=headers,
            files={"file": ("catch.webp", b"orphan-on-purpose", "image/webp")},
        )
    ).status_code == 200

    services.photos.delete_many = AsyncMock(side_effect=RuntimeError("R2 unavailable"))
    response = await client.delete(
        f"/api/v1/trips/{trip_id}?version=1&photo_count=1", headers=headers
    )
    assert response.status_code == 200
    assert response.json() == {"trip_id": str(trip_id)}
    assert await services.db.fetch_one("SELECT 1 FROM trips WHERE id=?", (str(trip_id),)) is None
    assert await services.db.fetch_one("SELECT 1 FROM photos WHERE id=?", (str(photo_id),)) is None


async def test_concurrent_first_photo_put_keeps_winner_and_removes_loser(context):
    client, services = context
    headers = await auth_headers(client)
    trip_id, photo_id = uuid4(), uuid4()
    assert (
        await client.post("/api/v1/trips", headers=headers, json=trip_body(trip_id))
    ).status_code == 201

    original_put = services.photos.put
    original_delete = services.photos.delete
    attempts: dict[str, tuple[bytes, str]] = {}

    async def tracked_put(key: str, body: bytes, content_type: str) -> None:
        attempts[key] = (body, content_type)
        await original_put(key, body, content_type)

    storage_put = AsyncMock(side_effect=tracked_put)
    storage_delete = AsyncMock(wraps=original_delete)
    services.photos.put = storage_put
    services.photos.delete = storage_delete

    original_save = services.journal.save_photo
    both_attempts_uploaded = asyncio.Event()
    arrived = 0

    async def gated_save(**kwargs):
        nonlocal arrived
        arrived += 1
        if arrived == 2:
            both_attempts_uploaded.set()
        await asyncio.wait_for(both_attempts_uploaded.wait(), timeout=2)
        return await original_save(**kwargs)

    services.journal.save_photo = gated_save
    route = f"/api/v1/trips/{trip_id}/photos/{photo_id}"
    first, second = await asyncio.gather(
        client.put(
            route,
            headers=headers,
            files={"file": ("first.jpg", b"first-candidate", "image/jpeg")},
        ),
        client.put(
            route,
            headers=headers,
            files={"file": ("second.png", b"second", "image/png")},
        ),
    )
    assert first.status_code == second.status_code == 200
    assert first.json() == second.json()
    assert storage_put.await_count == 2
    assert len(attempts) == 2

    winner = await services.db.fetch_one(
        "SELECT storage_key,content_type,byte_size FROM photos WHERE id=?", (str(photo_id),)
    )
    winner_key = winner["storage_key"]
    assert winner_key in attempts
    assert winner_key.startswith(f"users/{ADMIN_ID}/photos/")
    assert winner_key != f"users/{ADMIN_ID}/photos/{photo_id}"
    assert attempts[winner_key][1] == winner["content_type"]
    assert len(attempts[winner_key][0]) == winner["byte_size"]
    winner_object = await services.photos.get(winner_key)
    assert winner_object is not None
    assert winner_object.body == attempts[winner_key][0]

    losing_keys = set(attempts) - {winner_key}
    assert len(losing_keys) == 1
    losing_key = losing_keys.pop()
    storage_delete.assert_awaited_once_with(losing_key)
    assert await services.photos.get(losing_key) is None

    retry = await client.put(
        route,
        headers=headers,
        files={"file": ("retry.webp", b"must-not-be-written", "image/webp")},
    )
    assert retry.status_code == 200
    assert retry.json() == first.json()
    assert storage_put.await_count == 2
    assert storage_delete.await_count == 1


async def test_photo_limit_atomically_accepts_eighth_and_cleans_racing_ninth(context):
    client, services = context
    headers = await auth_headers(client)
    trip_id = uuid4()
    assert (
        await client.post("/api/v1/trips", headers=headers, json=trip_body(trip_id))
    ).status_code == 201

    original_put = services.photos.put
    original_delete = services.photos.delete
    storage_put = AsyncMock(wraps=original_put)
    storage_delete = AsyncMock(wraps=original_delete)
    services.photos.put = storage_put
    services.photos.delete = storage_delete

    accepted_ids = []
    for index in range(7):
        photo_id = uuid4()
        response = await client.put(
            f"/api/v1/trips/{trip_id}/photos/{photo_id}",
            headers=headers,
            files={"file": (f"photo-{index}.jpg", f"photo-{index}".encode(), "image/jpeg")},
        )
        assert response.status_code == 200, response.text
        accepted_ids.append(photo_id)

    original_save = services.journal.save_photo
    both_attempts_uploaded = asyncio.Event()
    arrived = 0

    async def gated_save(**kwargs):
        nonlocal arrived
        arrived += 1
        if arrived == 2:
            both_attempts_uploaded.set()
        await asyncio.wait_for(both_attempts_uploaded.wait(), timeout=2)
        return await original_save(**kwargs)

    services.journal.save_photo = gated_save
    final_candidates = [uuid4(), uuid4()]
    responses = await asyncio.gather(
        *(
            client.put(
                f"/api/v1/trips/{trip_id}/photos/{photo_id}",
                headers=headers,
                files={"file": (f"{photo_id}.png", str(photo_id).encode(), "image/png")},
            )
            for photo_id in final_candidates
        )
    )
    assert sorted(response.status_code for response in responses) == [200, 409]
    rejected = next(response for response in responses if response.status_code == 409)
    assert rejected.json()["detail"] == "Trip already has the maximum of 8 photos"
    winner_response = next(response for response in responses if response.status_code == 200)
    accepted_ids.append(winner_response.json()["id"])

    rows = await services.db.fetch_all(
        "SELECT id,storage_key FROM photos WHERE trip_id=? AND storage_key IS NOT NULL",
        (str(trip_id),),
    )
    assert len(rows) == 8
    assert {row["id"] for row in rows} == {str(photo_id) for photo_id in accepted_ids}
    stored_keys = {row["storage_key"] for row in rows}
    attempted_keys = {call.args[0] for call in storage_put.await_args_list}
    assert len(attempted_keys) == 9
    losing_keys = attempted_keys - stored_keys
    assert len(losing_keys) == 1
    losing_key = losing_keys.pop()
    storage_delete.assert_awaited_once_with(losing_key)
    assert await services.photos.get(losing_key) is None
    for key in stored_keys:
        assert await services.photos.get(key) is not None

    put_count = storage_put.await_count
    delete_count = storage_delete.await_count
    ninth_after_full = await client.put(
        f"/api/v1/trips/{trip_id}/photos/{uuid4()}",
        headers=headers,
        files={"file": ("ninth.jpg", b"must-not-reach-r2", "image/jpeg")},
    )
    assert ninth_after_full.status_code == 409
    assert storage_put.await_count == put_count
    assert storage_delete.await_count == delete_count

    immutable_retry = await client.put(
        f"/api/v1/trips/{trip_id}/photos/{accepted_ids[0]}",
        headers=headers,
        files={"file": ("retry.jpg", b"must-also-not-reach-r2", "image/jpeg")},
    )
    assert immutable_retry.status_code == 200
    assert storage_put.await_count == put_count
    assert storage_delete.await_count == delete_count


async def test_ambiguous_photo_persistence_failure_preserves_committed_object(context):
    client, services = context
    headers = await auth_headers(client)
    trip_id, photo_id = uuid4(), uuid4()
    assert (
        await client.post("/api/v1/trips", headers=headers, json=trip_body(trip_id))
    ).status_code == 201

    storage_put = AsyncMock(wraps=services.photos.put)
    storage_delete = AsyncMock(wraps=services.photos.delete)
    services.photos.put = storage_put
    services.photos.delete = storage_delete
    original_save = services.journal.save_photo

    async def commit_then_lose_response(**kwargs):
        await original_save(**kwargs)
        raise RuntimeError("D1 response lost after commit")

    services.journal.save_photo = commit_then_lose_response
    route = f"/api/v1/trips/{trip_id}/photos/{photo_id}"
    with pytest.raises(RuntimeError, match="response lost after commit"):
        await client.put(
            route,
            headers=headers,
            files={"file": ("catch.jpg", b"committed-photo", "image/jpeg")},
        )

    row = await services.db.fetch_one(
        "SELECT storage_key FROM photos WHERE id=?", (str(photo_id),)
    )
    assert row is not None
    stored = await services.photos.get(row["storage_key"])
    assert stored is not None
    assert stored.body == b"committed-photo"
    assert storage_put.await_count == 1
    storage_delete.assert_not_awaited()

    retry = await client.put(
        route,
        headers=headers,
        files={"file": ("retry.png", b"different", "image/png")},
    )
    assert retry.status_code == 200
    assert retry.json()["content_type"] == "image/jpeg"
    assert storage_put.await_count == 1
    storage_delete.assert_not_awaited()


def test_journal_openapi_contract_and_legacy_sync_absence():
    from geofishing_api.main import create_app

    schema = create_app(local_runtime=False).openapi()
    paths = schema["paths"]
    assert "/api/v1/sync" not in paths
    assert {
        "/api/v1/journal/overview",
        "/api/v1/trips",
        "/api/v1/trips/points",
        "/api/v1/trips/{trip_id}",
        "/api/v1/trips/{trip_id}/photos/{photo_id}",
        "/api/v1/photos/{photo_id}/content",
    } <= set(paths)
    assert set(paths["/api/v1/trips"]) >= {"get", "post"}
    assert set(paths["/api/v1/trips/{trip_id}"]) >= {"get", "put", "delete"}
    assert "id" in schema["components"]["schemas"]["TripCreateRequest"]["required"]
    assert "version" in schema["components"]["schemas"]["TripUpdateRequest"]["required"]


class _CascadeDeleteDb:
    """Stub D1: reports SQLite's total change count, which includes cascaded rows."""

    def __init__(self, cascaded: int) -> None:
        self.cascaded = cascaded

    async def batch(self, statements):
        from geofishing_api.db.base import QueryResult

        return [
            QueryResult(rows=[{"version": 1, "photo_count": 2}]),
            QueryResult(rows=[{"storage_key": "users/u/photos/a"}]),
            # 1 trip row + however many dependents cascaded.
            QueryResult(rows_affected=1 + self.cascaded),
        ]


@pytest.mark.parametrize("cascaded", [0, 1, 2, 7])
async def test_delete_accepts_cascaded_change_counts(cascaded):
    """D1 counts ON DELETE CASCADE rows in meta.changes.

    Requiring exactly one changed row made every trip holding a photo, comment or
    reaction report 409 after the delete had already committed, which also skipped
    R2 cleanup. Any positive count means the guarded predicate matched.
    """
    from geofishing_api.repositories import JournalRepository

    repository = JournalRepository(_CascadeDeleteDb(cascaded))
    outcome, result, keys = await repository.delete_trip("trip-1", "user-1", 1, 2)

    assert outcome == "deleted"
    assert result["trip_id"] == "trip-1"
    assert keys == ["users/u/photos/a"]


async def test_delete_still_conflicts_when_predicate_matches_nothing():
    from geofishing_api.repositories import JournalRepository

    repository = JournalRepository(_CascadeDeleteDb(-1))  # 1 + (-1) == 0 rows changed
    outcome, result, keys = await repository.delete_trip("trip-1", "user-1", 1, 2)

    assert outcome == "conflict"
    assert keys == []


async def test_multiple_baits_round_trip_and_legacy_single_bait_is_understood(context):
    client, _ = context
    headers = await auth_headers(client)
    trip_id = uuid4()

    created = await client.post("/api/v1/trips", headers=headers, json=trip_body(trip_id))
    assert created.status_code == 201, created.text
    # Blank entries are dropped and repeats collapse case-insensitively, in first-seen order.
    assert created.json()["baits"] == ["Corn", "Maggot"]
    # The retired singular spelling still renders for a client that has not been updated.
    assert created.json()["bait"] == "Corn, Maggot"

    legacy_id = uuid4()
    legacy = trip_body(legacy_id)
    legacy.pop("baits")
    legacy["bait"] = "Worm, Sweet corn"
    written = await client.post("/api/v1/trips", headers=headers, json=legacy)
    assert written.status_code == 201, written.text
    assert written.json()["baits"] == ["Worm", "Sweet corn"]

    blank = trip_body(uuid4())
    blank["baits"] = ["  ", ""]
    assert (
        await client.post("/api/v1/trips", headers=headers, json=blank)
    ).status_code == 422
    too_many = trip_body(uuid4())
    too_many["baits"] = [f"Bait {index}" for index in range(9)]
    assert (
        await client.post("/api/v1/trips", headers=headers, json=too_many)
    ).status_code == 422


async def test_tagged_members_are_snapshot_from_the_directory_not_the_request(context):
    client, services = context
    headers = await auth_headers(client)
    companion_id, companion_headers = await create_active_user(services)

    directory = await client.get("/api/v1/members", headers=companion_headers)
    assert directory.status_code == 200
    # The caller never appears in their own companion list; every other active member does.
    assert directory.json()["items"] == [
        {"id": ADMIN_ID, "name": "Admin", "avatar_media_id": None, "avatar_version": None}
    ]
    companion_entry = {
        "id": companion_id, "name": "Other Angler",
        "avatar_media_id": None, "avatar_version": None,
    }
    assert (await client.get("/api/v1/members", headers=headers)).json()["items"] == [
        companion_entry
    ]
    assert (
        await client.get("/api/v1/members?q=other", headers=headers)
    ).json()["items"] == [companion_entry]
    # A typed wildcard is searched for literally rather than matching every member.
    assert (await client.get("/api/v1/members?q=%25", headers=headers)).json()["items"] == []
    assert (await client.get("/api/v1/members?limit=0", headers=headers)).status_code == 422
    assert (await client.get("/api/v1/members")).status_code == 401

    profile = await client.get(f"/api/v1/members/{companion_id}", headers=headers)
    assert profile.status_code == 200
    assert profile.json() == {
        "id": companion_id,
        "name": "Other Angler",
        "bio": "",
        "avatar_media_id": None,
        "avatar_updated_at": None,
        "cover_media_id": None,
        "cover_updated_at": None,
    }
    # This remains a signed-in member surface and never exposes account-only fields.
    assert (await client.get(f"/api/v1/members/{companion_id}")).status_code == 401
    assert (await client.get(f"/api/v1/members/{uuid4()}", headers=headers)).status_code == 404

    trip_id = uuid4()
    body = trip_body(trip_id)
    # An id repeated, and one that belongs to nobody, are both requested.
    body["participant_ids"] = [companion_id, companion_id, str(uuid4())]
    created = await client.post("/api/v1/trips", headers=headers, json=body)
    assert created.status_code == 201, created.text
    # The name is read from `users`, and the unknown id is dropped instead of stored.
    # The snapshot is deliberately name-only: pinning a picture id here would keep
    # serving a companion's old profile picture after they replaced it.
    assert created.json()["participant_members"] == [companion_entry]
    assert created.json()["participant_ids"] == [companion_id]
    # Guests without an account still travel as free text alongside the tagged members.
    assert created.json()["participants"] == ["Admin", "Guest"]

    feed = await client.get("/api/v1/trips", headers=companion_headers)
    assert feed.json()["items"][0]["participant_members"] == [companion_entry]

    over_limit = trip_body(uuid4())
    over_limit["participant_ids"] = [str(uuid4()) for _ in range(11)]
    assert (
        await client.post("/api/v1/trips", headers=headers, json=over_limit)
    ).status_code == 422


async def test_trip_media_accepts_video_and_prefers_a_still_for_the_cover(context):
    client, services = context
    headers = await auth_headers(client)
    trip_id, video_id, photo_id = uuid4(), uuid4(), uuid4()
    assert (
        await client.post("/api/v1/trips", headers=headers, json=trip_body(trip_id))
    ).status_code == 201

    uploaded = await client.put(
        f"/api/v1/trips/{trip_id}/photos/{video_id}",
        headers=headers,
        files={"file": ("clip.mp4", b"video-bytes", "video/mp4")},
    )
    assert uploaded.status_code == 200, uploaded.text
    assert uploaded.json()["content_type"] == "video/mp4"
    # A clip is media like any other: it counts towards the trip's cap and, while it is
    # the only item, it is also the cover.
    only_video = (await client.get("/api/v1/trips", headers=headers)).json()["items"][0]
    assert only_video["photo_count"] == 1
    assert only_video["cover_photo_id"] == str(video_id)

    assert (
        await client.put(
            f"/api/v1/trips/{trip_id}/photos/{photo_id}",
            headers=headers,
            files={"file": ("still.jpg", b"photo-bytes", "image/jpeg")},
        )
    ).status_code == 200
    # A feed card draws a cover without starting a player, so a still wins once one exists.
    mixed = (await client.get("/api/v1/trips", headers=headers)).json()["items"][0]
    assert mixed["photo_count"] == 2
    assert mixed["cover_photo_id"] == str(photo_id)

    stored = await client.get(f"/api/v1/photos/{video_id}/content", headers=headers)
    assert stored.status_code == 200
    assert stored.headers["content-type"] == "video/mp4"

    assert (
        await client.put(
            f"/api/v1/trips/{trip_id}/photos/{uuid4()}",
            headers=headers,
            files={"file": ("clip.avi", b"unsupported", "video/x-msvideo")},
        )
    ).status_code == 415

    services.settings.max_video_bytes = 4
    assert (
        await client.put(
            f"/api/v1/trips/{trip_id}/photos/{uuid4()}",
            headers=headers,
            files={"file": ("clip.mov", b"too-many-bytes", "video/quicktime")},
        )
    ).status_code == 413


async def test_trip_points_are_loaded_one_map_viewport_at_a_time(context):
    client, _ = context
    headers = await auth_headers(client)

    for spot_name, latitude, longitude in (
        ("Tbilisi Sea", 41.742, 44.847),
        ("Black Sea", 41.640, 41.640),
        ("Pacific East", 10.0, 179.5),
        ("Pacific West", 10.0, -179.5),
    ):
        response = await client.post(
            "/api/v1/trips",
            headers=headers,
            json=trip_body(
                uuid4(), spot_name=spot_name, latitude=latitude, longitude=longitude
            ),
        )
        assert response.status_code == 201, response.text

    async def points(**params) -> dict:
        response = await client.get("/api/v1/trips/points", headers=headers, params=params)
        assert response.status_code == 200, response.text
        return response.json()

    # No viewport still answers with the whole club, so a client that has not reported one
    # keeps working across the deploy.
    assert len((await points())["items"]) == 4

    # A window returns only what is inside it, which is the whole point: panning the map
    # fetches the next region instead of every client holding every spot.
    tbilisi = await points(north=42.0, south=41.5, east=45.0, west=44.5)
    assert [item["spot_name"] for item in tbilisi["items"]] == ["Tbilisi Sea"]
    assert tbilisi["truncated"] is False

    # A viewport dragged across the antimeridian is a real window, not an empty one.
    antimeridian = await points(north=15.0, south=5.0, east=-179.0, west=179.0)
    assert {item["spot_name"] for item in antimeridian["items"]} == {
        "Pacific East",
        "Pacific West",
    }
    # The same edges read the ordinary way would be the rest of the planet instead.
    assert len((await points(north=15.0, south=5.0, east=179.0, west=-179.0))["items"]) == 0

    # Reaching the cap is reported rather than hidden, so the client can ask for a closer
    # look instead of drawing a busy region as if it were complete.
    busy = await points(north=90.0, south=-90.0, east=180.0, west=-180.0, limit=2)
    assert len(busy["items"]) == 2
    assert busy["truncated"] is True

    # A half-specified box is refused: widening the missing edge would answer a small
    # window with a global scan.
    partial = await client.get(
        "/api/v1/trips/points", headers=headers, params={"north": 42.0, "south": 41.5}
    )
    assert partial.status_code == 400
    inverted = await client.get(
        "/api/v1/trips/points",
        headers=headers,
        params={"north": 41.0, "south": 42.0, "east": 45.0, "west": 44.0},
    )
    assert inverted.status_code == 400
    assert (
        await client.get(
            "/api/v1/trips/points", headers=headers, params={"limit": 201}
        )
    ).status_code == 422
