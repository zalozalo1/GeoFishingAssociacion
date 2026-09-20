import json
import math
import secrets
from collections.abc import Awaitable, Callable
from datetime import timedelta
from typing import Any

from geofishing_api.time import isoformat, parse_datetime, utc_now

EXPO_BATCH = 100
D1_MAX_BOUND_PARAMETERS = 100
RECEIPT_DELAY = timedelta(minutes=15)
OUTBOX_CLAIM_TTL = timedelta(minutes=10)
MAX_OUTBOX_ATTEMPTS = 5
MAX_RECEIPT_ATTEMPTS = 5
Fetcher = Callable[..., Awaitable[Any]]


def _headers(settings) -> dict[str, str]:
    headers = {"Content-Type": "application/json", "Accept": "application/json"}
    if settings.expo_access_token:
        headers["Authorization"] = f"Bearer {settings.expo_access_token.get_secret_value()}"
    return headers


async def _json(response: Any) -> dict[str, Any]:
    value = response.json()
    if hasattr(value, "__await__"):
        value = await value
    if hasattr(value, "to_py"):
        try:
            value = value.to_py(dict_converter=dict)
        except TypeError:
            value = value.to_py()
    return value if isinstance(value, dict) else {}


def _ensure_success(response: Any) -> None:
    """Treat an explicit non-2xx provider response as retryable delivery failure."""
    status = getattr(response, "status", None) or getattr(response, "status_code", None)
    if status is not None and not 200 <= int(status) < 300:
        raise RuntimeError(f"Expo request failed with HTTP {int(status)}")


def _receipt_insert_statements(
    rows: list[tuple[Any, ...]],
) -> list[tuple[str, tuple[Any, ...]]]:
    """Bulk receipt writes without crossing D1's 100-parameter ceiling."""
    statements: list[tuple[str, tuple[Any, ...]]] = []
    parameters_per_row = 8
    rows_per_statement = D1_MAX_BOUND_PARAMETERS // parameters_per_row
    for offset in range(0, len(rows), rows_per_statement):
        chunk = rows[offset : offset + rows_per_statement]
        values = ",".join("(?,?,?,?,?,?,?,?)" for _ in chunk)
        statements.append(
            (
                "INSERT OR IGNORE INTO chat_push_receipts(outbox_id,user_id,device_id,status,"
                "provider_message_id,detail,available_at,created_at) VALUES " + values,
                tuple(value for row in chunk for value in row),
            )
        )
    return statements


def _disable_device_statements(
    keys: list[tuple[str, str]], now: str
) -> list[tuple[str, tuple[Any, ...]]]:
    """Disable invalid device keys in parameter-capped set updates."""
    statements: list[tuple[str, tuple[Any, ...]]] = []
    unique = list(dict.fromkeys(keys))
    keys_per_statement = (D1_MAX_BOUND_PARAMETERS - 1) // 2
    for offset in range(0, len(unique), keys_per_statement):
        chunk = unique[offset : offset + keys_per_statement]
        predicate = " OR ".join("(user_id=? AND device_id=?)" for _ in chunk)
        statements.append(
            (
                "UPDATE chat_push_devices SET enabled=0,updated_at=? WHERE " + predicate,
                (now, *(value for key in chunk for value in key)),
            )
        )
    return statements


def _receipt_outcome_statements(
    rows: list[tuple[int, str, str | None]],
) -> list[tuple[str, tuple[Any, ...]]]:
    """Apply provider outcomes in a few CTE-backed updates instead of one per device."""
    statements: list[tuple[str, tuple[Any, ...]]] = []
    parameters_per_row = 3
    rows_per_statement = D1_MAX_BOUND_PARAMETERS // parameters_per_row
    for offset in range(0, len(rows), rows_per_statement):
        chunk = rows[offset : offset + rows_per_statement]
        values = ",".join("(?,?,?)" for _ in chunk)
        statements.append(
            (
                "WITH receipt_updates(id,outcome,detail) AS (VALUES "
                + values
                + ") UPDATE chat_push_receipts SET "
                "status=(SELECT outcome FROM receipt_updates WHERE receipt_updates.id="
                "chat_push_receipts.id),detail=(SELECT detail FROM receipt_updates WHERE "
                "receipt_updates.id=chat_push_receipts.id),attempts=attempts+1 "
                "WHERE status='pending' AND id IN (SELECT id FROM receipt_updates)",
                tuple(value for row in chunk for value in row),
            )
        )
    return statements


