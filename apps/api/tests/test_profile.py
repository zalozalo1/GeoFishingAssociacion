from uuid import uuid4

import pytest
from conftest import login

from geofishing_api.enums import UserRole, UserStatus
from geofishing_api.time import isoformat, utc_now

ADMIN_ID = "00000000-0000-4000-8000-000000000001"


async def auth_headers(client) -> dict[str, str]:
    auth = await login(client, "admin@example.com", "AdminPassword123!")
    return {"Authorization": f"Bearer {auth['access_token']}"}


async def create_active_user(services, name: str = "Other Angler") -> tuple[str, dict[str, str]]:
    user_id = str(uuid4())
    admin = await services.users.get(ADMIN_ID)
    now = isoformat(utc_now())
    await services.users.create({
        "id": user_id,
        "name": name,
        "email": f"{user_id}@example.com",
        "password_hash": admin["password_hash"],
        "status": UserStatus.ACTIVE,
        "role": UserRole.USER,
        "email_verified_at": now,
        "created_at": now,
        "updated_at": now,
    })
    token, _ = services.security.create_access_token(user_id, UserRole.USER)
    return user_id, {"Authorization": f"Bearer {token}"}


async def upload_media(client, headers, kind: str, body: bytes = b"image-bytes") -> dict:
    media_id = str(uuid4())
    response = await client.put(
        f"/api/v1/me/media/{kind}/{media_id}",
        headers=headers,
        files={"file": (f"{kind}.jpg", body, "image/jpeg")},
    )
    assert response.status_code == 200, response.text
    return response.json()


async def test_profile_edit_updates_only_the_fields_it_names(context):
    client, _ = context
    headers = await auth_headers(client)

    saved = await client.patch(
        "/api/v1/me",
        headers=headers,
        json={"name": "  Zalo  ", "bio": "  Feeder angler on the Mtkvari.  "},
    )
    assert saved.status_code == 200, saved.text
    assert saved.json()["name"] == "Zalo"
    assert saved.json()["bio"] == "Feeder angler on the Mtkvari."

    # The settings form saves one field at a time; the other must survive untouched.
    bio_only = await client.patch("/api/v1/me", headers=headers, json={"bio": "Now on the lake."})
    assert bio_only.status_code == 200
    assert bio_only.json() == {**saved.json(), "bio": "Now on the lake.",
                               "updated_at": bio_only.json()["updated_at"]}

    empty = await client.patch("/api/v1/me", headers=headers, json={})
    assert empty.status_code == 200
    assert empty.json()["name"] == "Zalo"
    assert empty.json()["bio"] == "Now on the lake."

    # `/auth/me` is what the app calls to restore a session, so the edit must show there.
    me = await client.get("/api/v1/auth/me", headers=headers)
    assert me.json()["name"] == "Zalo"
    assert me.json()["bio"] == "Now on the lake."


@pytest.mark.parametrize(
    "body",
    [
        {"name": "   "},
        {"name": "x" * 101},
        {"bio": "x" * 281},
        {"nickname": "Zalo"},
    ],
)
async def test_profile_edit_rejects_unusable_input(context, body):
    client, _ = context
    headers = await auth_headers(client)
    response = await client.patch("/api/v1/me", headers=headers, json=body)
    assert response.status_code == 422, response.text


async def test_profile_edit_requires_a_session(context):
    client, _ = context
    response = await client.patch("/api/v1/me", json={"bio": "Anonymous"})
    assert response.status_code == 401


@pytest.mark.parametrize("path", ["/privacy", "/account-deletion", "/terms"])
async def test_store_policy_pages_are_public(context, path):
    client, _ = context
    response = await client.get(path)
    assert response.status_code == 200
    assert "GeoFishing" in response.text


@pytest.mark.parametrize("kind", ["avatar", "cover"])
async def test_profile_image_round_trips_through_the_shared_photo_route(context, kind):
    client, services = context
    headers = await auth_headers(client)

    saved = await upload_media(client, headers, kind, b"first-bytes")
    media_id = saved[f"{kind}_media_id"]
    assert media_id is not None
    assert saved[f"{kind}_updated_at"] is not None

    content = await client.get(f"/api/v1/photos/{media_id}/content", headers=headers)
    assert content.status_code == 200
    assert content.content == b"first-bytes"
    assert content.headers["content-type"].startswith("image/jpeg")
    assert content.headers["cache-control"].startswith("private")

    # Another active member sees the picture: it is the identity on shared content.
    _, other_headers = await create_active_user(services)
    assert (
        await client.get(f"/api/v1/photos/{media_id}/content", headers=other_headers)
    ).status_code == 200
    # A stranger with no session does not.
    assert (await client.get(f"/api/v1/photos/{media_id}/content")).status_code == 401


