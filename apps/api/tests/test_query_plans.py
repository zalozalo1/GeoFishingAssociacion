"""Plan assertions for the statements whose cost must not grow with the archive.

These explain the SQL the repository actually issues, captured from the adapter, rather
than a hand-written statement that resembles it. That distinction is the whole point of
the file: `idx_trips_started_live` was created for the shared feed, the feed had silently
stopped using it, and the test that was meant to catch that explained a query with no join
-- which the application has never run.
"""

from conftest import login

from geofishing_api.repositories import MapBounds

ADMIN_ID = "00000000-0000-4000-8000-000000000001"


async def captured_plan(services, run) -> str:
    """Run a repository call, then explain the last statement it sent to the database."""
    statements: list[tuple[str, tuple]] = []
    original = services.db.fetch_all

    async def capture(sql, params=()):
        statements.append((sql, params))
        return await original(sql, params)

    services.db.fetch_all = capture
    try:
        await run()
    finally:
        services.db.fetch_all = original
    assert statements, "the repository issued no fetch_all statement"
    sql, params = statements[-1]
    rows = await services.db.fetch_all("EXPLAIN QUERY PLAN " + sql, params)
    return " | ".join(str(row.get("detail", row)) for row in rows)


async def seed_trip(client) -> None:
    auth = await login(client, "admin@example.com", "AdminPassword123!")
    headers = {"Authorization": f"Bearer {auth['access_token']}"}
    body = {
        "id": "11111111-1111-4111-8111-111111111111",
        "spot_name": "Rioni", "fishing_mode": "shore", "latitude": 42.1, "longitude": 42.0,
        "participants": [], "target_species": [], "equipment": "Rod", "baits": ["Corn"],
        "notes": None, "started_at": "2026-08-20T08:00:00Z",
        "finished_at": "2026-08-20T12:00:00Z",
    }
    assert (await client.post("/api/v1/trips", headers=headers, json=body)).status_code == 201


async def test_the_shared_feed_walks_trips_in_index_order(context):
    client, services = context
    await seed_trip(client)

    plan = await captured_plan(
        services, lambda: services.journal.list_trips(ADMIN_ID, None, 20, None)
    )

    # The index migration 0010 added for exactly this query has to be the one supplying the
    # ordering. Left to choose, the planner drives from `users` and sorts every visible trip
    # instead, which makes one page cost the whole archive.
    assert "idx_trips_started_live" in plan, plan
    assert "TEMP B-TREE" not in plan, plan


async def test_a_cursor_page_of_the_feed_still_walks_the_index(context):
    client, services = context
    await seed_trip(client)

    cursor = ("2026-08-20T08:00:00.000Z", "11111111-1111-4111-8111-111111111111")
    plan = await captured_plan(
        services, lambda: services.journal.list_trips(ADMIN_ID, None, 20, cursor)
    )

    assert "idx_trips_started_live" in plan, plan
    assert "TEMP B-TREE" not in plan, plan


async def test_one_members_trips_seek_by_author(context):
    client, services = context
    await seed_trip(client)

    plan = await captured_plan(
        services, lambda: services.journal.list_trips(ADMIN_ID, ADMIN_ID, 20, None)
    )

    # The "Mine" feed and a profile both narrow by author, which its own partial index
    # covers ordering and all.
    assert "idx_trips_user_started_live" in plan, plan
    assert "TEMP B-TREE" not in plan, plan


async def test_the_map_reads_a_viewport_in_index_order(context):
    client, services = context
    await seed_trip(client)

    bounds = MapBounds(south=41.0, west=41.0, north=43.0, east=43.0)
    plan = await captured_plan(
        services, lambda: services.journal.points(ADMIN_ID, bounds, 200)
    )

    # A bounding box cannot be seeked -- there is no spatial index -- so the walk in
    # `started_at` order plus the cap is what bounds the work. A sort here would mean the
    # cap bounds the response and nothing else.
    assert "idx_trips_started_live" in plan, plan
    assert "TEMP B-TREE" not in plan, plan


async def test_spot_history_uses_the_spot_cursor_index(context):
    client, services = context
    await seed_trip(client)

    plan = await captured_plan(
        services,
        lambda: services.journal.list_trips(
            ADMIN_ID, None, 20, None, "11111111-1111-4111-8111-111111111111"
        ),
    )

    assert "idx_trips_spot_started_live" in plan, plan
    assert "TEMP B-TREE" not in plan, plan


async def test_nearby_candidates_use_the_active_coordinate_index(context):
    client, services = context
    await seed_trip(client)

    plan = await captured_plan(
        services, lambda: services.spots.nearby(42.1, 42.0, 250, 8)
    )

    assert "idx_fishing_spots_active_coordinates" in plan, plan


async def test_spot_map_bounds_use_a_bounded_coordinate_candidate_set(context):
    client, services = context
    await seed_trip(client)

    bounds = MapBounds(south=41.0, west=41.0, north=43.0, east=43.0)
    plan = await captured_plan(services, lambda: services.spots.points(bounds, 200))

    assert "idx_fishing_spots_active_coordinates" in plan, plan
    # Both coordinate directions are individually capped. Any grouping/sort is downstream
    # of their materialized limit+2 sample, never the association's whole spot history.
    assert "MATERIALIZE sampled" in plan, plan
    assert "MATERIALIZE candidates" in plan, plan