def _receipt_retry_statements(
    receipt_ids: list[int], retry_at: str
) -> list[tuple[str, tuple[Any, ...]]]:
    """Move absent/failed receipt checks forward in parameter-capped groups."""
    statements: list[tuple[str, tuple[Any, ...]]] = []
    ids_per_statement = D1_MAX_BOUND_PARAMETERS - 2
    for offset in range(0, len(receipt_ids), ids_per_statement):
        chunk = receipt_ids[offset : offset + ids_per_statement]
        placeholders = ",".join("?" for _ in chunk)
        statements.append(
            (
                "UPDATE chat_push_receipts SET attempts=attempts+1,available_at=?,"
                "status=CASE WHEN attempts+1>=? THEN 'failed' ELSE 'pending' END,"
                "detail='Expo receipt not returned' WHERE status='pending' AND id IN ("
                + placeholders
                + ")",
                (retry_at, MAX_RECEIPT_ATTEMPTS, *chunk),
            )
        )
    return statements


async def _badge_counts(services, user_ids: list[str]) -> dict[str, int]:
    """Return the canonical social-plus-chat unread badge for a bounded device batch."""
    unique_ids = list(dict.fromkeys(user_ids))
    if not unique_ids:
        return {}
    values = ",".join("(?)" for _ in unique_ids)
    rows = await services.db.fetch_all(
        "WITH requested(user_id) AS (VALUES " + values + ") "
        "SELECT requested.user_id,("
        "  SELECT COUNT(*) FROM notifications n "
        "  JOIN users actor ON actor.id=n.actor_user_id AND actor.status='active' "
        "  JOIN trips trip ON trip.id=n.trip_id AND trip.deleted_at IS NULL "
        "  WHERE n.target_user_id=requested.user_id AND n.read_at IS NULL"
        ") + ("
        "  SELECT COALESCE(SUM(CASE WHEN c.next_message_seq-1>COALESCE(s.last_read_message_seq,0) "
        "    THEN c.next_message_seq-1-COALESCE(s.last_read_message_seq,0) ELSE 0 END),0) "
        "  FROM chats c LEFT JOIN chat_members cm ON cm.chat_id=c.id "
        "    AND cm.user_id=requested.user_id AND cm.left_at IS NULL "
        "  LEFT JOIN chat_user_state s ON s.chat_id=c.id AND s.user_id=requested.user_id "
        "  WHERE c.kind='community' OR cm.user_id IS NOT NULL"
        ") AS value FROM requested",
        tuple(unique_ids),
    )
    counts = {row["user_id"]: max(0, int(row["value"] or 0)) for row in rows}
    return {user_id: counts.get(user_id, 0) for user_id in unique_ids}


def _chat_push_message(
    outbox: dict[str, Any], payload: dict[str, Any], device: dict[str, Any], badge: int
) -> dict[str, Any]:
    count = max(1, int(device.get("message_count") or 1))
    actor = str(device.get("actor_name") or "A member")
    if device.get("kind") == "direct":
        title = actor
        body = "sent you a message" if count == 1 else f"sent you {count} messages"
    else:
        title = str(device.get("title") or "GeoFishing chat")
        body = f"{actor} sent a message" if count == 1 else f"{count} new messages"
    group_key = f"chat-{outbox['chat_id']}"
    return {
        "to": device["provider_token"],
        "title": title,
        "body": body,
        "badge": badge,
        "channelId": "chat-messages",
        "priority": "high",
        "sound": "default",
        # `collapseId` coalesces notifications in transit, `tag` replaces an already
        # displayed Android item, and `threadId` groups the conversation on iOS.
        "collapseId": group_key,
        "tag": group_key,
        "threadId": group_key,
        "data": {
            "type": "chat.message",
            "chat_id": outbox["chat_id"],
            "message_id": payload.get("message_id"),
            "message_count": count,
        },
    }


