from datetime import UTC, datetime
from uuid import uuid4

import pytest
from conftest import login
from pydantic import ValidationError

from geofishing_api.schemas.sync import TripPayload


async def test_sync_is_idempotent_and_returns_cursor_changes(context):
    client, _ = context
    auth = await login(client, "admin@example.com", "AdminPassword123!")
    headers = {"Authorization": f"Bearer {auth['access_token']}"}
    trip_id, operation_id, device_id = uuid4(), uuid4(), uuid4()
    operation = {
        "operation_id": str(operation_id),
        "entity_id": str(trip_id),
        "version": 1,
        "deleted": False,
        "changed_at": datetime.now(UTC).isoformat(),
        "payload": {
            "kind": "trip", "spot_name": "Lake", "fishing_mode": "shore",
            "latitude": 41.7151, "longitude": 44.8271, "participants": ["Admin"],
            "target_species": ["Trout"], "equipment": "Spinning", "initial_bait": "Worm",
            "current_bait": "Worm", "started_at": datetime.now(UTC).isoformat(),
        },
    }
    body = {"device_id": str(device_id), "pull_cursor": 0, "operations": [operation]}
    first = await client.post("/api/v1/sync", json=body, headers=headers)
    assert first.status_code == 200, first.text
    assert first.json()["acknowledgements"][0]["status"] == "applied"
    returned_payload = first.json()["changes"][0]["payload"]
    assert returned_payload["kind"] == "trip"
    assert returned_payload["air_temperature_c"] is None
    assert returned_payload["wind_speed_kph"] is None
    assert returned_payload["air_pressure_hpa"] is None
    assert returned_payload["weather_summary"] is None
    assert returned_payload["weather_description"] is None
    assert returned_payload["weather_source"] is None
    assert returned_payload["weather_observed_at"] is None
    assert returned_payload["catch_rating"] is None
    assert returned_payload["catch_review"] is None
    second = await client.post("/api/v1/sync", json=body, headers=headers)
    assert second.status_code == 200
    assert second.json()["acknowledgements"][0]["status"] == "duplicate"

    reused_for_another_entity = {
        **operation,
        "entity_id": str(uuid4()),
        "payload": {**operation["payload"], "spot_name": "Must not be created"},
    }
    mismatch = await client.post(
        "/api/v1/sync",
        json={
            "device_id": str(device_id),
            "pull_cursor": first.json()["next_cursor"],
            "operations": [reused_for_another_entity],
        },
        headers=headers,
    )
    assert mismatch.status_code == 200
    assert mismatch.json()["acknowledgements"][0]["status"] == "conflict"


