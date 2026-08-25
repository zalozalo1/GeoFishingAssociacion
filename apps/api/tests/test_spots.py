from uuid import uuid4

from test_journal import auth_headers, create_active_user, trip_body, update_body

from geofishing_api.enums import UserStatus
from geofishing_api.schemas.journal import TripCreateRequest
from geofishing_api.time import isoformat, utc_now

ADMIN_ID = "00000000-0000-4000-8000-000000000001"


async def test_shared_spot_reuse_nearby_points_history_and_admin_merge(context):
    client, services = context
    headers = await auth_headers(client)

    first_id = uuid4()
    second_id = uuid4()
    reused_id = uuid4()
    first = await client.post(
        "/api/v1/trips",
        headers=headers,
        json=trip_body(
            first_id,
            spot_name="North dock",
            latitude=41.70000,
            longitude=44.80000,
            started_at="2026-08-20T08:00:00Z",
        ),
    )
    assert first.status_code == 201, first.text
    first_trip = first.json()
    assert first_trip["spot"]["id"] == str(first_id)
    assert first_trip["spot_name"] == "North dock"

    # Nearby coordinates are only a suggestion: omitting a spot reference creates a
    # separate canonical point even though the two pins are a few metres apart.
    second = await client.post(
        "/api/v1/trips",
        headers=headers,
        json=trip_body(
            second_id,
            spot_name="South dock",
            latitude=41.70004,
            longitude=44.80004,
            started_at="2026-08-21T08:00:00Z",
            finished_at="2026-08-21T12:00:00Z",
        ),
    )
    assert second.status_code == 201, second.text
    second_trip = second.json()
    assert second_trip["spot"]["id"] == str(second_id)

    reuse = trip_body(
        reused_id,
        spot_name="Client text is not authoritative",
        latitude=1,
        longitude=1,
        started_at="2026-08-22T08:00:00Z",
        finished_at="2026-08-22T12:00:00Z",
    )
    reuse.update(spot_id=str(first_id), spot_version=1)
    reused = await client.post("/api/v1/trips", headers=headers, json=reuse)
    assert reused.status_code == 201, reused.text
    assert reused.json()["spot_name"] == "North dock"
    assert reused.json()["latitude"] == 41.7

    stale = {**trip_body(uuid4()), "spot_id": str(first_id), "spot_version": 99}
    stale_response = await client.post("/api/v1/trips", headers=headers, json=stale)
    assert stale_response.status_code == 409
    assert "spot changed" in stale_response.json()["detail"].lower()

    nearby = await client.get(
        "/api/v1/spots/nearby",
        headers=headers,
        params={"latitude": 41.7, "longitude": 44.8},
    )
    assert nearby.status_code == 200, nearby.text
    nearby_items = nearby.json()["items"]
    assert [item["id"] for item in nearby_items[:2]] == [str(first_id), str(second_id)]
    assert nearby_items[0]["trip_count"] == 2
    assert nearby_items[0]["distance_m"] == 0

    points = await client.get("/api/v1/spots/points", headers=headers)
    assert points.status_code == 200
    point_by_id = {item["id"]: item for item in points.json()["items"]}
    assert point_by_id[str(first_id)]["trip_count"] == 2
    assert point_by_id[str(first_id)]["latest_trip_at"].startswith("2026-08-22")

    history = await client.get(
        "/api/v1/trips", headers=headers, params={"spot_id": str(first_id), "limit": 1}
    )
    assert history.status_code == 200
    assert [item["id"] for item in history.json()["items"]] == [str(reused_id)]
    assert history.json()["next_cursor"]

    renamed = await client.put(
        f"/api/v1/admin/spots/{first_id}",
        headers=headers,
        json={
            "name": "Association north dock",
            "latitude": 41.70010,
            "longitude": 44.80010,
            "version": 1,
        },
    )
    assert renamed.status_code == 200, renamed.text
    assert renamed.json()["version"] == 2
    stale_edit = await client.put(
        f"/api/v1/admin/spots/{first_id}",
        headers=headers,
        json={
            "name": "Lost update",
            "latitude": 41.7,
            "longitude": 44.8,
            "version": 1,
        },
    )
    assert stale_edit.status_code == 409

    # Canonical edits never rewrite the original trip snapshot.
    original_after_rename = (
        await client.get(f"/api/v1/trips/{first_id}", headers=headers)
    ).json()["trip"]
    assert original_after_rename["spot_name"] == "North dock"
    assert original_after_rename["latitude"] == 41.7
    assert original_after_rename["spot"]["name"] == "Association north dock"

    merged = await client.post(
        f"/api/v1/admin/spots/{second_id}/merge",
        headers=headers,
        json={"target_id": str(first_id), "source_version": 1, "target_version": 2},
    )
    assert merged.status_code == 200, merged.text
    assert merged.json()["moved_trip_count"] == 1
    assert merged.json()["target"]["version"] == 3

    redirect = await client.get(f"/api/v1/spots/{second_id}", headers=headers)
    assert redirect.status_code == 308
    assert redirect.headers["location"] == f"/api/v1/spots/{first_id}"
    redirected = await client.get(
        f"/api/v1/spots/{second_id}", headers=headers, follow_redirects=True
    )
    assert redirected.status_code == 200
    assert redirected.json()["id"] == str(first_id)
    moved_trip = (await client.get(f"/api/v1/trips/{second_id}", headers=headers)).json()[
        "trip"
    ]
    assert moved_trip["spot_name"] == "South dock"
    assert moved_trip["spot"]["id"] == str(first_id)

    admin_rows = await client.get(
        "/api/v1/admin/spots", headers=headers, params={"include_merged": "true"}
    )
    source = next(item for item in admin_rows.json()["items"] if item["id"] == str(second_id))
    assert source["merged_into_id"] == str(first_id)
    assert await services.db.fetch_one(
        "SELECT spot_name,latitude,longitude FROM trips WHERE id=?", (str(second_id),)
    ) == {"spot_name": "South dock", "latitude": 41.70004, "longitude": 44.80004}


