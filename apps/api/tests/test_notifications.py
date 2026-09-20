import json
from uuid import uuid4

from test_chat import FakeExpoResponse
from test_journal import auth_headers, create_active_user
from test_social import create_trip, post_comment

from geofishing_api.chat_push import drain_push_outbox


async def test_reaction_notification_is_deduplicated_versioned_and_self_filtered(context):
    client, services = context
    owner_headers = await auth_headers(client)
    _, member_headers = await create_active_user(services)
    trip_id = await create_trip(client, owner_headers)

    first = await client.put(
        f"/api/v1/trips/{trip_id}/reaction",
        headers=member_headers,
        json={"reaction": "like"},
    )
    assert first.status_code == 200
    retry = await client.put(
        f"/api/v1/trips/{trip_id}/reaction",
        headers=member_headers,
        json={"reaction": "like"},
    )
    assert retry.status_code == 200

    listed = await client.get("/api/v1/notifications", headers=owner_headers)
    assert listed.status_code == 200, listed.text
    payload = listed.json()
    assert payload["unread_count"] == 1
    assert len(payload["items"]) == 1
    notification = payload["items"][0]
    assert notification["kind"] == "trip_reaction"
    assert notification["reaction"] == "like"
    assert notification["version"] == 1
    assert notification["read_at"] is None
    assert await services.db.fetch_one(
        "SELECT COUNT(*) AS count FROM chat_push_outbox WHERE source_type='social'"
    ) == {"count": 1}

    assert (
        await client.put(f"/api/v1/notifications/{notification['id']}/read", headers=owner_headers)
    ).status_code == 204
    assert (
        await client.put(
            f"/api/v1/trips/{trip_id}/reaction",
            headers=member_headers,
            json={"reaction": "like"},
        )
    ).status_code == 200
    unchanged = (await client.get("/api/v1/notifications", headers=owner_headers)).json()
    assert unchanged["unread_count"] == 0
    assert unchanged["items"][0]["version"] == 1
    assert unchanged["items"][0]["read_at"] is not None

    changed = await client.put(
        f"/api/v1/trips/{trip_id}/reaction",
        headers=member_headers,
        json={"reaction": "fish"},
    )
    assert changed.status_code == 200
    changed_item = (await client.get("/api/v1/notifications", headers=owner_headers)).json()[
        "items"
    ][0]
    assert changed_item["id"] == notification["id"]
    assert changed_item["reaction"] == "fish"
    assert changed_item["version"] == 2
    assert changed_item["read_at"] is None

    # Reacting to one's own trip never creates a notification.
    assert (
        await client.put(
            f"/api/v1/trips/{trip_id}/reaction",
            headers=owner_headers,
            json={"reaction": "fire"},
        )
    ).status_code == 200
    assert (await client.get("/api/v1/notifications", headers=owner_headers)).json()[
        "unread_count"
    ] == 1

    assert (
        await client.delete(f"/api/v1/trips/{trip_id}/reaction", headers=member_headers)
    ).status_code == 200
    cleared = (await client.get("/api/v1/notifications", headers=owner_headers)).json()
    assert cleared["items"] == []
    assert cleared["unread_count"] == 0


async def test_comments_and_replies_target_each_distinct_recipient_once(context):
    client, services = context
    owner_headers = await auth_headers(client)
    _, commenter_headers = await create_active_user(services)
    _, replier_headers = await create_active_user(services)
    trip_id = await create_trip(client, owner_headers)
    comment_id = uuid4()

    root = await post_comment(
        client, commenter_headers, trip_id, "Great fish", comment_id=comment_id
    )
    assert root.status_code == 201
    assert (
        await post_comment(client, commenter_headers, trip_id, "Great fish", comment_id=comment_id)
    ).status_code == 201

    owner_activity = (await client.get("/api/v1/notifications", headers=owner_headers)).json()
    assert owner_activity["unread_count"] == 1
    assert [item["kind"] for item in owner_activity["items"]] == ["trip_comment"]

    reply = await post_comment(
        client, replier_headers, trip_id, "Which bait?", parent_id=comment_id
    )
    assert reply.status_code == 201
    owner_activity = (await client.get("/api/v1/notifications", headers=owner_headers)).json()
    commenter_activity = (
        await client.get("/api/v1/notifications", headers=commenter_headers)
    ).json()
    assert owner_activity["unread_count"] == 2
    assert commenter_activity["unread_count"] == 1
    assert commenter_activity["items"][0]["kind"] == "comment_reply"

    # A reply to the trip owner's own root comment is a reply, not a generic
    # trip comment, and the owner still receives only one notification.
    owner_root_id = uuid4()
    assert (
        await post_comment(client, owner_headers, trip_id, "Owner note", comment_id=owner_root_id)
    ).status_code == 201
    assert (
        await post_comment(
            client, replier_headers, trip_id, "Reply to owner", parent_id=owner_root_id
        )
    ).status_code == 201
    owner_activity = (await client.get("/api/v1/notifications", headers=owner_headers)).json()
    assert owner_activity["unread_count"] == 3
    assert owner_activity["items"][0]["kind"] == "comment_reply"

    notification_id = commenter_activity["items"][0]["id"]
    assert (
        await client.put(f"/api/v1/notifications/{notification_id}/read", headers=owner_headers)
    ).status_code == 404
    assert (
        await client.put(f"/api/v1/notifications/{notification_id}/read", headers=commenter_headers)
    ).status_code == 204
    assert (
        await client.get("/api/v1/notifications/unread-count", headers=commenter_headers)
    ).json() == {"unread_count": 0}

    read_all = await client.post("/api/v1/notifications/read-all", headers=owner_headers)
    assert read_all.status_code == 200
    assert read_all.json() == {"updated": 3, "unread_count": 0}


async def test_social_activity_uses_existing_push_devices_and_routes_to_trip(context):
    client, services = context
    owner_headers = await auth_headers(client)
    owner = await services.users.by_email("admin@example.com")
    _, member_headers = await create_active_user(services)
    trip_id = await create_trip(client, owner_headers)
    await services.chats.register_device(
        owner["id"], "owner-phone", "android", "ExponentPushToken[owner-phone]"
    )
    assert (
        await client.put(
            f"/api/v1/trips/{trip_id}/reaction",
            headers=member_headers,
            json={"reaction": "wow"},
        )
    ).status_code == 200

    sent = []

    async def fetcher(_url, **kwargs):
        sent.extend(json.loads(kwargs["body"]))
        return FakeExpoResponse({"data": [{"status": "ok", "id": "social-ticket"}]})

    # The stale-free social row is the only eligible item and uses the same receipt path.
    result = await drain_push_outbox(services, fetcher)
    assert result["push_devices"] == 1
    assert sent[0]["channelId"] == "activity"
    assert sent[0]["data"]["type"] == "trip.reaction"
    assert sent[0]["data"]["trip_id"] == trip_id
    assert sent[0]["data"]["notification_id"].isdigit()
    assert sent[0]["collapseId"] == sent[0]["tag"]