@pytest.mark.parametrize("kind", ["avatar", "cover"])
async def test_replacing_a_profile_image_busts_the_cache_and_drops_the_old_object(
    context, kind
):
    client, services = context
    headers = await auth_headers(client)

    first = await upload_media(client, headers, kind, b"first-bytes")
    second = await upload_media(client, headers, kind, b"second-bytes")

    old_id = first[f"{kind}_media_id"]
    new_id = second[f"{kind}_media_id"]
    assert old_id != new_id
    # The version is what a client caches under, so a replacement must move it.
    assert second[f"{kind}_updated_at"] != first[f"{kind}_updated_at"]

    fresh = await client.get(f"/api/v1/photos/{new_id}/content", headers=headers)
    assert fresh.content == b"second-bytes"
    # The superseded object is gone: nothing points at it, so it may not stay billable.
    assert (
        await client.get(f"/api/v1/photos/{old_id}/content", headers=headers)
    ).status_code == 404
    assert await services.photos.get(f"users/{ADMIN_ID}/{kind}/{old_id}") is None


async def test_the_two_profile_image_slots_are_independent(context):
    client, _ = context
    headers = await auth_headers(client)

    await upload_media(client, headers, "avatar", b"face")
    both = await upload_media(client, headers, "cover", b"lake")

    assert both["avatar_media_id"] != both["cover_media_id"]
    avatar = await client.get(
        f"/api/v1/photos/{both['avatar_media_id']}/content", headers=headers
    )
    cover = await client.get(
        f"/api/v1/photos/{both['cover_media_id']}/content", headers=headers
    )
    assert (avatar.content, cover.content) == (b"face", b"lake")


async def test_retrying_one_upload_id_does_not_strand_its_bytes(context):
    """The key is derived from the id, so a retry overwrites rather than duplicates."""
    client, services = context
    headers = await auth_headers(client)
    media_id = str(uuid4())

    for body in (b"attempt-one", b"attempt-two"):
        response = await client.put(
            f"/api/v1/me/media/avatar/{media_id}",
            headers=headers,
            files={"file": ("avatar.jpg", body, "image/jpeg")},
        )
        assert response.status_code == 200, response.text

    stored = await services.photos.get(f"users/{ADMIN_ID}/avatar/{media_id}")
    assert stored is not None and stored.body == b"attempt-two"
    served = await client.get(f"/api/v1/photos/{media_id}/content", headers=headers)
    assert served.content == b"attempt-two"


@pytest.mark.parametrize("kind", ["avatar", "cover"])
async def test_removing_a_profile_image_clears_the_pointer_and_the_object(context, kind):
    client, services = context
    headers = await auth_headers(client)
    saved = await upload_media(client, headers, kind)
    media_id = saved[f"{kind}_media_id"]

    cleared = await client.delete(f"/api/v1/me/media/{kind}", headers=headers)
    assert cleared.status_code == 200, cleared.text
    assert cleared.json()[f"{kind}_media_id"] is None
    assert cleared.json()[f"{kind}_updated_at"] is None
    assert (
        await client.get(f"/api/v1/photos/{media_id}/content", headers=headers)
    ).status_code == 404
    assert await services.photos.get(f"users/{ADMIN_ID}/{kind}/{media_id}") is None

    # Removing an image that is not there is the same, already-reached state.
    assert (await client.delete(f"/api/v1/me/media/{kind}", headers=headers)).status_code == 200


@pytest.mark.parametrize(
    ("filename", "content_type", "body", "expected"),
    [
        ("clip.mp4", "video/mp4", b"video", 415),
        ("avatar.gif", "image/gif", b"gif", 415),
        ("avatar.jpg", "image/jpeg", b"", 422),
    ],
)
async def test_profile_image_upload_rejects_what_it_cannot_draw(
    context, filename, content_type, body, expected
):
    client, _ = context
    headers = await auth_headers(client)
    response = await client.put(
        f"/api/v1/me/media/avatar/{uuid4()}",
        headers=headers,
        files={"file": (filename, body, content_type)},
    )
    assert response.status_code == expected, response.text


