import asyncio
import json
from datetime import timedelta
from types import SimpleNamespace
from uuid import UUID

import pytest
from pydantic import SecretStr

from geofishing_api.chat_push import MAX_RECEIPT_ATTEMPTS, check_push_receipts, drain_push_outbox
from geofishing_api.chat_repository import COMMUNITY_CHAT_ID, ChatError, ChatRepository
from geofishing_api.db.base import QueryResult
from geofishing_api.enums import UserRole, UserStatus
from geofishing_api.time import isoformat, parse_datetime, utc_now

GROUP_ID = "10000000-0000-4000-8000-000000000001"
MESSAGE_ID = "20000000-0000-4000-8000-000000000001"
REPLY_ID = "20000000-0000-4000-8000-000000000002"
DIRECT_MESSAGE_ID = "20000000-0000-4000-8000-000000000003"
MEMBER_ID = "30000000-0000-4000-8000-000000000001"
OTHER_ID = "30000000-0000-4000-8000-000000000002"
OUTSIDER_ID = "30000000-0000-4000-8000-000000000003"
PUSH_MESSAGE_ID = "20000000-0000-4000-8000-000000000020"
MODERATION_MESSAGE_ID = "20000000-0000-4000-8000-000000000030"
SUSPENSION_MESSAGE_ID = "20000000-0000-4000-8000-000000000031"
RACING_MESSAGE_ID = "20000000-0000-4000-8000-000000000040"
COMPETING_MESSAGE_ID = "20000000-0000-4000-8000-000000000041"
SUSPENDED_EVENT_MESSAGE_ID = "20000000-0000-4000-8000-000000000042"
MEDIA_MESSAGE_IDS = [f"50000000-0000-4000-8000-{index:012d}" for index in range(1, 5)]
MEDIA_ATTACHMENT_IDS = [f"60000000-0000-4000-8000-{index:012d}" for index in range(1, 5)]


async def test_image_preview_is_private_immutable_and_purged_with_original(chat_context):
    client, services, admin, member, other = chat_context
    await create_group(client, services, admin, member, other)
    original = b"\xff\xd8\xff" + b"full-resolution" * 100
    preview = b"\xff\xd8\xffsmall-preview"
    upload_path = (
        f"/api/v1/chats/{GROUP_ID}/messages/{MESSAGE_ID}/attachments/{MEDIA_ATTACHMENT_IDS[0]}"
    )
    content_path = f"/api/v1/chats/{GROUP_ID}/attachments/{MEDIA_ATTACHMENT_IDS[0]}/content"
    form = {
        "kind": "image",
        "file_name": "photo.jpg",
        "content_type": "image/jpeg",
        "width": "1920",
        "height": "1080",
    }
    files = {
        "file": ("photo.jpg", original, "image/jpeg"),
        "preview": ("preview.jpg", preview, "image/jpeg"),
    }
    headers = authorization(services, admin)
    upload = await client.put(upload_path, headers=headers, data=form, files=files)
    assert upload.status_code == 200, upload.text
    assert upload.json()["preview_byte_size"] == len(preview)
    retry = await client.put(upload_path, headers=headers, data=form, files=files)
    assert retry.json() == upload.json()
    conflict = await client.put(
        upload_path,
        headers=headers,
        data=form,
        files={
            **files,
            "preview": ("preview.jpg", preview + b"changed", "image/jpeg"),
        },
    )
    assert conflict.status_code == 409
    assert (await client.get(content_path + "?variant=preview", headers=headers)).status_code == 404
    sent = await client.post(
        f"/api/v1/chats/{GROUP_ID}/messages",
        headers=headers,
        json={
            "id": MESSAGE_ID,
            "body": None,
            "attachment_ids": [MEDIA_ATTACHMENT_IDS[0]],
        },
    )
    assert sent.status_code == 201, sent.text
    assert sent.json()["attachments"][0]["preview_byte_size"] == len(preview)
    full = await client.get(content_path, headers=authorization(services, member))
    small = await client.get(
        content_path + "?variant=preview", headers=authorization(services, member)
    )
    assert full.content == original
    assert small.content == preview
    assert small.headers["etag"] != full.headers["etag"]
    assert small.headers["cache-control"].startswith("private")
    assert (await client.head(content_path + "?variant=preview", headers=headers)).headers[
        "content-length"
    ] == str(len(preview))
    assert (
        await client.get(
            content_path + "?variant=preview",
            headers={**headers, "If-None-Match": small.headers["etag"]},
        )
    ).status_code == 304
    outsider = await add_user(services, OUTSIDER_ID, "preview-outsider@example.com", "Outsider")
    assert (
        await client.get(
            content_path + "?variant=preview", headers=authorization(services, outsider)
        )
    ).status_code == 404
    unsent = await client.delete(
        f"/api/v1/chats/{GROUP_ID}/messages/{MESSAGE_ID}?expected_version=1", headers=headers
    )
    assert unsent.status_code == 200, unsent.text
    denied = await client.get(
        content_path + "?variant=preview",
        headers={**headers, "If-None-Match": small.headers["etag"]},
    )
    assert denied.status_code == 404
    attachment = await services.chats.attachment_by_id(MEDIA_ATTACHMENT_IDS[0])
    from geofishing_api.maintenance import purge_chat_retention

    await services.db.execute(
        "UPDATE chat_attachments SET retain_until=? WHERE id=?",
        (isoformat(utc_now() - timedelta(days=1)), MEDIA_ATTACHMENT_IDS[0]),
    )
    await purge_chat_retention(services)
    assert await services.photos.get(attachment["storage_key"]) is None
    assert await services.photos.get(attachment["storage_key"] + ".preview") is None


@pytest.mark.parametrize(
    "preview,content_type",
    [
        (b"not a jpeg", "image/jpeg"),
        (b"\xff\xd8\xff" + b"x" * 262144, "image/jpeg"),
        (b"\xff\xd8\xff", "text/plain"),
    ],
    ids=["invalid-signature", "oversized-preview", "invalid-mime"],
)
async def test_invalid_preview_is_rejected_without_storing_an_attachment(
    chat_context, preview, content_type
):
    client, services, admin, member, other = chat_context
    await create_group(client, services, admin, member, other)
    response = await client.put(
        f"/api/v1/chats/{GROUP_ID}/messages/{MESSAGE_ID}/attachments/{MEDIA_ATTACHMENT_IDS[0]}",
        headers=authorization(services, admin),
        data={"kind": "image", "file_name": "photo.jpg", "content_type": "image/jpeg"},
        files={
            "file": ("photo.jpg", b"\xff\xd8\xfffull", "image/jpeg"),
            "preview": ("preview.jpg", preview, content_type),
        },
    )
    assert response.status_code in (415, 422)
    assert await services.chats.attachment_by_id(MEDIA_ATTACHMENT_IDS[0]) is None


async def test_message_enrichment_uses_one_database_round_trip(chat_context):
    client, services, admin, member, other = chat_context
    await create_group(client, services, admin, member, other)
    headers = authorization(services, admin)
    for message_id, body, reply_id in [
        (MESSAGE_ID, "First", None),
        (REPLY_ID, "Reply", MESSAGE_ID),
    ]:
        response = await client.post(
            f"/api/v1/chats/{GROUP_ID}/messages",
            headers=headers,
            json={
                "id": message_id,
                "body": body,
                "reply_to_message_id": reply_id,
            },
        )
        assert response.status_code == 201, response.text
    inner = services.chats.db
    calls = []

    class CountingDatabase:
        async def fetch_one(self, sql, params=()):
            calls.append("fetch_one")
            return await inner.fetch_one(sql, params)

        async def fetch_all(self, sql, params=()):
            calls.append("fetch_all")
            return await inner.fetch_all(sql, params)

        async def batch(self, statements):
            calls.append("batch")
            return await inner.batch(statements)

    items, _, _ = await ChatRepository(CountingDatabase()).messages(
        GROUP_ID, member["id"], None, 40
    )
    assert calls == ["fetch_one", "fetch_all", "batch"]
    assert items[0]["reply_to"]["body"] == "First"
    assert items[0]["body"] == "Reply"