async def test_sync_round_trips_and_updates_trip_weather_context(context):
    client, services = context
    auth = await login(client, "admin@example.com", "AdminPassword123!")
    headers = {"Authorization": f"Bearer {auth['access_token']}"}
    trip_id, device_id = uuid4(), uuid4()
    changed_at = datetime.now(UTC).isoformat()
    observed_at = "2026-08-13T09:30:00+00:00"
    payload = {
        "kind": "trip", "spot_name": "Lake", "fishing_mode": "shore",
        "latitude": 41.7151, "longitude": 44.8271, "equipment": "Spinning",
        "initial_bait": "Worm", "current_bait": "Worm", "started_at": changed_at,
        "air_temperature_c": 14.2, "wind_speed_kph": 11.5,
        "air_pressure_hpa": 1008.4, "weather_summary": "Light rain, gentle breeze",
        "weather_description": "  A sudden bank of fog moved across the lake.  ",
        "weather_source": "Open-Meteo", "weather_observed_at": observed_at,
        "catch_rating": 5, "catch_review": "  Plenty of trout near the reeds.  ",
    }

    async def push(version, trip_payload, pull_cursor=0):
        response = await client.post(
            "/api/v1/sync",
            headers=headers,
            json={
                "device_id": str(device_id),
                "pull_cursor": pull_cursor,
                "operations": [{
                    "operation_id": str(uuid4()), "entity_id": str(trip_id),
                    "version": version, "changed_at": datetime.now(UTC).isoformat(),
                    "payload": trip_payload,
                }],
            },
        )
        assert response.status_code == 200, response.text
        assert response.json()["acknowledgements"][0]["status"] == "applied"
        return response.json()

    created = await push(1, payload)
    returned = created["changes"][0]["payload"]
    assert returned["air_temperature_c"] == 14.2
    assert returned["wind_speed_kph"] == 11.5
    assert returned["air_pressure_hpa"] == 1008.4
    assert returned["weather_summary"] == "Light rain, gentle breeze"
    assert returned["weather_description"] == "A sudden bank of fog moved across the lake."
    assert returned["weather_source"] == "Open-Meteo"
    assert datetime.fromisoformat(returned["weather_observed_at"].replace("Z", "+00:00")) == (
        datetime.fromisoformat(observed_at)
    )
    assert returned["catch_rating"] == 5
    assert returned["catch_review"] == "Plenty of trout near the reeds."

    updated_payload = {
        **payload,
        "air_temperature_c": 12.8,
        "wind_speed_kph": 18.2,
        "air_pressure_hpa": 997.2,
        "weather_summary": "Steady rain",
        "weather_description": None,
        "weather_observed_at": "2026-08-13T10:30:00+00:00",
        "catch_rating": 4,
        "catch_review": None,
    }
    updated = await push(2, updated_payload, created["next_cursor"])
    returned = updated["changes"][0]["payload"]
    assert returned["air_temperature_c"] == 12.8
    assert returned["wind_speed_kph"] == 18.2
    assert returned["air_pressure_hpa"] == 997.2
    assert returned["weather_summary"] == "Steady rain"
    assert returned["weather_description"] is None
    assert returned["catch_rating"] == 4
    assert returned["catch_review"] is None

    stored = await services.db.fetch_one("SELECT * FROM trips WHERE id=?", (str(trip_id),))
    assert stored["air_temperature_c"] == 12.8
    assert stored["wind_speed_kph"] == 18.2
    assert stored["air_pressure_hpa"] == 997.2
    assert stored["weather_summary"] == "Steady rain"
    assert stored["weather_description"] is None
    assert stored["weather_source"] == "Open-Meteo"
    assert stored["weather_observed_at"] == "2026-08-13T10:30:00.000Z"
    assert stored["catch_rating"] == 4
    assert stored["catch_review"] is None


def test_trip_payload_validates_and_normalizes_optional_catch_review():
    common = {
        "kind": "trip", "spot_name": "Lake", "fishing_mode": "shore",
        "latitude": 41.7151, "longitude": 44.8271, "equipment": "Spinning",
        "initial_bait": "Worm", "current_bait": "Worm",
        "started_at": datetime.now(UTC).isoformat(),
    }
    normalized = TripPayload.model_validate({
        **common, "catch_rating": 3, "catch_review": "  A calm, productive trip.  ",
    })
    assert normalized.catch_rating == 3
    assert normalized.catch_review == "A calm, productive trip."
    assert TripPayload.model_validate({**common, "catch_review": "   "}).catch_review is None
    assert TripPayload.model_validate({**common, "weather_description": "   "}).weather_description is None

    for invalid_rating in (0, 6, 2.5, "3", True):
        with pytest.raises(ValidationError):
            TripPayload.model_validate({**common, "catch_rating": invalid_rating})
    with pytest.raises(ValidationError):
        TripPayload.model_validate({**common, "catch_review": "x" * 2001})