async def test_profile_image_upload_holds_its_own_ceiling(context):
    client, services = context
    headers = await auth_headers(client)
    limit = services.settings.max_profile_image_bytes

    response = await client.put(
        f"/api/v1/me/media/avatar/{uuid4()}",
        headers=headers,
        files={"file": ("avatar.jpg", b"x" * (limit + 1), "image/jpeg")},
    )
    assert response.status_code == 413
    # A trip photo may be far larger, so the two ceilings must not be the same number.
    assert limit < services.settings.max_photo_bytes


async def test_an_unknown_profile_image_slot_is_refused(context):
    client, _ = context
    headers = await auth_headers(client)
    response = await client.put(
        f"/api/v1/me/media/banner/{uuid4()}",
        headers=headers,
        files={"file": ("banner.jpg", b"bytes", "image/jpeg")},
    )
    assert response.status_code == 422


async def test_a_member_cannot_write_another_members_profile(context):
    """Every write is scoped to the caller: there is no user id to address."""
    client, services = context
    headers = await auth_headers(client)
    other_id, other_headers = await create_active_user(services)

    await upload_media(client, other_headers, "avatar", b"their-face")
    await client.patch("/api/v1/me", headers=headers, json={"name": "Renamed"})

    them = await services.users.get(other_id)
    assert them["name"] == "Other Angler"
    assert them["avatar_media_id"] is not None
    assert (await services.users.get(ADMIN_ID))["avatar_media_id"] is None


async def test_account_deletion_erases_owned_data_and_preserves_a_group_for_members(context):
    client, services = context
    member_id, member_headers = await create_active_user(services, "Leaving Angler")
    other_id, other_headers = await create_active_user(services, "Remaining Angler")
    avatar = await upload_media(client, member_headers, "avatar", b"private-face")
    now = isoformat(utc_now())
    chat_id = str(uuid4())
    message_id = str(uuid4())
    trip_id = str(uuid4())
    trip = await client.post(
        "/api/v1/trips", headers=other_headers,
        json={
            "id": trip_id,
            "spot_name": "Tbilisi Sea",
            "fishing_mode": "shore",
            "latitude": 41.742,
            "longitude": 44.847,
            "participant_ids": [member_id],
            "target_species": ["Carp"],
            "equipment": "Feeder rod",
            "baits": ["Corn"],
            "notes": "",
            "started_at": "2026-08-20T08:00:00Z",
            "finished_at": "2026-08-20T12:00:00Z",
        },
    )
    assert trip.status_code == 201, trip.text
    await services.db.batch([
        (
            "INSERT INTO chats(id,kind,title,created_by_user_id,created_at,updated_at) "
            "VALUES(?,?,?,?,?,?)",
            (chat_id, "group", "Weekend anglers", member_id, now, now),
        ),
        (
            "INSERT INTO chat_members(chat_id,user_id,role,joined_at) VALUES(?,?,?,?)",
            (chat_id, member_id, "owner", now),
        ),
        (
            "INSERT INTO chat_members(chat_id,user_id,role,joined_at) VALUES(?,?,?,?)",
            (chat_id, other_id, "member", now),
        ),
        (
            "INSERT INTO chat_messages(id,chat_id,message_seq,author_user_id,body,attachment_count,"
            "create_payload_hash,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)",
            (message_id, chat_id, 1, member_id, "Delete me", 0, "a" * 64, now, now),
        ),
    ])

    deleted = await client.request(
        "DELETE", "/api/v1/me", headers=member_headers,
        json={"current_password": "AdminPassword123!"},
    )
    assert deleted.status_code == 200, deleted.text
    assert await services.users.get(member_id) is None
    assert await services.photos.get(
        f"users/{member_id}/avatar/{avatar['avatar_media_id']}"
    ) is None
    assert await services.db.fetch_one("SELECT * FROM chat_messages WHERE id=?", (message_id,)) is None
    owner = await services.db.fetch_one(
        "SELECT user_id,role FROM chat_members WHERE chat_id=? AND user_id=?", (chat_id, other_id)
    )
    assert owner == {"user_id": other_id, "role": "owner"}
    trip_after = await client.get(f"/api/v1/trips/{trip_id}", headers=other_headers)
    assert trip_after.status_code == 200, trip_after.text
    assert trip_after.json()["trip"]["participant_members"] == []
    assert (await client.get("/api/v1/auth/me", headers=member_headers)).status_code == 401