async def add_user(services, user_id: str, email: str, name: str) -> dict:
    now = isoformat(utc_now())
    admin = await services.users.by_email("admin@example.com")
    return await services.users.create(
        {
            "id": user_id,
            "name": name,
            "email": email,
            "password_hash": admin["password_hash"],
            "status": UserStatus.ACTIVE,
            "role": UserRole.USER,
            "email_verified_at": now,
            "created_at": now,
            "updated_at": now,
        }
    )


def authorization(services, user: dict) -> dict[str, str]:
    token, _ = services.security.create_access_token(user["id"], user["role"])
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
async def chat_context(context):
    client, services = context
    admin = await services.users.by_email("admin@example.com")
    member = await add_user(services, MEMBER_ID, "chat-member@example.com", "Member")
    other = await add_user(services, OTHER_ID, "chat-other@example.com", "Other")
    return client, services, admin, member, other


async def create_group(client, services, admin, member, other):
    response = await client.post(
        "/api/v1/chats/group",
        headers=authorization(services, admin),
        json={"id": GROUP_ID, "title": "River team", "member_ids": [member["id"], other["id"]]},
    )
    assert response.status_code == 201, response.text
    return response.json()


async def make_push_outbox_due(services) -> None:
    """Advance the intentional chat debounce when a test is about provider delivery."""
    await services.db.execute(
        "UPDATE chat_push_outbox SET available_at=? WHERE delivered_at IS NULL",
        ("2000-01-01T00:00:00.000Z",),
    )


async def test_attachment_upload_send_authorized_ranges_and_unsend(chat_context):
    client, services, admin, member, other = chat_context
    await create_group(client, services, admin, member, other)
    outsider = await add_user(services, OUTSIDER_ID, "chat-outsider@example.com", "Outsider")
    media = [
        {
            "kind": "image",
            "file_name": "catch\u202e.jpg",
            "expected_name": "catch.jpg",
            "content_type": "image/jpeg",
            "body": b"\xff\xd8\xff\xe0chat-image",
            "width": "640",
            "height": "480",
        },
        {
            "kind": "video",
            "file_name": "release.mp4",
            "expected_name": "release.mp4",
            "content_type": "video/mp4",
            "body": b"\x00\x00\x00\x18ftypisomchat-video",
            "width": "1280",
            "height": "720",
            "duration_ms": "1500",
        },
        {
            "kind": "voice",
            "file_name": "voice.webm",
            "expected_name": "voice.webm",
            "content_type": "audio/webm",
            "body": b"\x1aE\xdf\xa3chat-voice",
            "duration_ms": "1200",
        },
        {
            "kind": "file",
            "file_name": "rules.pdf",
            "expected_name": "rules.pdf",
            "content_type": "application/pdf",
            "body": b"%PDF-1.7\n%%EOF\n",
        },
    ]

    for index, item in enumerate(media):
        message_id = MEDIA_MESSAGE_IDS[index]
        attachment_id = MEDIA_ATTACHMENT_IDS[index]
        form = {
            "kind": item["kind"],
            "file_name": item["file_name"],
            "content_type": item["content_type"],
            **{
                key: value
                for key, value in item.items()
                if key in {"width", "height", "duration_ms"}
            },
        }
        upload = await client.put(
            f"/api/v1/chats/{GROUP_ID}/messages/{message_id}/attachments/{attachment_id}",
            headers=authorization(services, admin),
            data=form,
            files={"file": (item["file_name"], item["body"], item["content_type"])},
        )
        assert upload.status_code == 200, upload.text
        assert upload.json()["id"] == attachment_id
        assert upload.json()["kind"] == item["kind"]
        assert upload.json()["file_name"] == item["expected_name"]

        if index == 0:
            retry = await client.put(
                f"/api/v1/chats/{GROUP_ID}/messages/{message_id}/attachments/{attachment_id}",
                headers=authorization(services, admin),
                data=form,
                files={"file": (item["file_name"], item["body"], item["content_type"])},
            )
            assert retry.status_code == 200
            assert retry.json() == upload.json()

        sent = await client.post(
            f"/api/v1/chats/{GROUP_ID}/messages",
            headers=authorization(services, admin),
            json={
                "id": message_id,
                "body": None,
                "reply_to_message_id": None,
                "attachment_ids": [attachment_id],
            },
        )
        assert sent.status_code == 201, sent.text
        assert sent.json()["body"] is None
        assert sent.json()["attachments"] == [upload.json()]

    image_content_path = f"/api/v1/chats/{GROUP_ID}/attachments/{MEDIA_ATTACHMENT_IDS[0]}/content"
    complete = await client.get(image_content_path, headers=authorization(services, member))
    assert complete.status_code == 200
    assert complete.content == media[0]["body"]
    assert complete.headers["accept-ranges"] == "bytes"
    assert complete.headers["cache-control"].startswith("private")
    assert complete.headers["x-content-type-options"] == "nosniff"

    partial = await client.get(
        image_content_path,
        headers={**authorization(services, member), "Range": "bytes=1-4"},
    )
    assert partial.status_code == 206
    assert partial.content == media[0]["body"][1:5]
    assert partial.headers["content-range"] == f"bytes 1-4/{len(media[0]['body'])}"
    head = await client.head(
        image_content_path,
        headers={**authorization(services, member), "Range": "bytes=-4"},
    )
    assert head.status_code == 206
    assert head.content == b""
    assert head.headers["content-length"] == "4"
    assert (
        await client.get(image_content_path, headers=authorization(services, outsider))
    ).status_code == 404

    file_content = await client.get(
        f"/api/v1/chats/{GROUP_ID}/attachments/{MEDIA_ATTACHMENT_IDS[3]}/content",
        headers=authorization(services, member),
    )
    assert file_content.status_code == 200
    assert file_content.headers["content-disposition"].startswith("attachment;")
    assert file_content.headers["content-security-policy"] == "sandbox; default-src 'none'"

    storage_row = await services.db.fetch_one(
        "SELECT storage_key,status FROM chat_attachments WHERE id=?",
        (MEDIA_ATTACHMENT_IDS[0],),
    )
    assert storage_row["storage_key"].startswith("chat-attachments/")
    assert admin["id"] not in storage_row["storage_key"]
    assert storage_row["status"] == "attached"

    unsent = await client.delete(
        f"/api/v1/chats/{GROUP_ID}/messages/{MEDIA_MESSAGE_IDS[0]}?expected_version=1",
        headers=authorization(services, admin),
    )
    assert unsent.status_code == 200
    assert unsent.json()["attachments"] == []
    assert (
        await client.get(image_content_path, headers=authorization(services, member))
    ).status_code == 404
    retained = await services.db.fetch_one(
        "SELECT status,position,retain_until FROM chat_attachments WHERE id=?",
        (MEDIA_ATTACHMENT_IDS[0],),
    )
    assert retained["status"] == "retained"
    assert retained["position"] is None
    assert retained["retain_until"] is not None


async def test_attachment_rejects_mime_mismatch_before_storage(chat_context):
    client, services, admin, member, other = chat_context
    await create_group(client, services, admin, member, other)
    attachment_id = "60000000-0000-4000-8000-000000000099"
    response = await client.put(
        f"/api/v1/chats/{GROUP_ID}/messages/{MEDIA_MESSAGE_IDS[0]}/attachments/{attachment_id}",
        headers=authorization(services, admin),
        data={
            "kind": "image",
            "file_name": "not-an-image.jpg",
            "content_type": "image/jpeg",
        },
        files={"file": ("not-an-image.jpg", b"%PDF-1.7\n%%EOF", "image/jpeg")},
    )
    assert response.status_code == 415
    assert (
        await services.db.fetch_one("SELECT id FROM chat_attachments WHERE id=?", (attachment_id,))
        is None
    )


