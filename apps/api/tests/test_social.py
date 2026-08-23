from uuid import uuid4

from test_journal import ADMIN_ID, auth_headers, create_active_user, trip_body

from geofishing_api.enums import UserStatus
from geofishing_api.time import isoformat, utc_now


async def create_trip(client, headers, spot_name="Tbilisi Sea") -> str:
    trip_id = uuid4()
    response = await client.post(
        "/api/v1/trips", headers=headers, json=trip_body(trip_id, spot_name=spot_name)
    )
    assert response.status_code == 201, response.text
    return str(trip_id)


async def post_comment(client, headers, trip_id, body, parent_id=None, comment_id=None):
    payload = {"id": str(comment_id or uuid4()), "body": body}
    if parent_id is not None:
        payload["parent_id"] = str(parent_id)
    return await client.post(
        f"/api/v1/trips/{trip_id}/comments", headers=headers, json=payload
    )


async def test_comments_thread_one_level_deep_and_page_in_written_order(context):
    client, services = context
    headers = await auth_headers(client)
    _, member_headers = await create_active_user(services)
    trip_id = await create_trip(client, headers)

    root = await post_comment(client, member_headers, trip_id, "  Great spot  ")
    assert root.status_code == 201, root.text
    root_json = root.json()
    # The body is normalized the same way trip text is.
    assert root_json["body"] == "Great spot"
    assert root_json["parent_id"] is None
    assert root_json["reply_count"] == 0
    assert root_json["author"]["name"] == "Other Angler"

    reply = await post_comment(
        client, headers, trip_id, "Which bait?", parent_id=root_json["id"]
    )
    assert reply.status_code == 201, reply.text
    assert reply.json()["parent_id"] == root_json["id"]

    # Threads are exactly one level deep: a reply can never become a parent.
    nested = await post_comment(
        client, headers, trip_id, "Nested", parent_id=reply.json()["id"]
    )
    assert nested.status_code == 409
    assert "top-level" in nested.json()["detail"]

    # A parent on another trip is equally invalid, so a comment cannot be re-homed.
    other_trip_id = await create_trip(client, headers, spot_name="Elsewhere")
    foreign = await post_comment(
        client, headers, other_trip_id, "Wrong trip", parent_id=root_json["id"]
    )
    assert foreign.status_code == 409

    listed = await client.get(f"/api/v1/trips/{trip_id}/comments", headers=member_headers)
    assert listed.status_code == 200
    items = listed.json()["items"]
    assert len(items) == 1
    assert items[0]["comment"]["id"] == root_json["id"]
    assert items[0]["comment"]["reply_count"] == 1
    assert [item["body"] for item in items[0]["replies"]] == ["Which bait?"]

    replies = await client.get(
        f"/api/v1/comments/{root_json['id']}/replies", headers=member_headers
    )
    assert replies.status_code == 200
    assert [item["body"] for item in replies.json()["items"]] == ["Which bait?"]
    assert replies.json()["next_cursor"] is None


async def test_comment_previews_are_capped_and_replies_paginate_oldest_first(context):
    client, services = context
    headers = await auth_headers(client)
    trip_id = await create_trip(client, headers)
    root_id = (await post_comment(client, headers, trip_id, "Root")).json()["id"]
    for index in range(5):
        assert (
            await post_comment(client, headers, trip_id, f"reply-{index}", parent_id=root_id)
        ).status_code == 201

    listed = await client.get(f"/api/v1/trips/{trip_id}/comments", headers=headers)
    thread = listed.json()["items"][0]
    assert thread["comment"]["reply_count"] == 5
    # The list carries an opening preview only; the full thread is a separate request.
    assert [item["body"] for item in thread["replies"]] == ["reply-0", "reply-1", "reply-2"]

    first = await client.get(
        f"/api/v1/comments/{root_id}/replies?limit=2", headers=headers
    )
    assert [item["body"] for item in first.json()["items"]] == ["reply-0", "reply-1"]
    cursor = first.json()["next_cursor"]
    assert cursor
    second = await client.get(
        f"/api/v1/comments/{root_id}/replies?limit=2&cursor={cursor}", headers=headers
    )
    assert [item["body"] for item in second.json()["items"]] == ["reply-2", "reply-3"]
    assert (
        await client.get(
            f"/api/v1/comments/{root_id}/replies?cursor=not-a-cursor", headers=headers
        )
    ).status_code == 400


