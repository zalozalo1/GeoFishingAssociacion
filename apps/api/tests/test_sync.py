async def test_legacy_sync_runtime_is_unmounted_but_tables_are_preserved(context):
    client, services = context

    response = await client.post("/api/v1/sync", json={})
    assert response.status_code == 404

    rows = await services.db.fetch_all(
        "SELECT name FROM sqlite_master WHERE type='table' AND name IN (?,?) ORDER BY name",
        ("sync_changes", "sync_operations"),
    )
    assert [row["name"] for row in rows] == ["sync_changes", "sync_operations"]