async def test_group_message_reply_reaction_edit_unsend_and_report_evidence(chat_context):
    client, services, admin, member, other = chat_context
    group = await create_group(client, services, admin, member, other)
    assert group["viewer_role"] == "owner"
    assert len(group["members"]) == 3
    identical_group_retry = await client.post(
        "/api/v1/chats/group",
        headers=authorization(services, admin),
        json={
            "id": GROUP_ID,
            "title": "River team",
            "member_ids": [member["id"], other["id"]],
        },
    )
    assert identical_group_retry.status_code == 201
    changed_group_retry = await client.post(
        "/api/v1/chats/group",
        headers=authorization(services, admin),
        json={
            "id": GROUP_ID,
            "title": "Different team",
            "member_ids": [member["id"], other["id"]],
        },
    )
    assert changed_group_retry.status_code == 409

    sent = await client.post(
        f"/api/v1/chats/{GROUP_ID}/messages",
        headers=authorization(services, admin),
        json={"id": MESSAGE_ID, "body": "Original evidence", "reply_to_message_id": None},
    )
    assert sent.status_code == 201, sent.text
    assert sent.json()["message_sequence"] == 1

    same_retry = await client.post(
        f"/api/v1/chats/{GROUP_ID}/messages",
        headers=authorization(services, admin),
        json={"id": MESSAGE_ID, "body": "Original evidence", "reply_to_message_id": None},
    )
    assert same_retry.status_code == 201
    changed_retry = await client.post(
        f"/api/v1/chats/{GROUP_ID}/messages",
        headers=authorization(services, admin),
        json={"id": MESSAGE_ID, "body": "Different payload", "reply_to_message_id": None},
    )
    assert changed_retry.status_code == 409

    reply = await client.post(
        f"/api/v1/chats/{GROUP_ID}/messages",
        headers=authorization(services, member),
        json={"id": REPLY_ID, "body": "Reply", "reply_to_message_id": MESSAGE_ID},
    )
    assert reply.status_code == 201, reply.text
    reacted = await client.put(
        f"/api/v1/chats/{GROUP_ID}/messages/{REPLY_ID}/reaction",
        headers=authorization(services, other),
        json={"reaction": "love"},
    )
    assert reacted.status_code == 200
    assert reacted.json()["reactions"] == [{"reaction": "love", "count": 1}]

    edited = await client.patch(
        f"/api/v1/chats/{GROUP_ID}/messages/{MESSAGE_ID}",
        headers=authorization(services, admin),
        json={"body": "Edited evidence", "expected_version": 1},
    )
    assert edited.status_code == 200, edited.text
    assert edited.json()["version"] == 2
    unsent = await client.delete(
        f"/api/v1/chats/{GROUP_ID}/messages/{MESSAGE_ID}?expected_version=2",
        headers=authorization(services, admin),
    )
    assert unsent.status_code == 200, unsent.text
    assert unsent.json()["body"] is None

    page = await client.get(
        f"/api/v1/chats/{GROUP_ID}/messages", headers=authorization(services, member)
    )
    assert page.status_code == 200, page.text
    reply_after_unsend = next(item for item in page.json()["items"] if item["id"] == REPLY_ID)
    assert reply_after_unsend["reply_to"]["body"] is None
    assert reply_after_unsend["reply_to"]["unsent_at"] is not None

    report = await client.post(
        f"/api/v1/chats/{GROUP_ID}/messages/{MESSAGE_ID}/reports",
        headers=authorization(services, member),
        json={"category": "harassment", "details": "Please review"},
    )
    assert report.status_code == 201, report.text
    report_retry = await client.post(
        f"/api/v1/chats/{GROUP_ID}/messages/{MESSAGE_ID}/reports",
        headers=authorization(services, member),
        json={"category": "harassment", "details": "Please review"},
    )
    assert report_retry.status_code == 201
    assert report_retry.json()["id"] == report.json()["id"]
    changed_report_retry = await client.post(
        f"/api/v1/chats/{GROUP_ID}/messages/{MESSAGE_ID}/reports",
        headers=authorization(services, member),
        json={"category": "spam", "details": "Changed retry"},
    )
    assert changed_report_retry.status_code == 409
    detail = await client.get(
        f"/api/v1/admin/chat-reports/{report.json()['id']}",
        headers=authorization(services, admin),
    )
    assert detail.status_code == 200, detail.text
    assert detail.json()["reported_message"]["content"] == "Edited evidence"
    assert len(detail.json()["surrounding_context"]) <= 8
    suspend_admin = await client.post(
        f"/api/v1/admin/chat-reports/{report.json()['id']}/suspend",
        headers=authorization(services, admin),
    )
    assert suspend_admin.status_code == 409
    assert (await services.users.get(admin["id"]))["status"] == "active"

    outbox = await services.db.fetch_all("SELECT * FROM chat_push_outbox")
    # Consecutive messages waiting for delivery become one room burst instead of one
    # tray item per message.
    assert len(outbox) == 1
    assert {row["target_user_id"] for row in outbox} == {"*"}
    assert outbox[0]["notification_count"] == 2
    assert outbox[0]["first_event_seq"] < outbox[0]["event_seq"]
    assert parse_datetime(outbox[0]["available_at"]) > utc_now()


async def test_community_is_default_muted_and_read_does_not_emit_hot_room_event(chat_context):
    client, services, admin, member, _ = chat_context
    before = await client.get(
        f"/api/v1/chats/{COMMUNITY_CHAT_ID}", headers=authorization(services, member)
    )
    assert before.status_code == 200
    assert before.json()["muted"] is True

    sent = await client.post(
        f"/api/v1/chats/{COMMUNITY_CHAT_ID}/messages",
        headers=authorization(services, admin),
        json={
            "id": "20000000-0000-4000-8000-000000000010",
            "body": "Community update",
            "reply_to_message_id": None,
        },
    )
    assert sent.status_code == 201, sent.text
    latest_event = sent.json()["message_sequence"]
    read = await client.put(
        f"/api/v1/chats/{COMMUNITY_CHAT_ID}/read",
        headers=authorization(services, member),
        json={"last_read_message_sequence": 1},
    )
    assert read.status_code == 204
    after_read = await client.get(
        f"/api/v1/chats/{COMMUNITY_CHAT_ID}", headers=authorization(services, member)
    )
    assert after_read.json()["muted"] is True
    assert after_read.json()["latest_event_sequence"] == latest_event

    unmuted = await client.patch(
        f"/api/v1/chats/{COMMUNITY_CHAT_ID}/preferences",
        headers=authorization(services, member),
        json={"muted": False},
    )
    assert unmuted.status_code == 200
    assert unmuted.json()["muted"] is False
    messages = await client.get(
        f"/api/v1/chats/{COMMUNITY_CHAT_ID}/messages", headers=authorization(services, member)
    )
    # Community receipts deliberately expose only the author, never every reader.
    assert messages.json()["items"][0]["seen_by_user_ids"] == [admin["id"]]