async def test_sync_rejects_stale_entity_version(context):
    client, _ = context
    auth = await login(client, "admin@example.com", "AdminPassword123!")
    headers = {"Authorization": f"Bearer {auth['access_token']}"}
    trip_id, device_id = uuid4(), uuid4()

    def body(operation_id, version, notes):
        now = datetime.now(UTC).isoformat()
        return {"device_id": str(device_id), "operations": [{
            "operation_id": str(operation_id), "entity_id": str(trip_id), "version": version,
            "changed_at": now, "payload": {
                "kind": "trip", "spot_name": "Lake", "fishing_mode": "boat",
                "latitude": 1, "longitude": 2, "equipment": "Rod", "initial_bait": "Fly",
                "current_bait": "Fly", "notes": notes, "started_at": now,
            },
        }]}

    accepted = await client.post(
        "/api/v1/sync", json=body(uuid4(), 2, "new"), headers=headers
    )
    assert accepted.status_code == 200
    accepted_cursor = accepted.json()["next_cursor"]
    stale_body = body(uuid4(), 1, "old")
    stale_body["pull_cursor"] = accepted_cursor
    stale = await client.post("/api/v1/sync", json=stale_body, headers=headers)
    assert stale.json()["acknowledgements"][0]["status"] == "conflict"
    assert stale.json()["acknowledgements"][0]["server_version"] == 2
    assert stale.json()["changes"] == []
    assert stale.json()["next_cursor"] == accepted_cursor


async def test_sync_enforces_entity_ownership_and_photo_keys(context):
    client, _ = context
    admin = await login(client, "admin@example.com", "AdminPassword123!")
    admin_headers = {"Authorization": f"Bearer {admin['access_token']}"}
    registered = await client.post("/api/v1/auth/register", json={
        "name": "Other", "email": "other@example.com", "password": "StrongPassword123!",
    })
    await client.post(
        f"/api/v1/admin/users/{registered.json()['user']['id']}/approve", headers=admin_headers
    )
    other = await login(client, "other@example.com", "StrongPassword123!")
    other_headers = {"Authorization": f"Bearer {other['access_token']}"}
    now, trip_id, device_id = datetime.now(UTC).isoformat(), uuid4(), uuid4()
    trip_operation = {
        "operation_id": str(uuid4()), "entity_id": str(trip_id), "version": 1,
        "changed_at": now, "payload": {
            "kind": "trip", "spot_name": "Private", "fishing_mode": "shore",
            "latitude": 1, "longitude": 2, "equipment": "Rod", "initial_bait": "Fly",
            "current_bait": "Fly", "started_at": now,
        },
    }
    await client.post(
        "/api/v1/sync", headers=admin_headers,
        json={"device_id": str(device_id), "operations": [trip_operation]},
    )
    collision = {**trip_operation, "operation_id": str(uuid4()), "version": 2}
    owned = await client.post(
        "/api/v1/sync", headers=other_headers,
        json={"device_id": str(uuid4()), "operations": [collision]},
    )
    assert owned.json()["acknowledgements"][0]["status"] == "conflict"

    photo_id = uuid4()
    photo_operation = {
        "operation_id": str(uuid4()), "entity_id": str(photo_id), "version": 1,
        "changed_at": now, "payload": {
            "kind": "photo", "trip_id": str(trip_id), "captured_at": now,
            "storage_key": "users/someone-else/private.jpg",
        },
    }
    rejected_key = await client.post(
        "/api/v1/sync", headers=admin_headers,
        json={"device_id": str(device_id), "operations": [photo_operation]},
    )
    assert rejected_key.status_code == 422
    del photo_operation["payload"]["storage_key"]
    synced = await client.post(
        "/api/v1/sync", headers=admin_headers,
        json={"device_id": str(device_id), "operations": [photo_operation]},
    )
    assert synced.status_code == 200
    upload = await client.put(
        f"/api/v1/photos/{photo_id}/content", headers=admin_headers,
        files={"file": ("catch.jpg", b"safe-photo-bytes", "image/jpeg")},
    )
    assert upload.status_code == 200
    assert (await client.get(
        f"/api/v1/photos/{photo_id}/content", headers=other_headers
    )).status_code == 404


