async def test_legacy_sync_runtime_and_its_tables_are_both_gone(context):
    client, services = context

    response = await client.post("/api/v1/sync", json={})
    assert response.status_code == 404

    # The live-session design left four tables behind that nothing has read or written
    # since it was removed. Migration 0013 drops them, so a fresh database no longer
    # creates them and no write pays for their indexes.
    rows = await services.db.fetch_all(
        "SELECT name FROM sqlite_master WHERE type='table' AND name IN (?,?,?,?)",
        ("sync_changes", "sync_operations", "catches", "trip_events"),
    )
    assert rows == []

    # `photos.catch_id` was the last reference to `catches`. Dropping the table while the
    # column still declared a foreign key to it would have left the constraint dangling.
    columns = {
        row["name"] for row in await services.db.fetch_all("PRAGMA table_info(photos)")
    }
    assert "catch_id" not in columns
    assert {"id", "user_id", "trip_id", "storage_key", "captured_at"} <= columns