async def test_realtime_capability_uses_polling_locally_and_tickets_in_worker_mode(chat_context):
    client, services, admin, member, other = chat_context
    await create_group(client, services, admin, member, other)

    local = await client.post(
        f"/api/v1/chats/{GROUP_ID}/socket-ticket",
        headers=authorization(services, admin),
    )
    assert local.status_code == 200, local.text
    assert local.json() == {"realtime_available": False}
    assert await services.db.fetch_one("SELECT COUNT(*) AS count FROM chat_socket_tickets") == {
        "count": 0
    }

    services.chat_realtime_available = True
    worker = await client.post(
        f"/api/v1/chats/{GROUP_ID}/socket-ticket",
        headers=authorization(services, admin),
    )
    assert worker.status_code == 200, worker.text
    assert worker.json()["realtime_available"] is True
    assert worker.json()["socket_url"] == f"ws://test/api/v1/chat-socket/{GROUP_ID}"
    assert worker.json()["ticket"]
    assert worker.json()["expires_at"]
    assert await services.db.fetch_one("SELECT COUNT(*) AS count FROM chat_socket_tickets") == {
        "count": 1
    }


async def test_blocking_disables_direct_reactions_and_socket_tickets_in_both_directions(
    chat_context,
):
    client, services, admin, member, _ = chat_context
    direct = await client.post(
        "/api/v1/chats/direct",
        headers=authorization(services, admin),
        json={"member_id": member["id"]},
    )
    assert direct.status_code == 201
    chat_id = direct.json()["id"]
    message = await client.post(
        f"/api/v1/chats/{chat_id}/messages",
        headers=authorization(services, admin),
        json={"id": DIRECT_MESSAGE_ID, "body": "Hello", "reply_to_message_id": None},
    )
    assert message.status_code == 201
    blocked = await client.put(
        f"/api/v1/chat-blocks/{admin['id']}", headers=authorization(services, member)
    )
    assert blocked.status_code == 204
    admin_details = await client.get(
        f"/api/v1/chats/{chat_id}", headers=authorization(services, admin)
    )
    member_details = await client.get(
        f"/api/v1/chats/{chat_id}", headers=authorization(services, member)
    )
    assert admin_details.json()["direct_interactions_blocked"] is True
    assert admin_details.json()["viewer_has_blocked_peer"] is False
    assert member_details.json()["direct_interactions_blocked"] is True
    assert member_details.json()["viewer_has_blocked_peer"] is True
    for user in (admin, member):
        reaction = await client.put(
            f"/api/v1/chats/{chat_id}/messages/{DIRECT_MESSAGE_ID}/reaction",
            headers=authorization(services, user),
            json={"reaction": "like"},
        )
        assert reaction.status_code == 403
        ticket = await client.post(
            f"/api/v1/chats/{chat_id}/socket-ticket", headers=authorization(services, user)
        )
        assert ticket.status_code == 403


async def test_direct_block_racing_an_attachment_upload_prevents_the_staged_row(chat_context):
    client, services, admin, member, _ = chat_context
    direct = await client.post(
        "/api/v1/chats/direct",
        headers=authorization(services, admin),
        json={"member_id": member["id"]},
    )
    assert direct.status_code == 201
    original_db = services.chats.db

    class RacingDatabase:
        def __getattr__(self, name):
            return getattr(original_db, name)

        async def execute(self, sql, params=()):
            if "INSERT OR IGNORE INTO chat_attachments" in sql:
                services.chats.db = original_db
                await original_db.execute(
                    "INSERT INTO chat_blocks(blocker_user_id,blocked_user_id,created_at) "
                    "VALUES(?,?,?)",
                    (member["id"], admin["id"], isoformat(utc_now())),
                )
            return await original_db.execute(sql, params)

    attachment_id = "40000000-0000-4000-8000-000000000001"
    services.chats.db = RacingDatabase()
    outcome, attachment = await services.chats.save_pending_attachment(
        attachment_id=attachment_id,
        chat_id=direct.json()["id"],
        user_id=admin["id"],
        draft_message_id="50000000-0000-4000-8000-000000000001",
        kind="image",
        file_name="catch.png",
        content_type="image/png",
        byte_size=8,
        sha256_hex="0" * 64,
        storage_key="chat-attachments/racing-block",
        width=1,
        height=1,
        duration_ms=None,
        create_payload_hash="1" * 64,
    )

    assert outcome == "conflict"
    assert attachment is None
    assert (
        await original_db.fetch_one("SELECT id FROM chat_attachments WHERE id=?", (attachment_id,))
        is None
    )


async def test_push_device_registration_transfers_global_token_ownership(chat_context):
    _, services, admin, member, _ = chat_context
    await services.chats.register_device(admin["id"], "physical", "android", "expo-token")
    await services.chats.register_device(member["id"], "physical", "android", "expo-token")
    rows = await services.db.fetch_all(
        "SELECT user_id,device_id,provider_token FROM chat_push_devices"
    )
    assert rows == [
        {"user_id": member["id"], "device_id": "physical", "provider_token": "expo-token"}
    ]


async def test_stale_edit_batch_allocates_no_event(chat_context):
    client, services, admin, member, other = chat_context
    await create_group(client, services, admin, member, other)
    await services.chats.send_message(GROUP_ID, admin["id"], MESSAGE_ID, "Before", None)
    original_db = services.chats.db

    class RacingDatabase:
        def __getattr__(self, name):
            return getattr(original_db, name)

        async def batch(self, statements):
            services.chats.db = original_db
            await original_db.execute(
                "UPDATE chat_messages SET version=version+1 WHERE id=?", (MESSAGE_ID,)
            )
            return await original_db.batch(statements)

    before = await original_db.fetch_one("SELECT next_event_seq FROM chats WHERE id=?", (GROUP_ID,))
    services.chats.db = RacingDatabase()
    with pytest.raises(ChatError) as stale:
        await services.chats.edit_message(GROUP_ID, MESSAGE_ID, admin["id"], "After", 1)
    assert stale.value.status_code == 409
    after = await original_db.fetch_one("SELECT next_event_seq FROM chats WHERE id=?", (GROUP_ID,))
    assert after == before


async def test_concurrent_send_retries_without_sequence_gap(chat_context):
    client, services, admin, member, other = chat_context
    await create_group(client, services, admin, member, other)
    unchanged = await services.chats.add_members(GROUP_ID, admin["id"], [admin["id"]])
    assert len(unchanged["members"]) == 3
    original_db = services.chats.db

    class RacingDatabase:
        def __getattr__(self, name):
            return getattr(original_db, name)

        async def batch(self, statements):
            services.chats.db = original_db
            await services.chats.send_message(
                GROUP_ID,
                member["id"],
                COMPETING_MESSAGE_ID,
                "Competing message",
                None,
            )
            return await original_db.batch(statements)

    services.chats.db = RacingDatabase()
    with pytest.raises(ChatError) as stale:
        await services.chats.send_message(
            GROUP_ID, admin["id"], RACING_MESSAGE_ID, "Retry me", None
        )
    assert stale.value.status_code == 409

    retried = await services.chats.send_message(
        GROUP_ID, admin["id"], RACING_MESSAGE_ID, "Retry me", None
    )
    messages = await original_db.fetch_all(
        "SELECT id,message_seq FROM chat_messages WHERE chat_id=? ORDER BY message_seq",
        (GROUP_ID,),
    )
    assert messages == [
        {"id": COMPETING_MESSAGE_ID, "message_seq": 1},
        {"id": RACING_MESSAGE_ID, "message_seq": 2},
    ]
    assert retried["message_sequence"] == 2