async def test_sync_requires_live_and_consistent_photo_parents(context):
    client, _ = context
    auth = await login(client, "admin@example.com", "AdminPassword123!")
    headers = {"Authorization": f"Bearer {auth['access_token']}"}
    device_id = uuid4()

    async def push(entity_id, version, payload, *, deleted=False):
        response = await client.post(
            "/api/v1/sync",
            headers=headers,
            json={
                "device_id": str(device_id),
                "operations": [{
                    "operation_id": str(uuid4()),
                    "entity_id": str(entity_id),
                    "version": version,
                    "deleted": deleted,
                    "changed_at": datetime.now(UTC).isoformat(),
                    "payload": payload,
                }],
            },
        )
        assert response.status_code == 200, response.text
        return response.json()["acknowledgements"][0]

    now = datetime.now(UTC).isoformat()
    trip_one, trip_two = uuid4(), uuid4()

    def trip_payload(name):
        return {
            "kind": "trip", "spot_name": name, "fishing_mode": "shore",
            "latitude": 1, "longitude": 2, "equipment": "Rod", "initial_bait": "Fly",
            "current_bait": "Fly", "started_at": now,
        }

    assert (await push(trip_one, 1, trip_payload("One")))["status"] == "applied"
    assert (await push(trip_two, 1, trip_payload("Two")))["status"] == "applied"
    catch_id = uuid4()
    catch_payload = {
        "kind": "catch", "trip_id": str(trip_two), "species": "Trout", "bait": "Fly",
        "equipment": "Rod", "latitude": 1, "longitude": 2, "caught_at": now,
    }
    assert (await push(catch_id, 1, catch_payload))["status"] == "applied"

    for invalid_photo in (
        {"kind": "photo", "catch_id": str(catch_id), "captured_at": now},
        {"kind": "photo", "captured_at": now},
    ):
        rejected = await client.post(
            "/api/v1/sync",
            headers=headers,
            json={
                "device_id": str(device_id),
                "operations": [{
                    "operation_id": str(uuid4()),
                    "entity_id": str(uuid4()),
                    "version": 1,
                    "changed_at": now,
                    "payload": invalid_photo,
                }],
            },
        )
        assert rejected.status_code == 422

    # This is the exact minimal photo metadata shape emitted by the mobile sync queue.
    valid_photo = {
        "kind": "photo",
        "trip_id": str(trip_two),
        "catch_id": str(catch_id),
        "captured_at": now,
    }
    assert (await push(uuid4(), 1, valid_photo))["status"] == "applied"

    mismatched_photo = {
        "kind": "photo", "trip_id": str(trip_one), "catch_id": str(catch_id),
        "captured_at": now,
    }
    assert (await push(uuid4(), 1, mismatched_photo))["status"] == "conflict"

    event_id = uuid4()
    existing_event = {
        "kind": "event", "trip_id": str(trip_one), "event_type": "note",
        "details": {"text": "created before deletion"}, "occurred_at": now,
    }
    assert (await push(event_id, 1, existing_event))["status"] == "applied"
    assert (await push(trip_one, 2, trip_payload("One"), deleted=True))["status"] == "applied"
    # A descendant tombstone may be retried after its parent tombstone has already synced.
    # Deletes remain ownership-scoped, but do not require the parent to still be live.
    assert (await push(event_id, 2, existing_event, deleted=True))["status"] == "applied"
    dead_parent_event = {
        "kind": "event", "trip_id": str(trip_one), "event_type": "note",
        "details": {"text": "must not attach"}, "occurred_at": now,
    }
    assert (await push(uuid4(), 1, dead_parent_event))["status"] == "conflict"

    assert (await push(catch_id, 2, catch_payload, deleted=True))["status"] == "applied"
    dead_catch_photo = {
        "kind": "photo", "trip_id": str(trip_two), "catch_id": str(catch_id),
        "captured_at": now,
    }
    assert (await push(uuid4(), 1, dead_catch_photo))["status"] == "conflict"


def test_openapi_requires_photo_trip_id():
    from geofishing_api.main import create_app

    schema = create_app(local_runtime=False).openapi()
    assert "trip_id" in schema["components"]["schemas"]["PhotoPayload"]["required"]