async def test_spot_payload_requires_id_and_version_together(context):
    client, _ = context
    headers = await auth_headers(client)
    body = trip_body(uuid4())
    body["spot_id"] = str(uuid4())
    response = await client.post("/api/v1/trips", headers=headers, json=body)
    assert response.status_code == 422
    assert "supplied together" in response.text


async def test_a_second_merge_flattens_existing_redirects(context):
    client, services = context
    headers = await auth_headers(client)
    first_id, second_id, final_id = uuid4(), uuid4(), uuid4()
    for index, spot_id in enumerate((first_id, second_id, final_id)):
        response = await client.post(
            "/api/v1/trips",
            headers=headers,
            json=trip_body(
                spot_id,
                spot_name=f"Merge chain {index}",
                latitude=42 + index * 0.001,
                longitude=44,
            ),
        )
        assert response.status_code == 201, response.text

    first_merge = await client.post(
        f"/api/v1/admin/spots/{first_id}/merge",
        headers=headers,
        json={"target_id": str(second_id), "source_version": 1, "target_version": 1},
    )
    assert first_merge.status_code == 200, first_merge.text
    second_merge = await client.post(
        f"/api/v1/admin/spots/{second_id}/merge",
        headers=headers,
        json={"target_id": str(final_id), "source_version": 2, "target_version": 1},
    )
    assert second_merge.status_code == 200, second_merge.text

    sources = await services.db.fetch_all(
        "SELECT id,merged_into_id FROM fishing_spots WHERE id IN (?,?) ORDER BY id",
        (str(first_id), str(second_id)),
    )
    assert {row["merged_into_id"] for row in sources} == {str(final_id)}
    redirect = await client.get(f"/api/v1/spots/{first_id}", headers=headers)
    assert redirect.status_code == 308
    assert redirect.headers["location"] == f"/api/v1/spots/{final_id}"


async def test_unchanged_update_keeps_link_but_changed_location_detaches(context):
    client, _ = context
    headers = await auth_headers(client)
    trip_id = uuid4()
    created_response = await client.post(
        "/api/v1/trips", headers=headers, json=trip_body(trip_id)
    )
    created = created_response.json()

    unchanged = update_body(created, version=1, spot_name=created["spot_name"])
    kept = await client.put(f"/api/v1/trips/{trip_id}", headers=headers, json=unchanged)
    assert kept.status_code == 200, kept.text
    assert kept.json()["spot"]["id"] == str(trip_id)

    changed = update_body(kept.json(), version=2, spot_name="A distinct bank")
    changed["latitude"] += 0.00001
    detached = await client.put(f"/api/v1/trips/{trip_id}", headers=headers, json=changed)
    assert detached.status_code == 200, detached.text
    assert detached.json()["spot"]["id"] != str(trip_id)
    assert detached.json()["spot"]["name"] == "A distinct bank"