async def test_expired_message_mutations_and_cross_room_access_are_rejected(chat_context):
    client, services, admin, member, other = chat_context
    outsider = await add_user(services, OUTSIDER_ID, "chat-outsider@example.com", "Outsider")
    await create_group(client, services, admin, member, other)
    await services.chats.send_message(GROUP_ID, admin["id"], MESSAGE_ID, "Old message", None)
    await services.db.execute(
        "UPDATE chat_messages SET created_at=? WHERE id=?",
        (isoformat(utc_now() - timedelta(minutes=16)), MESSAGE_ID),
    )
    before = await services.db.fetch_one("SELECT next_event_seq FROM chats WHERE id=?", (GROUP_ID,))

    edit = await client.patch(
        f"/api/v1/chats/{GROUP_ID}/messages/{MESSAGE_ID}",
        headers=authorization(services, admin),
        json={"body": "Too late", "expected_version": 1},
    )
    unsend = await client.delete(
        f"/api/v1/chats/{GROUP_ID}/messages/{MESSAGE_ID}?expected_version=1",
        headers=authorization(services, admin),
    )
    assert edit.status_code == 409
    assert unsend.status_code == 409
    assert (
        await services.db.fetch_one("SELECT next_event_seq FROM chats WHERE id=?", (GROUP_ID,))
        == before
    )

    outsider_headers = authorization(services, outsider)
    assert (
        await client.get(f"/api/v1/chats/{GROUP_ID}", headers=outsider_headers)
    ).status_code == 404
    assert (
        await client.post(
            f"/api/v1/chats/{GROUP_ID}/messages",
            headers=outsider_headers,
            json={
                "id": "20000000-0000-4000-8000-000000000021",
                "body": "Unauthorized",
                "reply_to_message_id": None,
            },
        )
    ).status_code == 404
    assert (
        await client.post(
            f"/api/v1/chats/{GROUP_ID}/messages/{MESSAGE_ID}/reports",
            headers=outsider_headers,
            json={"category": "other", "details": "No access"},
        )
    ).status_code == 404


async def test_suspended_direct_peer_is_anonymized_in_history(chat_context):
    client, services, admin, member, _ = chat_context
    direct = await client.post(
        "/api/v1/chats/direct",
        headers=authorization(services, admin),
        json={"member_id": member["id"]},
    )
    assert direct.status_code == 201
    await services.chats.send_message(
        direct.json()["id"],
        member["id"],
        SUSPENDED_EVENT_MESSAGE_ID,
        "Historical message",
        None,
    )
    await services.db.execute("UPDATE users SET status='suspended' WHERE id=?", (member["id"],))

    details = await client.get(
        f"/api/v1/chats/{direct.json()['id']}", headers=authorization(services, admin)
    )
    assert details.status_code == 200
    assert details.json()["title"] == "Unavailable member"
    peer = next(item for item in details.json()["members"] if item["id"] == member["id"])
    assert peer["name"] == "Unavailable member"
    assert peer["avatar_media_id"] is None
    events = await client.get(
        f"/api/v1/chats/{direct.json()['id']}/events",
        headers=authorization(services, admin),
    )
    assert events.status_code == 200
    created = next(item for item in events.json()["items"] if item["type"] == "message.created")
    assert created["message"]["sender"]["name"] == "Unavailable member"


class FakeExpoResponse:
    def __init__(self, payload: dict, *, status: int = 200) -> None:
        self.payload = payload
        self.status = status

    def json(self) -> dict:
        return self.payload


class QueryBudgetDatabase:
    """Count every D1 statement, including each member of an atomic batch."""

    def __init__(self, inner) -> None:
        self.inner = inner
        self.query_count = 0
        self.max_parameter_count = 0

    def _record(self, params=()) -> None:
        self.query_count += 1
        self.max_parameter_count = max(self.max_parameter_count, len(params))
        assert len(params) <= 100
        assert self.query_count <= 50

    async def execute(self, sql, params=()):
        self._record(params)
        return await self.inner.execute(sql, params)

    async def fetch_one(self, sql, params=()):
        self._record(params)
        return await self.inner.fetch_one(sql, params)

    async def fetch_all(self, sql, params=()):
        self._record(params)
        return await self.inner.fetch_all(sql, params)

    async def batch(self, statements):
        for _, params in statements:
            self._record(params)
        return await self.inner.batch(statements)


async def test_maximum_group_creation_stays_inside_d1_invocation_budget(chat_context):
    _, services, admin, _, _ = chat_context
    now = isoformat(utc_now())
    member_ids = [str(UUID(int=40_000 + index)) for index in range(49)]
    await services.db.batch(
        [
            (
                "INSERT INTO users(id,name,email,password_hash,status,role,email_verified_at,"
                "created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)",
                (
                    member_id,
                    f"Maximum group {index}",
                    f"maximum-group-{index}@example.com",
                    admin["password_hash"],
                    "active",
                    "user",
                    now,
                    now,
                    now,
                ),
            )
            for index, member_id in enumerate(member_ids)
        ]
    )
    budget_db = QueryBudgetDatabase(services.db)
    repository = ChatRepository(budget_db)

    group = await repository.create_group(
        "10000000-0000-4000-8000-000000000050",
        admin["id"],
        "Maximum group",
        member_ids,
    )

    assert len(group["members"]) == 50
    assert budget_db.query_count <= 50
    assert budget_db.max_parameter_count <= 100


async def test_maximum_group_add_stays_inside_d1_invocation_budget(chat_context):
    client, services, admin, member, other = chat_context
    await create_group(client, services, admin, member, other)
    now = isoformat(utc_now())
    member_ids = [str(UUID(int=50_000 + index)) for index in range(47)]
    await services.db.batch(
        [
            (
                "INSERT INTO users(id,name,email,password_hash,status,role,email_verified_at,"
                "created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)",
                (
                    member_id,
                    f"Group addition {index}",
                    f"group-addition-{index}@example.com",
                    admin["password_hash"],
                    "active",
                    "user",
                    now,
                    now,
                    now,
                ),
            )
            for index, member_id in enumerate(member_ids)
        ]
    )
    budget_db = QueryBudgetDatabase(services.db)
    repository = ChatRepository(budget_db)

    group = await repository.add_members(GROUP_ID, admin["id"], member_ids)

    assert len(group["members"]) == 50
    assert budget_db.query_count <= 50
    assert budget_db.max_parameter_count <= 100


async def test_push_delivery_does_not_require_optional_expo_access_token(chat_context):
    _, services, admin, member, _ = chat_context
    services.settings.expo_access_token = None
    await services.chats.set_muted(COMMUNITY_CHAT_ID, member["id"], False)
    await services.chats.register_device(
        member["id"], "optional-auth-device", "android", "ExponentPushToken[optional-auth]"
    )
    await services.chats.send_message(
        COMMUNITY_CHAT_ID, admin["id"], PUSH_MESSAGE_ID, "Optional Expo auth", None
    )
    await make_push_outbox_due(services)

    async def fetcher(_url, **kwargs):
        assert "Authorization" not in kwargs["headers"]
        payload = json.loads(kwargs["body"])[0]
        assert payload["priority"] == "high"
        assert payload["sound"] == "default"
        assert payload["channelId"] == "chat-messages"
        return FakeExpoResponse({"data": [{"status": "ok", "id": "optional-auth-ticket"}]})

    assert await drain_push_outbox(services, fetcher) == {
        "push_outbox": 1,
        "push_devices": 1,
        "retry_after_seconds": 0,
    }


async def test_chat_push_skips_a_burst_the_recipient_already_read(chat_context):
    _, services, admin, member, _ = chat_context
    await services.chats.set_muted(COMMUNITY_CHAT_ID, member["id"], False)
    await services.chats.register_device(
        member["id"], "read-device", "android", "ExponentPushToken[already-read]"
    )
    await services.chats.send_message(
        COMMUNITY_CHAT_ID, admin["id"], PUSH_MESSAGE_ID, "Read before push", None
    )
    await services.chats.mark_read(COMMUNITY_CHAT_ID, member["id"], 1)
    await make_push_outbox_due(services)

    async def should_not_send(_url, **_kwargs):
        raise AssertionError("read messages must not produce a stale notification")

    assert await drain_push_outbox(services, should_not_send) == {
        "push_outbox": 1,
        "push_devices": 0,
        "retry_after_seconds": 0,
    }