def _social_push_message(device: dict[str, Any], badge: int) -> dict[str, Any]:
    actor = str(device.get("actor_name") or "A member")
    spot = str(device.get("trip_spot_name") or "your trip")
    kind = device["kind"]
    if kind == "trip_reaction":
        body = f"reacted to your trip at {spot}"
        notification_type = "trip.reaction"
    elif kind == "comment_reply":
        body = f"replied to your comment at {spot}"
        notification_type = "comment.reply"
    else:
        body = f"commented on your trip at {spot}"
        notification_type = "trip.comment"
    group_key = f"activity-{device['notification_id']}"
    return {
        "to": device["provider_token"],
        "title": actor,
        "body": body,
        "badge": badge,
        "channelId": "activity",
        "priority": "high",
        "sound": "default",
        "collapseId": group_key,
        "tag": group_key,
        "threadId": f"trip-{device['trip_id']}",
        "data": {
            "type": notification_type,
            "notification_id": str(device["notification_id"]),
            "trip_id": device["trip_id"],
            "comment_id": device.get("comment_id"),
        },
    }


async def drain_push_outbox(services, fetcher: Fetcher) -> dict[str, int]:
    """Send at most one notification burst / 100 devices outside request handling."""
    # Expo's access token is optional unless enhanced push security is enabled for the
    # project. `_headers` adds it when configured; its absence must not strand the queue.
    now_value = utc_now()
    now = isoformat(now_value)
    claim_token = secrets.token_urlsafe(24)
    claim = await services.db.batch(
        [
            (
                "UPDATE chat_push_outbox SET claim_token=?,claimed_until=?,"
                "delivery_started_at=COALESCE(delivery_started_at,?) WHERE id=("
                "SELECT id FROM chat_push_outbox WHERE delivered_at IS NULL AND available_at<=? "
                "AND attempts<? AND (claimed_until IS NULL OR claimed_until<=?) "
                "ORDER BY available_at,id LIMIT 1) AND delivered_at IS NULL "
                "AND (claimed_until IS NULL OR claimed_until<=?) RETURNING *",
                (
                    claim_token,
                    isoformat(now_value + OUTBOX_CLAIM_TTL),
                    now,
                    now,
                    MAX_OUTBOX_ATTEMPTS,
                    now,
                    now,
                ),
            )
        ]
    )
    outbox = claim[0].rows[0] if claim and claim[0].rows else None
    if outbox is None:
        # Keep a durable wake-up for delayed retries and abandoned claims, even when
        # another room wakes the coordinator before that work becomes eligible.
        pending = await services.db.fetch_one(
            "SELECT MIN(CASE WHEN claimed_until>available_at THEN claimed_until "
            "ELSE available_at END) AS next_at FROM chat_push_outbox "
            "WHERE delivered_at IS NULL AND attempts<?",
            (MAX_OUTBOX_ATTEMPTS,),
        )
        next_at = parse_datetime(pending["next_at"]) if pending and pending["next_at"] else None
        retry_after = max(1, math.ceil((next_at - now_value).total_seconds())) if next_at else 0
        return {"push_outbox": 0, "push_devices": 0, "retry_after_seconds": retry_after}
    if outbox["source_type"] == "chat":
        devices = await services.db.fetch_all(
            """
            SELECT d.user_id,d.device_id,d.provider_token,c.kind,c.title,
              (SELECT COUNT(*) FROM chat_events eligible
               JOIN chat_messages eligible_message
                 ON eligible_message.id=eligible.entity_id
                AND eligible_message.chat_id=eligible.chat_id
                AND eligible_message.deleted_at IS NULL
               JOIN users eligible_actor
                 ON eligible_actor.id=eligible.actor_user_id AND eligible_actor.status='active'
               WHERE eligible.chat_id=o.chat_id
                 AND eligible.event_seq BETWEEN COALESCE(o.first_event_seq,o.event_seq) AND o.event_seq
                 AND eligible.event_type='message.created'
                 AND eligible_message.message_seq>COALESCE(s.last_read_message_seq,0)
                 AND eligible.actor_user_id<>d.user_id
                 AND NOT EXISTS(SELECT 1 FROM chat_blocks b WHERE
                   (b.blocker_user_id=d.user_id AND b.blocked_user_id=eligible.actor_user_id)
                   OR (b.blocker_user_id=eligible.actor_user_id AND b.blocked_user_id=d.user_id)
                 )) AS message_count,
              (SELECT actor.name FROM chat_events latest
               JOIN chat_messages latest_message
                 ON latest_message.id=latest.entity_id
                AND latest_message.chat_id=latest.chat_id
                AND latest_message.deleted_at IS NULL
               JOIN users actor ON actor.id=latest.actor_user_id AND actor.status='active'
               WHERE latest.chat_id=o.chat_id
                 AND latest.event_seq BETWEEN COALESCE(o.first_event_seq,o.event_seq) AND o.event_seq
                 AND latest.event_type='message.created'
                 AND latest_message.message_seq>COALESCE(s.last_read_message_seq,0)
                 AND latest.actor_user_id<>d.user_id
                 AND NOT EXISTS(SELECT 1 FROM chat_blocks b WHERE
                   (b.blocker_user_id=d.user_id AND b.blocked_user_id=latest.actor_user_id)
                   OR (b.blocker_user_id=latest.actor_user_id AND b.blocked_user_id=d.user_id)
                 ) ORDER BY latest.event_seq DESC LIMIT 1) AS actor_name
            FROM chat_push_outbox o
            JOIN chats c ON c.id=o.chat_id
            JOIN chat_push_devices d ON d.enabled=1
            JOIN users target ON target.id=d.user_id AND target.status='active'
            LEFT JOIN chat_members cm
              ON cm.chat_id=c.id AND cm.user_id=d.user_id AND cm.left_at IS NULL
            LEFT JOIN chat_user_state s ON s.chat_id=c.id AND s.user_id=d.user_id
            WHERE o.id=? AND (o.target_user_id='*' OR o.target_user_id=d.user_id)
              AND (
                (c.kind='community' AND s.user_id IS NOT NULL AND s.notifications_enabled=1
                  AND (s.muted_until IS NULL OR s.muted_until<=?))
                OR
                (c.kind<>'community' AND cm.user_id IS NOT NULL
                  AND COALESCE(s.notifications_enabled,1)=1
                  AND (s.muted_until IS NULL OR s.muted_until<=?))
              )
              AND EXISTS(
                SELECT 1 FROM chat_events eligible
                JOIN chat_messages eligible_message
                  ON eligible_message.id=eligible.entity_id
                 AND eligible_message.chat_id=eligible.chat_id
                 AND eligible_message.deleted_at IS NULL
                JOIN users eligible_actor
                  ON eligible_actor.id=eligible.actor_user_id AND eligible_actor.status='active'
                WHERE eligible.chat_id=o.chat_id
                  AND eligible.event_seq BETWEEN COALESCE(o.first_event_seq,o.event_seq) AND o.event_seq
                  AND eligible.event_type='message.created'
                  AND eligible_message.message_seq>COALESCE(s.last_read_message_seq,0)
                  AND eligible.actor_user_id<>d.user_id
                  AND NOT EXISTS(SELECT 1 FROM chat_blocks b WHERE
                    (b.blocker_user_id=d.user_id AND b.blocked_user_id=eligible.actor_user_id)
                    OR (b.blocker_user_id=eligible.actor_user_id AND b.blocked_user_id=d.user_id)
                  )
              )
              AND NOT EXISTS (
                SELECT 1 FROM chat_push_receipts receipt
                WHERE receipt.outbox_id=o.id AND receipt.user_id=d.user_id
                  AND receipt.device_id=d.device_id
              )
            ORDER BY d.user_id,d.device_id LIMIT ?
            """,
            (outbox["id"], now, now, EXPO_BATCH),
        )
    else:
        devices = await services.db.fetch_all(
            """
            SELECT d.user_id,d.device_id,d.provider_token,n.id AS notification_id,
                   n.kind,n.trip_id,n.comment_id,n.reaction,actor.name AS actor_name,
                   trip.spot_name AS trip_spot_name
            FROM chat_push_outbox o
            JOIN notifications n ON n.id=o.notification_id
              AND n.version=o.notification_version AND n.read_at IS NULL
            JOIN users actor ON actor.id=n.actor_user_id AND actor.status='active'
            JOIN users target ON target.id=n.target_user_id AND target.status='active'
            JOIN trips trip ON trip.id=n.trip_id AND trip.deleted_at IS NULL
            JOIN chat_push_devices d ON d.user_id=n.target_user_id AND d.enabled=1
            WHERE o.id=? AND NOT EXISTS(
                SELECT 1 FROM chat_push_receipts receipt
                WHERE receipt.outbox_id=o.id AND receipt.user_id=d.user_id
                  AND receipt.device_id=d.device_id
            )
            ORDER BY d.user_id,d.device_id LIMIT ?
            """,
            (outbox["id"], EXPO_BATCH),
        )
    if not devices:
        await services.db.execute(
            "UPDATE chat_push_outbox SET delivered_at=?,last_error=NULL,claim_token=NULL,"
            "claimed_until=NULL WHERE id=? AND claim_token=? AND delivered_at IS NULL",
            (now, outbox["id"], claim_token),
        )
        return {"push_outbox": 1, "push_devices": 0, "retry_after_seconds": 0}
    badge_counts = await _badge_counts(services, [device["user_id"] for device in devices])
    if outbox["source_type"] == "chat":
        payload = json.loads(outbox["payload_json"] or "{}")
        messages = [
            _chat_push_message(outbox, payload, device, badge_counts[device["user_id"]])
            for device in devices
        ]
    else:
        messages = [
            _social_push_message(device, badge_counts[device["user_id"]]) for device in devices
        ]
    try:
        response = await fetcher(
            services.settings.expo_push_url,
            method="POST",
            headers=_headers(services.settings),
            body=json.dumps(messages, separators=(",", ":")),
        )
        _ensure_success(response)
        result = await _json(response)
        tickets = result.get("data")
        if not isinstance(tickets, list) or len(tickets) != len(devices):
            raise ValueError("Expo returned an invalid ticket batch")
    except Exception as exc:
        retry_seconds = min(300, 5 * 2 ** int(outbox["attempts"]))
        retry_at = isoformat(utc_now() + timedelta(seconds=retry_seconds))
        await services.db.execute(
            "UPDATE chat_push_outbox SET attempts=attempts+1,last_error=?,available_at=?,"
            "claim_token=NULL,claimed_until=NULL "
            "WHERE id=? AND claim_token=? AND delivered_at IS NULL",
            (str(exc)[:1000], retry_at, outbox["id"], claim_token),
        )
        return {"push_outbox": 0, "push_devices": 0, "retry_after_seconds": retry_seconds}

    receipt_at = isoformat(utc_now() + RECEIPT_DELAY)
    receipt_rows: list[tuple[Any, ...]] = []
    invalid_device_keys: list[tuple[str, str]] = []
    retry_devices = False
    for device, ticket in zip(devices, tickets, strict=True):
        status = ticket.get("status") if isinstance(ticket, dict) else "error"
        raw_ticket_id = ticket.get("id") if isinstance(ticket, dict) else None
        ticket_id = raw_ticket_id if isinstance(raw_ticket_id, str) else None
        details = ticket.get("details") if isinstance(ticket, dict) else None
        raw_error = details.get("error") if isinstance(details, dict) else None
        error = raw_error if isinstance(raw_error, str) else None
        if error in {"MessageRateExceeded", "ExpoServerError"}:
            # Save successful tickets below, then retry only recipients without one.
            retry_devices = True
            continue
        if status == "ok" and ticket_id:
            receipt_status = "pending"
            detail = None
        elif error == "DeviceNotRegistered":
            receipt_status = "invalid_token"
            detail = error
            invalid_device_keys.append((device["user_id"], device["device_id"]))
        else:
            receipt_status = "failed"
            detail = error or "Expo rejected the notification"
        receipt_rows.append(
            (
                outbox["id"],
                device["user_id"],
                device["device_id"],
                receipt_status,
                ticket_id,
                detail,
                receipt_at,
                now,
            )
        )
    statements = [
        *_receipt_insert_statements(receipt_rows),
        *_disable_device_statements(invalid_device_keys, now),
    ]
    retry_seconds = min(300, 5 * 2 ** int(outbox["attempts"])) if retry_devices else 0
    if retry_devices:
        statements.append(
            (
                "UPDATE chat_push_outbox SET attempts=attempts+1,last_error=?,available_at=?,"
                "claim_token=NULL,claimed_until=NULL WHERE id=? AND claim_token=? "
                "AND delivered_at IS NULL",
                (
                    "Expo temporarily rejected a notification",
                    isoformat(utc_now() + timedelta(seconds=retry_seconds)),
                    outbox["id"],
                    claim_token,
                ),
            )
        )
    elif len(devices) < EXPO_BATCH:
        statements.append(
            (
                "UPDATE chat_push_outbox SET delivered_at=?,attempts=0,last_error=NULL,claim_token=NULL,"
                "claimed_until=NULL WHERE id=? AND claim_token=? AND delivered_at IS NULL",
                (now, outbox["id"], claim_token),
            )
        )
    else:
        statements.append(
            (
                "UPDATE chat_push_outbox SET attempts=0,last_error=NULL,claim_token=NULL,"
                "claimed_until=NULL WHERE id=? AND claim_token=? AND delivered_at IS NULL",
                (outbox["id"], claim_token),
            )
        )
    await services.db.batch(statements)
    return {"push_outbox": 1, "push_devices": len(devices), "retry_after_seconds": retry_seconds}