async def test_public_spots_follow_member_visibility_but_orphans_remain_admin_visible(context):
    client, services = context
    admin_headers = await auth_headers(client)
    user_id, user_headers = await create_active_user(services)
    trip_id = uuid4()
    created = await client.post(
        "/api/v1/trips", headers=user_headers, json=trip_body(trip_id, spot_name="Private bank")
    )
    assert created.status_code == 201
    assert (await client.get(f"/api/v1/spots/{trip_id}", headers=admin_headers)).status_code == 200
    assert (await client.get("/api/v1/admin/spots", headers=user_headers)).status_code == 403

    await services.users.transition_status(
        user_id, UserStatus.ACTIVE, UserStatus.SUSPENDED, isoformat(utc_now())
    )
    assert (await client.get(f"/api/v1/spots/{trip_id}", headers=admin_headers)).status_code == 404
    public_points = (await client.get("/api/v1/spots/points", headers=admin_headers)).json()
    assert str(trip_id) not in {item["id"] for item in public_points["items"]}
    admin_spots = (await client.get("/api/v1/admin/spots", headers=admin_headers)).json()
    assert str(trip_id) in {item["id"] for item in admin_spots["items"]}


async def test_nearby_distance_wraps_at_antimeridian_and_handles_poles(context):
    client, _ = context
    headers = await auth_headers(client)
    date = {"started_at": "2026-08-19T08:00:00Z", "finished_at": "2026-08-19T12:00:00Z"}
    antimeridian_id = uuid4()
    pole_id = uuid4()
    assert (
        await client.post(
            "/api/v1/trips",
            headers=headers,
            json=trip_body(
                antimeridian_id,
                spot_name="Date line bank",
                latitude=0,
                longitude=179.999,
                **date,
            ),
        )
    ).status_code == 201
    assert (
        await client.post(
            "/api/v1/trips",
            headers=headers,
            json=trip_body(
                pole_id,
                spot_name="Polar access",
                latitude=89.999,
                longitude=120,
                **date,
            ),
        )
    ).status_code == 201

    wrapped = await client.get(
        "/api/v1/spots/nearby",
        headers=headers,
        params={"latitude": 0, "longitude": -179.999, "radius_m": 500},
    )
    assert str(antimeridian_id) in {item["id"] for item in wrapped.json()["items"]}
    polar = await client.get(
        "/api/v1/spots/nearby",
        headers=headers,
        params={"latitude": 89.999, "longitude": -60, "radius_m": 1000},
    )
    assert str(pole_id) in {item["id"] for item in polar.json()["items"]}


async def test_dense_nearby_search_keeps_the_true_nearest_and_map_samples_both_ends(context):
    client, services = context
    headers = await auth_headers(client)
    southmost_id = uuid4()

    # More rows than the retired 200-candidate cutoff all sort south of the true nearest
    # point. That implementation silently discarded the exact match before measuring it.
    for index in range(200):
        trip_id = southmost_id if index == 0 else uuid4()
        started_at = "2026-08-22T08:00:00Z" if index == 0 else "2026-08-20T08:00:00Z"
        body = TripCreateRequest.model_validate(
            trip_body(
                trip_id,
                spot_name=f"Southern candidate {index}",
                latitude=41.999 + index * 0.0000001,
                longitude=44,
                started_at=started_at,
                finished_at="2026-08-22T12:00:00Z",
            )
        )
        assert (await services.journal.create_trip(body, ADMIN_ID))[0] == "created"

    nearest_id = uuid4()
    nearest = TripCreateRequest.model_validate(
        trip_body(
            nearest_id,
            spot_name="Exact access",
            latitude=42,
            longitude=44,
            started_at="2026-08-23T08:00:00Z",
            finished_at="2026-08-23T12:00:00Z",
        )
    )
    assert (await services.journal.create_trip(nearest, ADMIN_ID))[0] == "created"

    nearby = await client.get(
        "/api/v1/spots/nearby",
        headers=headers,
        params={"latitude": 42, "longitude": 44, "radius_m": 250, "limit": 8},
    )
    assert nearby.status_code == 200, nearby.text
    assert nearby.json()["items"][0]["id"] == str(nearest_id)
    assert nearby.json()["items"][0]["distance_m"] == 0

    points = await client.get(
        "/api/v1/spots/points",
        headers=headers,
        params={"south": 41.9, "north": 42.1, "west": 43.9, "east": 44.1},
    )
    assert points.status_code == 200, points.text
    payload = points.json()
    returned = {item["id"] for item in payload["items"]}
    assert payload["truncated"] is True
    assert str(southmost_id) in returned
    assert str(nearest_id) in returned