async def test_push_outbox_claims_once_and_delivers_more_than_one_expo_batch(chat_context):
    _, services, admin, _, _ = chat_context
    services.settings.expo_access_token = SecretStr("server-token")
    now = isoformat(utc_now())
    recipients = [str(UUID(int=10_000 + index)) for index in range(101)]
    user_statements = []
    delivery_statements = []
    for index, user_id in enumerate(recipients):
        user_statements.append(
            (
                "INSERT INTO users(id,name,email,password_hash,status,role,email_verified_at,"
                "created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)",
                (
                    user_id,
                    f"Push {index}",
                    f"push-{index}@example.com",
                    admin["password_hash"],
                    "active",
                    "user",
                    now,
                    now,
                    now,
                ),
            )
        )
        delivery_statements.extend(
            [
                (
                    "INSERT INTO chat_user_state(chat_id,user_id,last_read_message_seq,muted_until,"
                    "notifications_enabled,updated_at) VALUES(?,?,0,NULL,1,?)",
                    (COMMUNITY_CHAT_ID, user_id, now),
                ),
                (
                    "INSERT INTO chat_push_devices(user_id,device_id,platform,provider_token,enabled,"
                    "created_at,updated_at) VALUES(?,?,?,?,1,?,?)",
                    (
                        user_id,
                        f"device-{index}",
                        "android",
                        f"ExponentPushToken[{index}]",
                        now,
                        now,
                    ),
                ),
            ]
        )
    await services.db.batch(user_statements)
    await services.db.batch(delivery_statements)
    await services.chats.send_message(
        COMMUNITY_CHAT_ID, admin["id"], PUSH_MESSAGE_ID, "Push fanout", None
    )
    await make_push_outbox_due(services)

    batches: list[list[dict]] = []
    started = asyncio.Event()
    release = asyncio.Event()

    async def first_fetcher(_url, **kwargs):
        messages = json.loads(kwargs["body"])
        batches.append(messages)
        started.set()
        await release.wait()
        return FakeExpoResponse(
            {"data": [{"status": "ok", "id": f"ticket-{i}"} for i in range(len(messages))]}
        )

    first_task = asyncio.create_task(drain_push_outbox(services, first_fetcher))
    await asyncio.wait_for(started.wait(), timeout=2)

    async def should_not_send(_url, **_kwargs):
        raise AssertionError("a claimed outbox row was delivered twice")

    rival = await drain_push_outbox(services, should_not_send)
    assert rival["push_outbox"] == rival["push_devices"] == 0
    assert 590 <= rival["retry_after_seconds"] <= 600
    release.set()
    assert await first_task == {
        "push_outbox": 1,
        "push_devices": 100,
        "retry_after_seconds": 0,
    }

    async def second_fetcher(_url, **kwargs):
        messages = json.loads(kwargs["body"])
        batches.append(messages)
        return FakeExpoResponse({"data": [{"status": "ok", "id": "ticket-final"}]})

    assert await drain_push_outbox(services, second_fetcher) == {
        "push_outbox": 1,
        "push_devices": 1,
        "retry_after_seconds": 0,
    }
    assert [len(batch) for batch in batches] == [100, 1]
    assert len(await services.db.fetch_all("SELECT id FROM chat_push_receipts")) == 101
    outbox = await services.db.fetch_one("SELECT * FROM chat_push_outbox")
    assert outbox["delivered_at"] is not None
    assert outbox["claim_token"] is None
    assert outbox["claimed_until"] is None


async def test_maximum_push_batch_stays_inside_d1_invocation_budget(chat_context):
    _, services, admin, _, _ = chat_context
    services.settings.expo_access_token = SecretStr("server-token")
    now = isoformat(utc_now())
    recipients = [str(UUID(int=20_000 + index)) for index in range(100)]
    await services.db.batch(
        [
            (
                "INSERT INTO users(id,name,email,password_hash,status,role,email_verified_at,"
                "created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)",
                (
                    user_id,
                    f"Budget push {index}",
                    f"budget-push-{index}@example.com",
                    admin["password_hash"],
                    "active",
                    "user",
                    now,
                    now,
                    now,
                ),
            )
            for index, user_id in enumerate(recipients)
        ]
    )
    await services.db.batch(
        [
            statement
            for index, user_id in enumerate(recipients)
            for statement in (
                (
                    "INSERT INTO chat_user_state(chat_id,user_id,last_read_message_seq,muted_until,"
                    "notifications_enabled,updated_at) VALUES(?,?,0,NULL,1,?)",
                    (COMMUNITY_CHAT_ID, user_id, now),
                ),
                (
                    "INSERT INTO chat_push_devices(user_id,device_id,platform,provider_token,enabled,"
                    "created_at,updated_at) VALUES(?,?,?,?,1,?,?)",
                    (
                        user_id,
                        f"budget-device-{index}",
                        "android",
                        f"ExponentPushToken[budget-{index}]",
                        now,
                        now,
                    ),
                ),
            )
        ]
    )
    await services.chats.send_message(
        COMMUNITY_CHAT_ID,
        admin["id"],
        "20000000-0000-4000-8000-000000000050",
        "Budgeted push fanout",
        None,
    )
    await make_push_outbox_due(services)
    base_db = services.db
    budget_db = QueryBudgetDatabase(base_db)
    services.db = budget_db

    async def invalid_tickets(_url, **kwargs):
        messages = json.loads(kwargs["body"])
        return FakeExpoResponse(
            {
                "data": [
                    {"status": "error", "details": {"error": "DeviceNotRegistered"}}
                    for _ in messages
                ]
            }
        )

    result = await drain_push_outbox(services, invalid_tickets)

    assert result == {
        "push_outbox": 1,
        "push_devices": 100,
        "retry_after_seconds": 0,
    }
    # One additional bounded query computes canonical app badges for the batch.
    assert budget_db.query_count == 16
    assert budget_db.max_parameter_count <= 100
    disabled = await base_db.fetch_one(
        "SELECT COUNT(*) AS count FROM chat_push_devices WHERE enabled=0"
    )
    assert disabled["count"] == 100


async def test_maximum_receipt_batch_stays_inside_d1_invocation_budget(chat_context):
    _, services, admin, _, _ = chat_context
    services.settings.expo_access_token = SecretStr("server-token")
    now = isoformat(utc_now())
    recipients = [str(UUID(int=30_000 + index)) for index in range(100)]
    await services.db.batch(
        [
            (
                "INSERT INTO users(id,name,email,password_hash,status,role,email_verified_at,"
                "created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)",
                (
                    user_id,
                    f"Receipt user {index}",
                    f"receipt-user-{index}@example.com",
                    admin["password_hash"],
                    "active",
                    "user",
                    now,
                    now,
                    now,
                ),
            )
            for index, user_id in enumerate(recipients)
        ]
    )
    await services.db.batch(
        [
            (
                "INSERT INTO chat_push_devices(user_id,device_id,platform,provider_token,enabled,"
                "created_at,updated_at) VALUES(?,?,?,?,1,?,?)",
                (
                    user_id,
                    f"receipt-budget-device-{index}",
                    "ios",
                    f"ExponentPushToken[receipt-budget-{index}]",
                    now,
                    now,
                ),
            )
            for index, user_id in enumerate(recipients)
        ]
    )
    outbox_result = await services.db.execute(
        "INSERT INTO chat_push_outbox(chat_id,event_seq,target_user_id,payload_json,available_at) "
        "VALUES(?,901,'*','{}',?)",
        (COMMUNITY_CHAT_ID, now),
    )
    await services.db.batch(
        [
            (
                "INSERT INTO chat_push_receipts(outbox_id,user_id,device_id,status,provider_message_id,"
                "available_at,created_at) VALUES(?,?,?,'pending',?,?,?)",
                (
                    outbox_result.last_row_id,
                    user_id,
                    f"receipt-budget-device-{index}",
                    f"receipt-budget-{index}",
                    "2000-01-01T00:00:00.000Z",
                    now,
                ),
            )
            for index, user_id in enumerate(recipients)
        ]
    )
    base_db = services.db
    budget_db = QueryBudgetDatabase(base_db)
    services.db = budget_db

    async def invalid_receipts(_url, **kwargs):
        ids = json.loads(kwargs["body"])["ids"]
        return FakeExpoResponse(
            {
                "data": {
                    receipt_id: {
                        "status": "error",
                        "details": {"error": "DeviceNotRegistered"},
                    }
                    for receipt_id in ids
                }
            }
        )

    result = await check_push_receipts(services, invalid_receipts)

    assert result == {"push_receipts": 100, "invalid_push_devices": 100}
    assert budget_db.query_count == 8
    assert budget_db.max_parameter_count <= 100
    disabled = await base_db.fetch_one(
        "SELECT COUNT(*) AS count FROM chat_push_devices WHERE enabled=0"
    )
    assert disabled["count"] == 100