async def test_a_suspended_members_picture_leaves_the_shared_surfaces(context):
    """Suspension already retracts trips and comments; the picture goes with them."""
    client, services = context
    other_id, other_headers = await create_active_user(services)
    saved = await upload_media(client, other_headers, "avatar", b"their-face")
    media_id = saved["avatar_media_id"]

    headers = await auth_headers(client)
    assert (
        await client.get(f"/api/v1/photos/{media_id}/content", headers=headers)
    ).status_code == 200

    await services.users.transition_status(
        other_id, UserStatus.ACTIVE, UserStatus.SUSPENDED, isoformat(utc_now())
    )
    assert (
        await client.get(f"/api/v1/photos/{media_id}/content", headers=headers)
    ).status_code == 404


async def test_the_picture_travels_with_the_author_on_shared_content(context):
    """An avatar is only worth having if it renders wherever the member is named."""
    client, services = context
    headers = await auth_headers(client)
    saved = await upload_media(client, headers, "avatar", b"face")
    media_id = saved["avatar_media_id"]
    version = saved["avatar_updated_at"]

    trip_id = str(uuid4())
    created = await client.post(
        "/api/v1/trips",
        headers=headers,
        json={
            "id": trip_id,
            "spot_name": "Tbilisi Sea",
            "fishing_mode": "shore",
            "latitude": 41.742,
            "longitude": 44.847,
            "target_species": ["Carp"],
            "equipment": "Feeder rod",
            "baits": ["Corn"],
            "notes": "",
            "started_at": "2026-08-20T08:00:00Z",
            "finished_at": "2026-08-20T12:00:00Z",
        },
    )
    assert created.status_code == 201, created.text

    _, other_headers = await create_active_user(services)
    expected = {"id": ADMIN_ID, "name": "Admin", "avatar_media_id": media_id,
                "avatar_version": version}

    feed = await client.get("/api/v1/trips", headers=other_headers)
    assert feed.json()["items"][0]["author"] == expected

    points = await client.get("/api/v1/trips/points", headers=other_headers)
    assert points.json()["items"][0]["author"] == expected

    detail = await client.get(f"/api/v1/trips/{trip_id}", headers=other_headers)
    assert detail.json()["trip"]["author"] == expected

    comment = await client.post(
        f"/api/v1/trips/{trip_id}/comments",
        headers=headers,
        json={"id": str(uuid4()), "body": "Good day."},
    )
    assert comment.status_code == 201, comment.text
    assert comment.json()["author"] == expected

    thread = await client.get(f"/api/v1/trips/{trip_id}/comments", headers=other_headers)
    assert thread.json()["items"][0]["comment"]["author"] == expected

    directory = await client.get("/api/v1/members", headers=other_headers)
    assert directory.json()["items"] == [expected]


async def test_a_tagged_companion_carries_no_frozen_picture(context):
    """The companion list is a stored name snapshot, so it must not pin an image id.

    Pinning one would keep serving a companion's old picture after they changed it.
    """
    client, services = context
    headers = await auth_headers(client)
    companion_id, companion_headers = await create_active_user(services, "Companion")
    await upload_media(client, companion_headers, "avatar", b"their-face")

    created = await client.post(
        "/api/v1/trips",
        headers=headers,
        json={
            "id": str(uuid4()),
            "spot_name": "Tbilisi Sea",
            "fishing_mode": "shore",
            "latitude": 41.742,
            "longitude": 44.847,
            "participant_ids": [companion_id],
            "target_species": ["Carp"],
            "equipment": "Feeder rod",
            "baits": ["Corn"],
            "notes": "",
            "started_at": "2026-08-20T08:00:00Z",
            "finished_at": "2026-08-20T12:00:00Z",
        },
    )
    assert created.status_code == 201, created.text
    assert created.json()["participant_members"] == [
        {"id": companion_id, "name": "Companion",
         "avatar_media_id": None, "avatar_version": None}
    ]