async def test_root_comments_page_newest_first(context):
    client, services = context
    headers = await auth_headers(client)
    trip_id = await create_trip(client, headers)
    for index in range(3):
        assert (
            await post_comment(client, headers, trip_id, f"comment-{index}")
        ).status_code == 201

    first = await client.get(f"/api/v1/trips/{trip_id}/comments?limit=2", headers=headers)
    assert [item["comment"]["body"] for item in first.json()["items"]] == [
        "comment-2",
        "comment-1",
    ]
    cursor = first.json()["next_cursor"]
    assert cursor
    second = await client.get(
        f"/api/v1/trips/{trip_id}/comments?limit=2&cursor={cursor}", headers=headers
    )
    assert [item["comment"]["body"] for item in second.json()["items"]] == ["comment-0"]
    assert second.json()["next_cursor"] is None


async def test_comment_id_is_a_retry_key_not_an_overwrite(context):
    client, services = context
    headers = await auth_headers(client)
    _, member_headers = await create_active_user(services)
    trip_id = await create_trip(client, headers)
    comment_id = uuid4()

    first = await post_comment(client, headers, trip_id, "Same text", comment_id=comment_id)
    assert first.status_code == 201
    # An identical retry after a lost response addresses the same resource.
    retry = await post_comment(client, headers, trip_id, "Same text", comment_id=comment_id)
    assert retry.status_code == 201
    assert retry.json() == first.json()

    changed = await post_comment(
        client, headers, trip_id, "Different text", comment_id=comment_id
    )
    assert changed.status_code == 409
    stolen = await post_comment(
        client, member_headers, trip_id, "Same text", comment_id=comment_id
    )
    assert stolen.status_code == 409

    listed = await client.get(f"/api/v1/trips/{trip_id}/comments", headers=headers)
    assert len(listed.json()["items"]) == 1


async def test_comment_deletion_permissions_and_reply_cascade(context):
    client, services = context
    admin_headers = await auth_headers(client)
    owner_id, owner_headers = await create_active_user(services)
    _, bystander_headers = await create_active_user(services)
    trip_id = await create_trip(client, owner_headers)

    guest = await post_comment(client, bystander_headers, trip_id, "Nice one")
    guest_id = guest.json()["id"]
    reply_id = (
        await post_comment(client, owner_headers, trip_id, "Thanks", parent_id=guest_id)
    ).json()["id"]

    # An unrelated member owns neither the comment nor the trip.
    _, stranger_headers = await create_active_user(services)
    assert (
        await client.delete(f"/api/v1/comments/{guest_id}", headers=stranger_headers)
    ).status_code == 403

    # The trip owner moderates their own post, and the cascade takes the replies with it.
    removed = await client.delete(f"/api/v1/comments/{guest_id}", headers=owner_headers)
    assert removed.status_code == 200
    assert removed.json() == {"comment_id": guest_id}
    assert (await client.get(f"/api/v1/trips/{trip_id}/comments", headers=owner_headers)).json()[
        "items"
    ] == []
    assert (
        await client.get(f"/api/v1/comments/{reply_id}/replies", headers=owner_headers)
    ).status_code == 404
    assert (
        await client.delete(f"/api/v1/comments/{guest_id}", headers=owner_headers)
    ).status_code == 404

    # An author removes their own comment, and an administrator removes anyone's.
    own_id = (await post_comment(client, bystander_headers, trip_id, "Mine")).json()["id"]
    assert (
        await client.delete(f"/api/v1/comments/{own_id}", headers=bystander_headers)
    ).status_code == 200
    admin_target = (await post_comment(client, bystander_headers, trip_id, "Reported")).json()["id"]
    assert (
        await client.delete(f"/api/v1/comments/{admin_target}", headers=admin_headers)
    ).status_code == 200
    assert owner_id != ADMIN_ID