async def test_missing_expo_receipts_stop_retrying_at_the_bound(chat_context):
    _, services, admin, member, _ = chat_context
    services.settings.expo_access_token = SecretStr("server-token")
    await services.chats.set_muted(COMMUNITY_CHAT_ID, member["id"], False)
    await services.chats.register_device(
        member["id"], "receipt-device", "android", "ExponentPushToken[receipt]"
    )
    await services.chats.send_message(
        COMMUNITY_CHAT_ID, admin["id"], PUSH_MESSAGE_ID, "Receipt check", None
    )
    await make_push_outbox_due(services)

    async def ticket_fetcher(_url, **_kwargs):
        return FakeExpoResponse({"data": [{"status": "ok", "id": "receipt-ticket"}]})

    assert (await drain_push_outbox(services, ticket_fetcher))["push_devices"] == 1

    async def empty_receipts(_url, **_kwargs):
        return FakeExpoResponse({"data": {}})

    for _ in range(MAX_RECEIPT_ATTEMPTS):
        await services.db.execute(
            "UPDATE chat_push_receipts SET available_at=? WHERE status='pending'",
            ("2000-01-01T00:00:00.000Z",),
        )
        await check_push_receipts(services, empty_receipts)
    receipt = await services.db.fetch_one("SELECT status,attempts,detail FROM chat_push_receipts")
    assert receipt == {
        "status": "failed",
        "attempts": MAX_RECEIPT_ATTEMPTS,
        "detail": "Expo receipt not returned",
    }


async def test_admin_can_redact_and_suspend_from_report_evidence(chat_context):
    client, services, admin, member, other = chat_context
    await create_group(client, services, admin, member, other)
    await services.chats.send_message(
        GROUP_ID, member["id"], MODERATION_MESSAGE_ID, "Moderate this", None
    )
    report_id = await services.chats.create_report(
        GROUP_ID, MODERATION_MESSAGE_ID, other["id"], "harassment", None
    )

    redacted = await client.post(
        f"/api/v1/admin/chat-reports/{report_id}/redact",
        headers=authorization(services, admin),
    )
    assert redacted.status_code == 200, redacted.text
    assert redacted.json()["status"] == "redacted"
    message = await services.db.fetch_one(
        "SELECT body,deletion_kind,deleted_by_user_id FROM chat_messages WHERE id=?",
        (MODERATION_MESSAGE_ID,),
    )
    assert message == {
        "body": None,
        "deletion_kind": "moderated",
        "deleted_by_user_id": admin["id"],
    }
    audit = await services.db.fetch_one(
        "SELECT action,body,retain_until FROM chat_message_audit WHERE message_id=?",
        (MODERATION_MESSAGE_ID,),
    )
    assert audit["action"] == "moderate"
    assert audit["body"] == "Moderate this"
    assert parse_datetime(audit["retain_until"]) <= utc_now() + timedelta(days=31)

    event_count = await services.db.fetch_one(
        "SELECT COUNT(*) AS count FROM chat_events WHERE chat_id=?", (GROUP_ID,)
    )
    repeated = await client.post(
        f"/api/v1/admin/chat-reports/{report_id}/redact",
        headers=authorization(services, admin),
    )
    assert repeated.status_code == 200
    assert (
        await services.db.fetch_one(
            "SELECT COUNT(*) AS count FROM chat_events WHERE chat_id=?", (GROUP_ID,)
        )
        == event_count
    )

    await services.chats.send_message(
        GROUP_ID, member["id"], SUSPENSION_MESSAGE_ID, "Suspend this account", None
    )
    suspension_report_id = await services.chats.create_report(
        GROUP_ID, SUSPENSION_MESSAGE_ID, other["id"], "threats", None
    )
    suspended = await client.post(
        f"/api/v1/admin/chat-reports/{suspension_report_id}/suspend",
        headers=authorization(services, admin),
    )
    assert suspended.status_code == 200, suspended.text
    assert suspended.json()["status"] == "suspended"
    assert (await services.users.get(member["id"]))["status"] == "suspended"


async def test_racing_admin_redaction_does_not_resolve_without_redacting(chat_context):
    client, services, admin, member, other = chat_context
    await create_group(client, services, admin, member, other)
    await services.chats.send_message(
        GROUP_ID, member["id"], MODERATION_MESSAGE_ID, "Before race", None
    )
    report_id = await services.chats.create_report(
        GROUP_ID, MODERATION_MESSAGE_ID, other["id"], "other", "Race check"
    )
    original_db = services.chats.db
    before = await original_db.fetch_one("SELECT next_event_seq FROM chats WHERE id=?", (GROUP_ID,))

    class RacingDatabase:
        def __getattr__(self, name):
            return getattr(original_db, name)

        async def batch(self, statements):
            services.chats.db = original_db
            await original_db.execute(
                "UPDATE chat_messages SET body='Concurrent edit',version=version+1 WHERE id=?",
                (MODERATION_MESSAGE_ID,),
            )
            return await original_db.batch(statements)

    services.chats.db = RacingDatabase()
    with pytest.raises(ChatError) as stale:
        await services.chats.resolve_report(report_id, admin["id"], "redact")
    assert stale.value.status_code == 409
    assert await original_db.fetch_one(
        "SELECT body,deleted_at,version FROM chat_messages WHERE id=?",
        (MODERATION_MESSAGE_ID,),
    ) == {"body": "Concurrent edit", "deleted_at": None, "version": 2}
    assert await original_db.fetch_one(
        "SELECT status FROM chat_reports WHERE id=?", (report_id,)
    ) == {"status": "pending"}
    assert (
        await original_db.fetch_one("SELECT next_event_seq FROM chats WHERE id=?", (GROUP_ID,))
        == before
    )