async def check_push_receipts(services, fetcher: Fetcher) -> dict[str, int]:
    now = isoformat(utc_now())
    rows = await services.db.fetch_all(
        "SELECT * FROM chat_push_receipts WHERE status='pending' AND available_at<=? "
        "ORDER BY available_at,id LIMIT ?",
        (now, EXPO_BATCH),
    )
    if not rows:
        return {"push_receipts": 0, "invalid_push_devices": 0}
    ids = [row["provider_message_id"] for row in rows if row["provider_message_id"]]
    try:
        response = await fetcher(
            services.settings.expo_receipts_url,
            method="POST",
            headers=_headers(services.settings),
            body=json.dumps({"ids": ids}, separators=(",", ":")),
        )
        _ensure_success(response)
        data = (await _json(response)).get("data")
        if not isinstance(data, dict):
            raise ValueError("Expo returned an invalid receipt batch")
    except Exception:
        retry_at = isoformat(utc_now() + timedelta(minutes=15))
        await services.db.batch(_receipt_retry_statements([row["id"] for row in rows], retry_at))
        return {"push_receipts": 0, "invalid_push_devices": 0}

    outcomes: list[tuple[int, str, str | None]] = []
    missing_receipt_ids: list[int] = []
    invalid_device_keys: list[tuple[str, str]] = []
    invalid = 0
    processed = 0
    for row in rows:
        receipt = data.get(row["provider_message_id"])
        if not isinstance(receipt, dict):
            missing_receipt_ids.append(row["id"])
            continue
        processed += 1
        details = receipt.get("details")
        raw_error = details.get("error") if isinstance(details, dict) else None
        error = raw_error if isinstance(raw_error, str) else None
        if receipt.get("status") == "ok":
            outcome = "delivered"
        elif error == "DeviceNotRegistered":
            outcome = "invalid_token"
            invalid += 1
            invalid_device_keys.append((row["user_id"], row["device_id"]))
        else:
            outcome = "failed"
        outcomes.append((row["id"], outcome, error))
    retry_at = isoformat(utc_now() + timedelta(minutes=15))
    statements = [
        *_receipt_outcome_statements(outcomes),
        *_receipt_retry_statements(missing_receipt_ids, retry_at),
        *_disable_device_statements(invalid_device_keys, now),
    ]
    if statements:
        await services.db.batch(statements)
    return {"push_receipts": processed, "invalid_push_devices": invalid}