async def test_reactions_replace_rather_than_accumulate(context):
    client, services = context
    headers = await auth_headers(client)
    member_id, member_headers = await create_active_user(services)
    trip_id = await create_trip(client, headers)

    liked = await client.put(
        f"/api/v1/trips/{trip_id}/reaction", headers=member_headers, json={"reaction": "like"}
    )
    assert liked.status_code == 200, liked.text
    assert liked.json() == {
        "trip_id": trip_id,
        "counts": [{"reaction": "like", "count": 1}],
        "total": 1,
        "viewer_reaction": "like",
    }

    # Repeating the same request re-asserts the end state instead of stacking a second row.
    assert (
        await client.put(
            f"/api/v1/trips/{trip_id}/reaction",
            headers=member_headers,
            json={"reaction": "like"},
        )
    ).json()["total"] == 1

    changed = await client.put(
        f"/api/v1/trips/{trip_id}/reaction", headers=member_headers, json={"reaction": "fish"}
    )
    assert changed.json()["counts"] == [{"reaction": "fish", "count": 1}]
    assert changed.json()["viewer_reaction"] == "fish"

    owner = await client.put(
        f"/api/v1/trips/{trip_id}/reaction", headers=headers, json={"reaction": "fire"}
    )
    assert owner.json()["total"] == 2
    assert owner.json()["viewer_reaction"] == "fire"
    # Another member's summary reports their own choice, not the last one written.
    assert (
        await client.get(f"/api/v1/trips/{trip_id}/reactions", headers=member_headers)
    ).json()["viewer_reaction"] == "fish"

    cleared = await client.delete(f"/api/v1/trips/{trip_id}/reaction", headers=member_headers)
    assert cleared.status_code == 200
    assert cleared.json()["viewer_reaction"] is None
    assert cleared.json()["total"] == 1
    # Clearing a reaction that is not there already satisfies the request.
    assert (
        await client.delete(f"/api/v1/trips/{trip_id}/reaction", headers=member_headers)
    ).status_code == 200
    assert member_id


async def test_social_endpoints_reject_unknown_trips_and_values(context):
    client, services = context
    headers = await auth_headers(client)
    trip_id = await create_trip(client, headers)
    missing = uuid4()

    assert (
        await client.put(
            f"/api/v1/trips/{missing}/reaction", headers=headers, json={"reaction": "like"}
        )
    ).status_code == 404
    assert (
        await client.delete(f"/api/v1/trips/{missing}/reaction", headers=headers)
    ).status_code == 404
    assert (
        await client.get(f"/api/v1/trips/{missing}/reactions", headers=headers)
    ).status_code == 404
    assert (
        await client.get(f"/api/v1/trips/{missing}/comments", headers=headers)
    ).status_code == 404
    assert (await post_comment(client, headers, missing, "Hello")).status_code == 404

    assert (
        await client.put(
            f"/api/v1/trips/{trip_id}/reaction", headers=headers, json={"reaction": "shrug"}
        )
    ).status_code == 422
    assert (await post_comment(client, headers, trip_id, "   ")).status_code == 422
    assert (await post_comment(client, headers, trip_id, "x" * 2001)).status_code == 422

    # Every social route is member-only.
    for method, path in (
        ("get", f"/api/v1/trips/{trip_id}/comments"),
        ("get", f"/api/v1/trips/{trip_id}/reactions"),
    ):
        assert (await getattr(client, method)(path)).status_code == 401


async def test_feed_carries_social_counts_and_suspension_withdraws_contributions(context):
    client, services = context
    headers = await auth_headers(client)
    member_id, member_headers = await create_active_user(services)
    trip_id = await create_trip(client, headers)

    await post_comment(client, member_headers, trip_id, "Lovely")
    await client.put(
        f"/api/v1/trips/{trip_id}/reaction", headers=member_headers, json={"reaction": "wow"}
    )
    await client.put(
        f"/api/v1/trips/{trip_id}/reaction", headers=headers, json={"reaction": "wow"}
    )

    feed = await client.get("/api/v1/trips", headers=headers)
    row = feed.json()["items"][0]
    assert row["comment_count"] == 1
    assert row["reaction_count"] == 2
    assert row["viewer_reaction"] == "wow"

    detail = await client.get(f"/api/v1/trips/{trip_id}", headers=member_headers)
    assert detail.json()["reaction_summary"] == [{"reaction": "wow", "count": 2}]
    assert detail.json()["trip"]["viewer_reaction"] == "wow"

    # Suspending a member retracts their comment and their reaction from the shared view.
    await services.users.transition_status(
        member_id, UserStatus.ACTIVE, UserStatus.SUSPENDED, isoformat(utc_now())
    )
    after = (await client.get("/api/v1/trips", headers=headers)).json()["items"][0]
    assert after["comment_count"] == 0
    assert after["reaction_count"] == 1
    assert (await client.get(f"/api/v1/trips/{trip_id}/comments", headers=headers)).json()[
        "items"
    ] == []