async def test_full_message_page_never_exceeds_d1_parameter_limit():
    parameter_counts: list[int] = []
    batches = []

    class ParameterCappedDatabase:
        async def batch(self, statements):
            batches.append(len(statements))
            return [
                QueryResult(rows=await self.fetch_all(sql, params)) for sql, params in statements
            ]

        async def fetch_all(self, sql, params=()):
            parameter_counts.append(len(params))
            assert len(params) <= 100
            if "FROM chat_attachments" in sql:
                return []
            if "chat_message_reactions" in sql:
                return [
                    {
                        "message_id": message_id,
                        "reaction": "like",
                        "count": 1,
                        "viewer_has": 1,
                    }
                    for message_id in params[1:]
                ]
            if " UNION" in sql:
                ids = params[: len(params) // 2]
                return [{"message_id": message_id, "user_id": MEMBER_ID} for message_id in ids]
            raise AssertionError(f"Unexpected hydration query: {sql}")

    now = isoformat(utc_now())
    rows = [
        {
            "id": str(UUID(int=1_000 + index)),
            "chat_id": GROUP_ID,
            "message_seq": index + 1,
            "author_user_id": MEMBER_ID,
            "author_id": MEMBER_ID,
            "author_name": "Member",
            "author_status": "active",
            "author_avatar_media_id": None,
            "author_avatar_updated_at": None,
            "body": f"Message {index}",
            "reply_to_message_id": None,
            "reply_snapshot_json": None,
            "version": 1,
            "created_at": now,
            "updated_at": now,
            "deleted_at": None,
        }
        for index in range(100)
    ]

    hydrated = await ChatRepository(ParameterCappedDatabase())._hydrate_messages(rows, MEMBER_ID)

    assert len(hydrated) == 100
    assert all(item["viewer_reaction"] == "like" for item in hydrated)
    assert all(item["seen_by_user_ids"] == [MEMBER_ID] for item in hydrated)
    # Attachment hydration adds one 100-ID query before reactions and seen receipts.
    assert parameter_counts == [100, 100, 2, 100, 100]
    assert batches == [5]  # Five statements, one network round trip.


async def test_completed_and_terminal_push_history_is_purged_with_receipts(chat_context):
    client, services, admin, member, other = chat_context
    await create_group(client, services, admin, member, other)
    old = isoformat(utc_now() - timedelta(days=31))
    await services.db.batch(
        [
            (
                "INSERT INTO chat_push_outbox(chat_id,event_seq,target_user_id,payload_json,"
                "available_at,delivered_at) VALUES(?,900,'*','{}',?,?)",
                (GROUP_ID, old, old),
            ),
            (
                "INSERT INTO chat_push_outbox(chat_id,event_seq,target_user_id,payload_json,"
                "available_at,attempts,last_error) VALUES(?,901,'*','{}',?,5,'terminal')",
                (GROUP_ID, old),
            ),
        ]
    )
    delivered = await services.db.fetch_one(
        "SELECT id FROM chat_push_outbox WHERE chat_id=? AND event_seq=900", (GROUP_ID,)
    )
    await services.db.execute(
        "INSERT INTO chat_push_receipts(outbox_id,user_id,device_id,status,provider_message_id,"
        "available_at,created_at) VALUES(?,?,?,'delivered','receipt',?,?)",
        (delivered["id"], member["id"], "old-device", old, old),
    )

    removed = await services.chats.purge_retention(isoformat(utc_now()), 200)

    assert removed["chat_push_outbox"] == 2
    assert (
        await services.db.fetch_all("SELECT id FROM chat_push_outbox WHERE chat_id=?", (GROUP_ID,))
        == []
    )
    assert await services.db.fetch_all("SELECT id FROM chat_push_receipts") == []


def test_public_ids_are_valid_uuids():
    for value in (COMMUNITY_CHAT_ID, GROUP_ID, MESSAGE_ID, REPLY_ID, MEMBER_ID, OTHER_ID):
        UUID(value)


async def test_message_snapshot_watermark_does_not_skip_concurrent_send(chat_context, monkeypatch):
    client, services, admin, member, other = chat_context
    await create_group(client, services, admin, member, other)
    await services.chats.send_message(GROUP_ID, admin["id"], MESSAGE_ID, "Before", None)
    baseline = await services.chats.get_chat(GROUP_ID, member["id"])
    read_rows = services.chats._message_rows
    sent = False

    async def racing_read(chat_id, **kwargs):
        nonlocal sent
        rows = await read_rows(chat_id, **kwargs)
        if not sent:
            sent = True
            await services.chats.send_message(GROUP_ID, admin["id"], REPLY_ID, "During read", None)
        return rows

    monkeypatch.setattr(services.chats, "_message_rows", racing_read)
    response = await client.get(
        f"/api/v1/chats/{GROUP_ID}/messages", headers=authorization(services, member)
    )
    assert response.status_code == 200, response.text
    snapshot = response.json()
    assert snapshot["latest_event_sequence"] == baseline["latest_event_sequence"]
    assert [item["id"] for item in snapshot["items"]] == [MESSAGE_ID]
    events = await client.get(
        f"/api/v1/chats/{GROUP_ID}/events",
        params={"after_event_sequence": snapshot["latest_event_sequence"]},
        headers=authorization(services, member),
    )
    assert events.status_code == 200, events.text
    assert any(
        item["message"] and item["message"]["id"] == REPLY_ID for item in events.json()["items"]
    )


async def test_push_retries_only_transiently_rejected_devices(chat_context):
    _, services, admin, member, other = chat_context
    for index, user in enumerate([member, other]):
        await services.chats.set_muted(COMMUNITY_CHAT_ID, user["id"], False)
        await services.chats.register_device(
            user["id"], f"retry-device-{index}", "android", f"ExponentPushToken[retry-{index}]"
        )
    await services.chats.send_message(
        COMMUNITY_CHAT_ID, admin["id"], PUSH_MESSAGE_ID, "Retry", None
    )
    await make_push_outbox_due(services)
    batches = []

    async def partial_failure(_url, **kwargs):
        batches.append(json.loads(kwargs["body"]))
        return FakeExpoResponse(
            {
                "data": [
                    {"status": "ok", "id": "accepted-ticket"},
                    {"status": "error", "details": {"error": "MessageRateExceeded"}},
                ]
            }
        )

    first = await drain_push_outbox(services, partial_failure)
    assert first["retry_after_seconds"] == 5
    assert len(await services.db.fetch_all("SELECT * FROM chat_push_receipts")) == 1
    outbox = await services.db.fetch_one("SELECT * FROM chat_push_outbox")
    assert outbox["delivered_at"] is None
    assert outbox["claim_token"] is None

    async def should_not_send(_url, **_kwargs):
        raise AssertionError("retry ran before backoff elapsed")

    waiting = await drain_push_outbox(services, should_not_send)
    assert 1 <= waiting["retry_after_seconds"] <= 5
    await services.db.execute(
        "UPDATE chat_push_outbox SET available_at=?", (isoformat(utc_now() - timedelta(seconds=1)),)
    )

    async def accepted(_url, **kwargs):
        batches.append(json.loads(kwargs["body"]))
        return FakeExpoResponse({"data": [{"status": "ok", "id": "retry-ticket"}]})

    second = await drain_push_outbox(services, accepted)
    assert second["push_devices"] == 1
    assert [message["to"] for message in batches[1]] == [batches[0][1]["to"]]
    assert len(await services.db.fetch_all("SELECT * FROM chat_push_receipts")) == 2
    assert (await services.db.fetch_one("SELECT * FROM chat_push_outbox"))[
        "delivered_at"
    ] is not None


async def test_local_http_push_failure_is_retried_and_not_recorded_as_delivered(chat_context):
    _, services, admin, member, _ = chat_context
    await services.chats.set_muted(COMMUNITY_CHAT_ID, member["id"], False)
    await services.chats.register_device(
        member["id"], "http-device", "android", "ExponentPushToken[http]"
    )
    await services.chats.send_message(
        COMMUNITY_CHAT_ID, admin["id"], PUSH_MESSAGE_ID, "Retry", None
    )
    await make_push_outbox_due(services)

    async def unavailable(_url, **_kwargs):
        return SimpleNamespace(
            status_code=503, json=lambda: {"data": [{"status": "ok", "id": "wrong"}]}
        )

    result = await drain_push_outbox(services, unavailable)
    assert result["retry_after_seconds"] == 5
    outbox = await services.db.fetch_one("SELECT * FROM chat_push_outbox")
    assert outbox["delivered_at"] is None
    assert outbox["last_error"] == "Expo request failed with HTTP 503"
    assert outbox["attempts"] == 1
    assert await services.db.fetch_all("SELECT * FROM chat_push_receipts") == []
