import asyncio
import base64
import hashlib
import json
import secrets
from datetime import timedelta
from typing import Any
from uuid import uuid4

from geofishing_api.db.base import Database, Params
from geofishing_api.time import isoformat, parse_datetime, utc_now

COMMUNITY_CHAT_ID = "00000000-0000-4000-8000-0000000000c1"
MAX_CHAT_PAGE = 30
MAX_MESSAGE_PAGE = 100
MAX_EVENT_PAGE = 100
MAX_GROUP_MEMBERS = 50
SOCKET_TICKET_SECONDS = 60
REACTIONS = ("like", "love", "laugh", "wow", "sad", "angry")
D1_MAX_BOUND_PARAMETERS = 100
PUSH_HISTORY_RETENTION = timedelta(days=30)
CHAT_PUSH_COALESCE_WINDOW = timedelta(seconds=5)
ATTACHMENT_DRAFT_RETENTION = timedelta(hours=24)
ATTACHMENT_EVIDENCE_RETENTION = timedelta(days=30)
DEFAULT_MAX_ATTACHMENT_TOTAL_BYTES = 40 * 1024 * 1024


class ChatError(Exception):
    def __init__(self, status_code: int, detail: str) -> None:
        super().__init__(detail)
        self.status_code = status_code
        self.detail = detail


def encode_cursor(updated_at: str, chat_id: str) -> str:
    raw = json.dumps([updated_at, chat_id], separators=(",", ":")).encode()
    return base64.urlsafe_b64encode(raw).decode().rstrip("=")


def decode_cursor(value: str | None) -> tuple[str, str] | None:
    if value is None:
        return None
    try:
        raw = base64.b64decode(value + "=" * (-len(value) % 4), altchars=b"-_", validate=True)
        decoded = json.loads(raw)
        if (
            not isinstance(decoded, list)
            or len(decoded) != 2
            or not all(isinstance(item, str) and item for item in decoded)
        ):
            raise ValueError
        return decoded[0], decoded[1]
    except (ValueError, TypeError, json.JSONDecodeError):
        raise ChatError(400, "Invalid chat cursor") from None


def _author(row: dict[str, Any], prefix: str = "author_") -> dict[str, Any]:
    available = row.get(f"{prefix}status", "active") == "active"
    return {
        "id": row[f"{prefix}id"],
        "name": row[f"{prefix}name"] if available else "Unavailable member",
        "avatar_media_id": row.get(f"{prefix}avatar_media_id") if available else None,
        "avatar_updated_at": row.get(f"{prefix}avatar_updated_at") if available else None,
    }


def _attachment(row: dict[str, Any]) -> dict[str, Any]:
    """Return only member-safe immutable metadata, never the private storage key."""
    return {
        "id": row["id"],
        "kind": row["kind"],
        "file_name": row["file_name"],
        "content_type": row["content_type"],
        "byte_size": int(row["byte_size"]),
        "preview_byte_size": int(row.get("preview_byte_size") or 0),
        "width": int(row["width"]) if row.get("width") is not None else None,
        "height": int(row["height"]) if row.get("height") is not None else None,
        "duration_ms": (int(row["duration_ms"]) if row.get("duration_ms") is not None else None),
    }


class ChatRepository:
    """Canonical chat persistence shared by D1 and local SQLite.

    Durable Objects only coordinate live room signals. Every state returned after a reconnect
    is rebuilt from these tables, which avoids split-brain history and keeps local parity.
    """

    def __init__(self, db: Database) -> None:
        self.db = db

    async def access(self, chat_id: str, user_id: str) -> dict[str, Any]:
        row = await self.db.fetch_one(
            """
            SELECT c.*,
                   COALESCE(cm.role,'member') AS viewer_role,
                   COALESCE(cm.joined_at,c.created_at) AS viewer_joined_at,
                   s.user_id AS state_user_id,COALESCE(s.last_read_message_seq,0) AS last_read_message_seq,
                   s.muted_until,s.notifications_enabled
            FROM chats c
            LEFT JOIN chat_members cm
              ON cm.chat_id=c.id AND cm.user_id=? AND cm.left_at IS NULL
            LEFT JOIN chat_user_state s ON s.chat_id=c.id AND s.user_id=?
            WHERE c.id=? AND (c.kind='community' OR cm.user_id IS NOT NULL)
            """,
            (user_id, user_id, chat_id),
        )
        if row is None:
            raise ChatError(404, "Chat not found")
        return row

    async def _members(self, chat_ids: list[str]) -> dict[str, list[dict[str, Any]]]:
        grouped = {chat_id: [] for chat_id in chat_ids}
        if not chat_ids:
            return grouped
        placeholders = ",".join("?" for _ in chat_ids)
        rows = await self.db.fetch_all(
            f"""
            SELECT cm.chat_id,cm.role,cm.joined_at,u.id AS author_id,u.name AS author_name,
                   u.status AS author_status,
                   u.avatar_media_id AS author_avatar_media_id,
                   u.avatar_updated_at AS author_avatar_updated_at
            FROM chat_members cm JOIN users u ON u.id=cm.user_id
            WHERE cm.chat_id IN ({placeholders}) AND cm.left_at IS NULL
            ORDER BY cm.joined_at,cm.user_id
            """,
            tuple(chat_ids),
        )
        for row in rows:
            grouped[row["chat_id"]].append(
                {
                    **_author(row),
                    "role": row["role"],
                    "joined_at": row["joined_at"],
                    "_available": row["author_status"] == "active",
                }
            )
        return grouped

    async def _message_rows(
        self, chat_id: str, *, before: int | None, limit: int
    ) -> list[dict[str, Any]]:
        predicate = "AND m.message_seq<?" if before is not None else ""
        params: tuple[Any, ...] = (
            (chat_id, before, limit) if before is not None else (chat_id, limit)
        )
        return await self.db.fetch_all(
            f"""
            SELECT m.*,u.id AS author_id,u.name AS author_name,u.status AS author_status,
                   u.avatar_media_id AS author_avatar_media_id,
                   u.avatar_updated_at AS author_avatar_updated_at
            FROM chat_messages m JOIN users u ON u.id=m.author_user_id
            WHERE m.chat_id=? {predicate}
            ORDER BY m.message_seq DESC LIMIT ?
            """,
            params,
        )

    async def _attachments_for_messages(
        self, message_ids: list[str], *, include_retained: bool = False
    ) -> dict[str, list[dict[str, Any]]]:
        grouped = {message_id: [] for message_id in message_ids}
        if not message_ids:
            return grouped
        status_sql = (
            "status IN ('attached','retained')" if include_retained else "status='attached'"
        )
        for offset in range(0, len(message_ids), D1_MAX_BOUND_PARAMETERS):
            chunk = message_ids[offset : offset + D1_MAX_BOUND_PARAMETERS]
            placeholders = ",".join("?" for _ in chunk)
            rows = await self.db.fetch_all(
                f"""
                SELECT id,message_id,kind,file_name,content_type,byte_size,width,height,duration_ms,
                       position,created_at,preview_byte_size
                FROM chat_attachments
                WHERE message_id IN ({placeholders}) AND {status_sql}
                ORDER BY message_id,COALESCE(position,4),created_at,id
                """,
                tuple(chunk),
            )
            for row in rows:
                grouped[row["message_id"]].append(_attachment(row))
        return grouped

    async def _latest_message_rows(self, chat_ids: list[str]) -> list[dict[str, Any]]:
        if not chat_ids:
            return []
        placeholders = ",".join("?" for _ in chat_ids)
        return await self.db.fetch_all(
            f"""
            SELECT m.*,u.id AS author_id,u.name AS author_name,u.status AS author_status,
                   u.avatar_media_id AS author_avatar_media_id,
                   u.avatar_updated_at AS author_avatar_updated_at
            FROM chats c JOIN chat_messages m
              ON m.chat_id=c.id AND m.message_seq=c.next_message_seq-1
            JOIN users u ON u.id=m.author_user_id
            WHERE c.id IN ({placeholders})
            """,
            tuple(chat_ids),
        )

    async def _hydrate_messages(
        self, rows: list[dict[str, Any]], viewer_id: str
    ) -> list[dict[str, Any]]:
        if not rows:
            return []
        ids = [row["id"] for row in rows]
        # All enrichment reads depend only on this page's ids. Send them in one D1
        # round trip, keeping each statement within the bound-parameter limit.
        statements: list[tuple[str, Params]] = []
        kinds: list[str] = []
        for offset in range(0, len(ids), D1_MAX_BOUND_PARAMETERS):
            chunk = ids[offset : offset + D1_MAX_BOUND_PARAMETERS]
            placeholders = ",".join("?" for _ in chunk)
            kinds.append("attachments")
            statements.append(
                (
                    f"""SELECT id,message_id,kind,file_name,content_type,byte_size,width,height,duration_ms,preview_byte_size
                    FROM chat_attachments
                    WHERE message_id IN ({placeholders}) AND status='attached'
                    ORDER BY message_id,COALESCE(position,4),created_at,id""",
                    tuple(chunk),
                )
            )
        # D1 accepts at most 100 bound parameters. Leave one slot for viewer_id.
        for offset in range(0, len(ids), D1_MAX_BOUND_PARAMETERS - 1):
            chunk = ids[offset : offset + D1_MAX_BOUND_PARAMETERS - 1]
            placeholders = ",".join("?" for _ in chunk)
            kinds.append("reactions")
            statements.append(
                (
                    f"""
                    SELECT message_id,reaction,COUNT(*) AS count,
                           MAX(CASE WHEN user_id=? THEN 1 ELSE 0 END) AS viewer_has
                    FROM chat_message_reactions WHERE message_id IN ({placeholders})
                    GROUP BY message_id,reaction ORDER BY reaction
                    """,
                    (viewer_id, *chunk),
                )
            )
        # Each id is bound in both UNION branches, so use at most 50 per query.
        for offset in range(0, len(ids), D1_MAX_BOUND_PARAMETERS // 2):
            chunk = ids[offset : offset + D1_MAX_BOUND_PARAMETERS // 2]
            placeholders = ",".join("?" for _ in chunk)
            kinds.append("seen")
            statements.append(
                (
                    f"""
                    SELECT m.id AS message_id,s.user_id
                    FROM chat_messages m JOIN chat_user_state s ON s.chat_id=m.chat_id
                    JOIN chats c ON c.id=m.chat_id AND c.kind<>'community'
                    JOIN users u ON u.id=s.user_id AND u.status='active'
                    WHERE m.id IN ({placeholders}) AND s.last_read_message_seq>=m.message_seq
                    UNION
                    SELECT id AS message_id,author_user_id AS user_id
                    FROM chat_messages WHERE id IN ({placeholders})
                    """,
                    (*chunk, *chunk),
                )
            )
        reply_ids = list(
            dict.fromkeys(
                row["reply_to_message_id"] for row in rows if row.get("reply_to_message_id")
            )
        )
        for offset in range(0, len(reply_ids), D1_MAX_BOUND_PARAMETERS):
            chunk = reply_ids[offset : offset + D1_MAX_BOUND_PARAMETERS]
            reply_placeholders = ",".join("?" for _ in chunk)
            kinds.append("replies")
            statements.append(
                (
                    f"""
                SELECT m.id,m.deleted_at,u.id AS author_id,u.name AS author_name,u.status AS author_status,
                       u.avatar_media_id AS author_avatar_media_id,
                       u.avatar_updated_at AS author_avatar_updated_at
                FROM chat_messages m JOIN users u ON u.id=m.author_user_id
                WHERE m.id IN ({reply_placeholders})
                """,
                    tuple(chunk),
                )
            )
        results = await self.db.batch(statements)
        grouped: dict[str, list[dict[str, Any]]] = {
            "attachments": [],
            "reactions": [],
            "seen": [],
            "replies": [],
        }
        for kind, result in zip(kinds, results, strict=True):
            grouped[kind].extend(result.rows)
        attachments: dict[str, list[dict[str, Any]]] = {message_id: [] for message_id in ids}
        for item in grouped["attachments"]:
            attachments[item["message_id"]].append(_attachment(item))
        reactions: dict[str, list[dict[str, Any]]] = {message_id: [] for message_id in ids}
        viewer_reactions: dict[str, str] = {}
        for reaction in grouped["reactions"]:
            reactions[reaction["message_id"]].append(
                {"reaction": reaction["reaction"], "count": int(reaction["count"])}
            )
            if int(reaction["viewer_has"] or 0):
                viewer_reactions[reaction["message_id"]] = reaction["reaction"]
        seen: dict[str, list[str]] = {message_id: [] for message_id in ids}
        for item in grouped["seen"]:
            seen[item["message_id"]].append(item["user_id"])
        reply_current = {item["id"]: item for item in grouped["replies"]}
        hydrated: list[dict[str, Any]] = []
        for row in rows:
            reply_to = None
            if row.get("reply_snapshot_json"):
                try:
                    reply_to = json.loads(row["reply_snapshot_json"])
                except (TypeError, json.JSONDecodeError):
                    reply_to = None
            if reply_to is not None and row.get("reply_to_message_id") in reply_current:
                current_reply = reply_current[row["reply_to_message_id"]]
                reply_to["sender"] = _author(current_reply)
                if current_reply["deleted_at"] is not None:
                    reply_to["body"] = None
                    reply_to["attachments"] = []
                    reply_to["unsent_at"] = current_reply["deleted_at"]
            hydrated.append(
                {
                    "id": row["id"],
                    "chat_id": row["chat_id"],
                    "sender": _author(row),
                    "body": row["body"],
                    "attachments": attachments[row["id"]] if row["deleted_at"] is None else [],
                    "reply_to": reply_to,
                    "message_sequence": int(row["message_seq"]),
                    "version": int(row["version"]),
                    "created_at": row["created_at"],
                    "updated_at": row["updated_at"],
                    "unsent_at": row["deleted_at"],
                    "reactions": reactions[row["id"]],
                    "viewer_reaction": viewer_reactions.get(row["id"]),
                    "seen_by_user_ids": sorted(set(seen[row["id"]])),
                }
            )
        return hydrated

    async def _hydrate_chats(
        self, rows: list[dict[str, Any]], viewer_id: str, *, details: bool
    ) -> list[dict[str, Any]]:
        if not rows:
            return []
        ids = [row["id"] for row in rows]
        members_by_chat, latest_rows, blocked = await asyncio.gather(
            self._members(ids),
            self._latest_message_rows(ids),
            self.db.fetch_all(
                "SELECT blocker_user_id,blocked_user_id FROM chat_blocks "
                "WHERE blocker_user_id=? OR blocked_user_id=?",
                (viewer_id, viewer_id),
            ),
        )
        latest_messages = await self._hydrate_messages(latest_rows, viewer_id)
        latest_by_chat = {message["chat_id"]: message for message in latest_messages}
        viewer_blocked_ids = {
            row["blocked_user_id"] for row in blocked if row["blocker_user_id"] == viewer_id
        }
        blocked_relationship_ids = {
            row["blocked_user_id"]
            if row["blocker_user_id"] == viewer_id
            else row["blocker_user_id"]
            for row in blocked
        }
        now = isoformat(utc_now())
        result: list[dict[str, Any]] = []
        for row in rows:
            members = members_by_chat[row["id"]]
            if row["kind"] == "direct":
                peer = next((member for member in members if member["id"] != viewer_id), None)
                title = peer["name"] if peer else "Unavailable member"
                viewer_has_blocked_peer = bool(peer and peer["id"] in viewer_blocked_ids)
                direct_interactions_blocked = bool(
                    peer is None
                    or not peer.get("_available", False)
                    or peer["id"] in blocked_relationship_ids
                )
            else:
                title = row["title"]
                viewer_has_blocked_peer = False
                direct_interactions_blocked = False
            latest_sequence = max(0, int(row["next_message_seq"]) - 1)
            last_read = min(latest_sequence, int(row.get("last_read_message_seq") or 0))
            item: dict[str, Any] = {
                "id": row["id"],
                "kind": row["kind"],
                "title": title,
                "members": members,
                "last_message": latest_by_chat.get(row["id"]),
                "unread_count": max(0, latest_sequence - last_read),
                "muted": (
                    int(row.get("notifications_enabled") or 0) == 0
                    if row["kind"] == "community"
                    else bool(row.get("muted_until") and row["muted_until"] > now)
                ),
                "latest_message_sequence": latest_sequence,
                "latest_event_sequence": max(0, int(row["next_event_seq"]) - 1),
                "updated_at": row["updated_at"],
            }
            if details:
                item.update(
                    viewer_role=row.get("viewer_role") or "member",
                    last_read_message_sequence=last_read,
                    typing_user_ids=[],
                    viewer_has_blocked_peer=viewer_has_blocked_peer,
                    direct_interactions_blocked=direct_interactions_blocked,
                )
            result.append(item)
        return result

    async def list_chats(
        self, user_id: str, limit: int, cursor: tuple[str, str] | None
    ) -> tuple[list[dict[str, Any]], int, str | None]:
        cursor_sql = "AND (c.updated_at<? OR (c.updated_at=? AND c.id<?))" if cursor else ""
        params: tuple[Any, ...] = (
            (user_id, user_id, cursor[0], cursor[0], cursor[1], limit + 1)
            if cursor
            else (user_id, user_id, limit + 1)
        )
        rows = await self.db.fetch_all(
            f"""
            SELECT c.*,COALESCE(cm.role,'member') AS viewer_role,s.user_id AS state_user_id,
                   COALESCE(cm.joined_at,c.created_at) AS viewer_joined_at,
                   COALESCE(s.last_read_message_seq,0) AS last_read_message_seq,s.muted_until,
                   s.notifications_enabled
            FROM chats c
            LEFT JOIN chat_members cm
              ON cm.chat_id=c.id AND cm.user_id=? AND cm.left_at IS NULL
            LEFT JOIN chat_user_state s ON s.chat_id=c.id AND s.user_id=?
            WHERE (c.kind='community' OR cm.user_id IS NOT NULL) {cursor_sql}
            ORDER BY c.updated_at DESC,c.id DESC LIMIT ?
            """,
            params,
        )
        selected = rows[:limit]
        items = await self._hydrate_chats(selected, user_id, details=False)
        total_unread_row = await self.db.fetch_one(
            """
            SELECT COALESCE(SUM(MAX(0,(c.next_message_seq-1)-COALESCE(s.last_read_message_seq,0))),0)
                   AS total_unread
            FROM chats c
            LEFT JOIN chat_members cm ON cm.chat_id=c.id AND cm.user_id=? AND cm.left_at IS NULL
            LEFT JOIN chat_user_state s ON s.chat_id=c.id AND s.user_id=?
            WHERE c.kind='community' OR cm.user_id IS NOT NULL
            """,
            (user_id, user_id),
        )
        next_cursor = (
            encode_cursor(selected[-1]["updated_at"], selected[-1]["id"])
            if len(rows) > limit and selected
            else None
        )
        return items, int(total_unread_row["total_unread"] or 0), next_cursor

    async def get_chat(self, chat_id: str, user_id: str) -> dict[str, Any]:
        row = await self.access(chat_id, user_id)
        return (await self._hydrate_chats([row], user_id, details=True))[0]

    async def create_direct(self, user_id: str, peer_id: str) -> dict[str, Any]:
        if user_id == peer_id:
            raise ChatError(409, "A direct chat requires another member")
        peer = await self.db.fetch_one(
            "SELECT id FROM users WHERE id=? AND status='active'", (peer_id,)
        )
        if peer is None:
            raise ChatError(404, "Member not found")
        blocked = await self.db.fetch_one(
            """
            SELECT 1 AS blocked FROM chat_blocks
            WHERE (blocker_user_id=? AND blocked_user_id=?)
               OR (blocker_user_id=? AND blocked_user_id=?) LIMIT 1
            """,
            (user_id, peer_id, peer_id, user_id),
        )
        if blocked:
            raise ChatError(403, "Direct chat is unavailable between these members")
        direct_key = ":".join(sorted((user_id, peer_id)))
        now = isoformat(utc_now())
        candidate = str(uuid4())
        await self.db.batch(
            [
                (
                    "INSERT OR IGNORE INTO chats(id,kind,title,direct_key,created_by_user_id,created_at,updated_at) "
                    "VALUES(?,'direct',NULL,?,?,?,?)",
                    (candidate, direct_key, user_id, now, now),
                ),
                (
                    "INSERT OR IGNORE INTO chat_members(chat_id,user_id,role,joined_at) "
                    "SELECT id,?,'member',? FROM chats WHERE direct_key=?",
                    (user_id, now, direct_key),
                ),
                (
                    "INSERT OR IGNORE INTO chat_members(chat_id,user_id,role,joined_at) "
                    "SELECT id,?,'member',? FROM chats WHERE direct_key=?",
                    (peer_id, now, direct_key),
                ),
            ]
        )
        chat = await self.db.fetch_one("SELECT id FROM chats WHERE direct_key=?", (direct_key,))
        return await self.get_chat(chat["id"], user_id)

    async def create_group(
        self, chat_id: str, user_id: str, title: str, member_ids: list[str]
    ) -> dict[str, Any]:
        unique = list(dict.fromkeys(member_ids))
        unique = [member_id for member_id in unique if member_id != user_id]
        if len(unique) < 2:
            raise ChatError(422, "A group requires at least three members including you")
        if len(unique) + 1 > MAX_GROUP_MEMBERS:
            raise ChatError(422, f"A group can contain at most {MAX_GROUP_MEMBERS} members")
        placeholders = ",".join("?" for _ in unique)
        active = await self.db.fetch_all(
            f"SELECT id FROM users WHERE id IN ({placeholders}) AND status='active'",
            tuple(unique),
        )
        if {row["id"] for row in active} != set(unique):
            raise ChatError(404, "One or more members were not found")
        existing = await self.db.fetch_one("SELECT * FROM chats WHERE id=?", (chat_id,))
        if existing:
            if existing["kind"] != "group" or existing["created_by_user_id"] != user_id:
                raise ChatError(409, "Chat ID is already in use")
            member_rows = await self.db.fetch_all(
                "SELECT user_id FROM chat_members WHERE chat_id=? AND left_at IS NULL",
                (chat_id,),
            )
            expected_members = {user_id, *unique}
            if (
                existing["title"] != title
                or {row["user_id"] for row in member_rows} != expected_members
            ):
                raise ChatError(409, "Chat ID is already in use with different details")
            return await self.get_chat(chat_id, user_id)
        now = isoformat(utc_now())
        statements = [
            (
                "INSERT INTO chats(id,kind,title,created_by_user_id,created_at,updated_at) "
                "VALUES(?,'group',?,?,?,?)",
                (chat_id, title, user_id, now, now),
            ),
            (
                "INSERT INTO chat_members(chat_id,user_id,role,joined_at) VALUES(?,?,'owner',?)",
                (chat_id, user_id, now),
            ),
        ]
        # One statement per member would cross D1 Free's 50-query invocation budget
        # for a maximum-size group. Three parameters per row permits 33 rows/query.
        for offset in range(0, len(unique), D1_MAX_BOUND_PARAMETERS // 3):
            chunk = unique[offset : offset + D1_MAX_BOUND_PARAMETERS // 3]
            values = ",".join("(?,?,'member',?)" for _ in chunk)
            params = tuple(value for member_id in chunk for value in (chat_id, member_id, now))
            statements.append(
                (
                    "INSERT INTO chat_members(chat_id,user_id,role,joined_at) VALUES " + values,
                    params,
                )
            )
        await self.db.batch(statements)
        return await self.get_chat(chat_id, user_id)

    async def update_title(self, chat_id: str, user_id: str, title: str) -> dict[str, Any]:
        access = await self.access(chat_id, user_id)
        if access["kind"] != "group":
            raise ChatError(409, "Only group chats can be renamed")
        if access["viewer_role"] not in ("owner", "admin"):
            raise ChatError(403, "A group administrator is required")
        now = isoformat(utc_now())
        await self.db.batch(
            [
                (
                    "UPDATE chats SET title=?,updated_at=?,next_event_seq=next_event_seq+1 WHERE id=?",
                    (title, now, chat_id),
                ),
                (
                    "INSERT INTO chat_events(chat_id,event_seq,event_type,actor_user_id,entity_id,payload_json,created_at) "
                    "SELECT id,next_event_seq-1,'chat.updated',?,id,?,? FROM chats WHERE id=?",
                    (user_id, json.dumps({"title": title}), now, chat_id),
                ),
            ]
        )
        return await self.get_chat(chat_id, user_id)

    async def messages(
        self, chat_id: str, user_id: str, before: int | None, limit: int
    ) -> tuple[list[dict[str, Any]], int | None, int]:
        access = await self.access(chat_id, user_id)
        # Capture before reading messages: catch-up may replay an intervening write,
        # but must never skip one missing from this snapshot.
        latest_event_sequence = max(0, int(access["next_event_seq"]) - 1)
        rows = await self._message_rows(chat_id, before=before, limit=limit + 1)
        selected = rows[:limit]
        items = await self._hydrate_messages(selected, user_id)
        next_before = int(selected[-1]["message_seq"]) if len(rows) > limit and selected else None
        return items, next_before, latest_event_sequence

    async def message(self, chat_id: str, message_id: str, user_id: str) -> dict[str, Any]:
        await self.access(chat_id, user_id)
        row = await self.db.fetch_one(
            """
            SELECT m.*,u.id AS author_id,u.name AS author_name,u.status AS author_status,
                   u.avatar_media_id AS author_avatar_media_id,
                   u.avatar_updated_at AS author_avatar_updated_at
            FROM chat_messages m JOIN users u ON u.id=m.author_user_id
            WHERE m.chat_id=? AND m.id=?
            """,
            (chat_id, message_id),
        )
        if row is None:
            raise ChatError(404, "Message not found")
        return (await self._hydrate_messages([row], user_id))[0]

    async def _assert_direct_unblocked(self, access: dict[str, Any], user_id: str) -> None:
        if access["kind"] != "direct":
            return
        blocked = await self.db.fetch_one(
            """
            SELECT 1 AS blocked FROM chat_members mine LEFT JOIN chat_members peer
              ON peer.chat_id=mine.chat_id AND peer.user_id<>mine.user_id AND peer.left_at IS NULL
            LEFT JOIN users peer_user ON peer_user.id=peer.user_id
            WHERE mine.chat_id=? AND mine.user_id=? AND mine.left_at IS NULL AND (
              peer.user_id IS NULL OR peer_user.status<>'active' OR EXISTS(
                SELECT 1 FROM chat_blocks b
                WHERE (b.blocker_user_id=mine.user_id AND b.blocked_user_id=peer.user_id)
                   OR (b.blocker_user_id=peer.user_id AND b.blocked_user_id=mine.user_id)
              )
            ) LIMIT 1
            """,
            (access["id"], user_id),
        )
        if blocked:
            raise ChatError(403, "Messages are unavailable between these members")

    async def attachment_by_id(self, attachment_id: str) -> dict[str, Any] | None:
        return await self.db.fetch_one(
            "SELECT * FROM chat_attachments WHERE id=?", (attachment_id,)
        )

    async def save_pending_attachment(
        self,
        *,
        attachment_id: str,
        chat_id: str,
        user_id: str,
        draft_message_id: str,
        kind: str,
        file_name: str,
        content_type: str,
        byte_size: int,
        sha256_hex: str,
        storage_key: str,
        width: int | None,
        height: int | None,
        duration_ms: int | None,
        create_payload_hash: str,
        preview_byte_size: int = 0,
    ) -> tuple[str, dict[str, Any] | None]:
        """Persist one immutable upload as a private, short-lived message draft.

        Object storage is written first under a random key. This insert then decides which
        attempt won the client-generated attachment id; a losing caller may safely delete
        only its own random object without touching the winner.
        """
        access = await self.access(chat_id, user_id)
        await self._assert_direct_unblocked(access, user_id)
        existing = await self.attachment_by_id(attachment_id)
        if existing is not None:
            if (
                existing["chat_id"] == chat_id
                and existing["uploader_user_id"] == user_id
                and existing["draft_message_id"] == draft_message_id
                and existing["create_payload_hash"] == create_payload_hash
            ):
                return "existing", existing
            return "conflict", existing

        now_dt = utc_now()
        now = isoformat(now_dt)
        expires = isoformat(now_dt + ATTACHMENT_DRAFT_RETENTION)
        inserted = await self.db.execute(
            """
            INSERT OR IGNORE INTO chat_attachments(
              id,chat_id,uploader_user_id,draft_message_id,message_id,position,kind,file_name,
              content_type,byte_size,sha256_hex,storage_key,width,height,duration_ms,
              create_payload_hash,status,expires_at,attached_at,retain_until,created_at,updated_at,preview_byte_size
            )
            SELECT ?,c.id,?,?,NULL,NULL,?,?,?,?,?,?,?,?,?,?,'ready',?,NULL,NULL,?,?,?
            FROM chats c WHERE c.id=? AND (
              (c.kind='community' AND EXISTS(
                SELECT 1 FROM users u WHERE u.id=? AND u.status='active'
              )) OR EXISTS(
                SELECT 1 FROM chat_members cm JOIN users u
                  ON u.id=cm.user_id AND u.status='active'
                WHERE cm.chat_id=c.id AND cm.user_id=? AND cm.left_at IS NULL
              )
            )
            AND (c.kind<>'direct' OR (
              EXISTS(
                SELECT 1 FROM chat_members peer JOIN users peer_user
                  ON peer_user.id=peer.user_id AND peer_user.status='active'
                WHERE peer.chat_id=c.id AND peer.user_id<>? AND peer.left_at IS NULL
              )
              AND NOT EXISTS(
                SELECT 1 FROM chat_members peer JOIN chat_blocks block ON
                  (block.blocker_user_id=? AND block.blocked_user_id=peer.user_id)
                  OR (block.blocker_user_id=peer.user_id AND block.blocked_user_id=?)
                WHERE peer.chat_id=c.id AND peer.user_id<>? AND peer.left_at IS NULL
              )
            ))
            """,
            (
                attachment_id,
                user_id,
                draft_message_id,
                kind,
                file_name,
                content_type,
                byte_size,
                sha256_hex,
                storage_key,
                width,
                height,
                duration_ms,
                create_payload_hash,
                expires,
                now,
                now,
                preview_byte_size,
                chat_id,
                user_id,
                user_id,
                user_id,
                user_id,
                user_id,
                user_id,
            ),
        )
        stored = await self.attachment_by_id(attachment_id)
        if inserted.rows_affected and stored is not None:
            return "created", stored
        if stored is not None and (
            stored["chat_id"] == chat_id
            and stored["uploader_user_id"] == user_id
            and stored["draft_message_id"] == draft_message_id
            and stored["create_payload_hash"] == create_payload_hash
        ):
            return "existing", stored
        return "conflict", stored

    async def attachment_content(
        self, chat_id: str, attachment_id: str, user_id: str
    ) -> dict[str, Any]:
        await self.access(chat_id, user_id)
        row = await self.db.fetch_one(
            """
            SELECT a.* FROM chat_attachments a
            JOIN chat_messages m ON m.id=a.message_id AND m.chat_id=a.chat_id
            WHERE a.id=? AND a.chat_id=? AND a.status='attached'
              AND m.deleted_at IS NULL AND m.attachment_count>0
            """,
            (attachment_id, chat_id),
        )
        if row is None:
            raise ChatError(404, "Attachment not found")
        return row

    async def purge_expired_attachments(self, now: str, limit: int) -> list[str]:
        """Remove only rows that are still disposable and return their exact object keys.

        A message send may claim a ready row between the candidate read and this batch.
        The status predicate on every delete makes that race harmless; only successful
        deletes are returned to the caller for irreversible object-store cleanup.
        """
        candidates = await self.db.fetch_all(
            """
            SELECT id,storage_key,status,preview_byte_size FROM chat_attachments
            WHERE (status='ready' AND expires_at<=?)
               OR (status='retained' AND retain_until IS NOT NULL AND retain_until<=?)
            ORDER BY COALESCE(retain_until,expires_at),id LIMIT ?
            """,
            (now, now, min(limit, 25)),
        )
        if not candidates:
            return []
        results = await self.db.batch(
            [
                (
                    "DELETE FROM chat_attachments WHERE id=? AND storage_key=? AND "
                    "((status='ready' AND expires_at<=?) OR "
                    "(status='retained' AND retain_until IS NOT NULL AND retain_until<=?))",
                    (row["id"], row["storage_key"], now, now),
                )
                for row in candidates
            ]
        )
        return [
            key
            for row, result in zip(candidates, results, strict=True)
            if result.rows_affected
            for key in (
                [row["storage_key"], row["storage_key"] + ".preview"]
                if row["preview_byte_size"]
                else [row["storage_key"]]
            )
        ]

    async def send_message(
        self,
        chat_id: str,
        user_id: str,
        message_id: str,
        body: str | None,
        reply_to_message_id: str | None,
        attachment_ids: list[str] | None = None,
        max_attachment_total_bytes: int = DEFAULT_MAX_ATTACHMENT_TOTAL_BYTES,
    ) -> dict[str, Any]:
        attachment_ids = attachment_ids or []
        if body is None and not attachment_ids:
            raise ChatError(422, "A message needs text or an attachment")
        if len(attachment_ids) > 4 or len(set(attachment_ids)) != len(attachment_ids):
            raise ChatError(422, "A message can use up to four unique attachments")
        access = await self.access(chat_id, user_id)
        # Preserve the pre-attachment hash for text-only messages so a retry sent by a
        # client during a rolling deployment remains idempotent.
        hash_input: list[Any] = [body, reply_to_message_id]
        if attachment_ids:
            hash_input.append(attachment_ids)
        payload_hash = hashlib.sha256(
            json.dumps(hash_input, separators=(",", ":")).encode()
        ).hexdigest()
        existing = await self.db.fetch_one(
            "SELECT chat_id,author_user_id,create_payload_hash FROM chat_messages WHERE id=?",
            (message_id,),
        )
        if existing:
            if (
                existing["chat_id"] == chat_id
                and existing["author_user_id"] == user_id
                and existing["create_payload_hash"] == payload_hash
            ):
                return await self.message(chat_id, message_id, user_id)
            raise ChatError(409, "Message ID is already in use")
        await self._assert_direct_unblocked(access, user_id)

        pending_attachments: list[dict[str, Any]] = []
        if attachment_ids:
            placeholders = ",".join("?" for _ in attachment_ids)
            pending_rows = await self.db.fetch_all(
                f"SELECT * FROM chat_attachments WHERE id IN ({placeholders})",
                tuple(attachment_ids),
            )
            by_id = {row["id"]: row for row in pending_rows}
            pending_attachments = [by_id[item] for item in attachment_ids if item in by_id]
            now_for_drafts = isoformat(utc_now())
            if len(pending_attachments) != len(attachment_ids) or any(
                row["chat_id"] != chat_id
                or row["uploader_user_id"] != user_id
                or row["draft_message_id"] != message_id
                or row["status"] != "ready"
                or row["expires_at"] <= now_for_drafts
                for row in pending_attachments
            ):
                raise ChatError(409, "An attachment is unavailable; upload it again")
            if len(pending_attachments) > 1 and any(
                row["kind"] != "image" for row in pending_attachments
            ):
                raise ChatError(422, "A video, voice message, or file must be sent by itself")
            if (
                sum(int(row["byte_size"]) for row in pending_attachments)
                > max_attachment_total_bytes
            ):
                raise ChatError(413, "Attachments are too large in total")

        reply_snapshot = None
        reply_version: int | None = None
        if reply_to_message_id:
            reply = await self.db.fetch_one(
                """
                SELECT m.id,m.body,m.deleted_at,m.version,u.id AS author_id,u.name AS author_name,
                       u.status AS author_status,
                       u.avatar_media_id AS author_avatar_media_id,
                       u.avatar_updated_at AS author_avatar_updated_at
                FROM chat_messages m JOIN users u ON u.id=m.author_user_id
                WHERE m.id=? AND m.chat_id=?
                """,
                (reply_to_message_id, chat_id),
            )
            if reply is None:
                raise ChatError(409, "Reply target is not in this chat")
            if reply["deleted_at"] is not None:
                raise ChatError(409, "An unsent message cannot be replied to")
            reply_version = int(reply["version"])
            reply_attachments = await self._attachments_for_messages([reply["id"]])
            reply_snapshot = json.dumps(
                {
                    "id": reply["id"],
                    "sender": _author(reply),
                    "body": reply["body"],
                    "attachments": reply_attachments[reply["id"]],
                    "unsent_at": reply["deleted_at"],
                },
                separators=(",", ":"),
            )
        now_value = utc_now()
        now = isoformat(now_value)
        push_available_at = isoformat(now_value + CHAT_PUSH_COALESCE_WINDOW)
        payload = json.dumps({"message_id": message_id}, separators=(",", ":"))
        expected_message_sequence = int(access["next_message_seq"])
        expected_event_sequence = int(access["next_event_seq"])
        write_access_sql = """
          AND (
            (c.kind='community' AND EXISTS(
              SELECT 1 FROM users active_user WHERE active_user.id=? AND active_user.status='active'
            ))
            OR (c.kind<>'community' AND EXISTS(
              SELECT 1 FROM chat_members active_member JOIN users active_user
                ON active_user.id=active_member.user_id AND active_user.status='active'
              WHERE active_member.chat_id=c.id AND active_member.user_id=?
                AND active_member.left_at IS NULL
            ))
          )
          AND (c.kind<>'direct' OR (
            EXISTS(
              SELECT 1 FROM chat_members peer JOIN users peer_user
                ON peer_user.id=peer.user_id AND peer_user.status='active'
              WHERE peer.chat_id=c.id AND peer.user_id<>? AND peer.left_at IS NULL
            )
            AND NOT EXISTS(
              SELECT 1 FROM chat_members mine JOIN chat_members peer
                ON peer.chat_id=mine.chat_id AND peer.user_id<>mine.user_id
                AND peer.left_at IS NULL
              JOIN chat_blocks block ON
                (block.blocker_user_id=mine.user_id AND block.blocked_user_id=peer.user_id)
                OR (block.blocker_user_id=peer.user_id AND block.blocked_user_id=mine.user_id)
              WHERE mine.chat_id=c.id AND mine.user_id=? AND mine.left_at IS NULL
            )
          ))
        """
        reply_guard_sql = (
            " AND EXISTS(SELECT 1 FROM chat_messages reply WHERE reply.id=? "
            "AND reply.chat_id=c.id AND reply.version=? AND reply.deleted_at IS NULL)"
            if reply_to_message_id
            else ""
        )
        reply_guard_params: tuple[Any, ...] = (
            (reply_to_message_id, reply_version) if reply_to_message_id else ()
        )
        attachment_guard_sql = ""
        attachment_guard_params: tuple[Any, ...] = ()
        attached_guard_sql = ""
        attached_guard_params: tuple[Any, ...] = ()
        attachment_claims: list[tuple[str, tuple[Any, ...]]] = []
        if attachment_ids:
            attachment_placeholders = ",".join("?" for _ in attachment_ids)
            attachment_guard_sql = (
                f" AND (SELECT COUNT(*) FROM chat_attachments a WHERE a.id IN "
                f"({attachment_placeholders}) AND a.chat_id=c.id AND a.uploader_user_id=? "
                "AND a.draft_message_id=? AND a.status='ready' AND a.expires_at>?)=?"
            )
            attachment_guard_params = (
                *attachment_ids,
                user_id,
                message_id,
                now,
                len(attachment_ids),
            )
            attached_guard_sql = (
                " AND (SELECT COUNT(*) FROM chat_attachments a WHERE a.message_id=? "
                "AND a.status='attached')=?"
            )
            attached_guard_params = (message_id, len(attachment_ids))
            attachment_claims = [
                (
                    "UPDATE chat_attachments SET status='attached',message_id=?,position=?,"
                    "attached_at=?,updated_at=? WHERE id=? AND chat_id=? AND uploader_user_id=? "
                    "AND draft_message_id=? AND status='ready' AND expires_at>? AND EXISTS("
                    "SELECT 1 FROM chat_messages m WHERE m.id=? AND m.chat_id=? "
                    "AND m.author_user_id=? AND m.create_payload_hash=?)",
                    (
                        message_id,
                        position,
                        now,
                        now,
                        attachment_id,
                        chat_id,
                        user_id,
                        message_id,
                        now,
                        message_id,
                        chat_id,
                        user_id,
                        payload_hash,
                    ),
                )
                for position, attachment_id in enumerate(attachment_ids)
            ]
        try:
            results = await self.db.batch(
                [
                    (
                        "INSERT INTO chat_messages(id,chat_id,message_seq,author_user_id,body,"
                        "attachment_count,reply_to_message_id,reply_snapshot_json,create_payload_hash,"
                        "created_at,updated_at) SELECT ?,c.id,?,?,?,?,?,?,?,?,? FROM chats c WHERE c.id=? "
                        "AND c.next_message_seq=? AND c.next_event_seq=? "
                        f"{write_access_sql}{reply_guard_sql}{attachment_guard_sql}",
                        (
                            message_id,
                            expected_message_sequence,
                            user_id,
                            body,
                            len(attachment_ids),
                            reply_to_message_id,
                            reply_snapshot,
                            payload_hash,
                            now,
                            now,
                            chat_id,
                            expected_message_sequence,
                            expected_event_sequence,
                            user_id,
                            user_id,
                            user_id,
                            user_id,
                            *reply_guard_params,
                            *attachment_guard_params,
                        ),
                    ),
                    *attachment_claims,
                    (
                        "UPDATE chats SET next_message_seq=next_message_seq+1,"
                        "next_event_seq=next_event_seq+1,updated_at=? WHERE id=? "
                        "AND next_message_seq=? AND next_event_seq=? AND EXISTS("
                        "SELECT 1 FROM chat_messages WHERE id=? AND chat_id=? "
                        "AND message_seq=? AND author_user_id=? AND create_payload_hash=?"
                        f"{attached_guard_sql})",
                        (
                            now,
                            chat_id,
                            expected_message_sequence,
                            expected_event_sequence,
                            message_id,
                            chat_id,
                            expected_message_sequence,
                            user_id,
                            payload_hash,
                            *attached_guard_params,
                        ),
                    ),
                    (
                        "INSERT INTO chat_events(chat_id,event_seq,event_type,actor_user_id,entity_id,payload_json,created_at) "
                        "SELECT id,?,'message.created',?,?,?,? FROM chats WHERE id=? AND EXISTS("
                        "SELECT 1 FROM chat_messages WHERE id=? AND chat_id=? AND message_seq=?)",
                        (
                            expected_event_sequence,
                            user_id,
                            message_id,
                            payload,
                            now,
                            chat_id,
                            message_id,
                            chat_id,
                            expected_message_sequence,
                        ),
                    ),
                    (
                        "INSERT INTO chat_user_state(chat_id,user_id,last_read_message_seq,notifications_enabled,updated_at) "
                        "SELECT id,?,?,CASE WHEN kind='community' THEN 0 ELSE 1 END,? "
                        "FROM chats WHERE id=? AND EXISTS(SELECT 1 FROM chat_messages "
                        "WHERE id=? AND chat_id=?) ON CONFLICT(chat_id,user_id) DO UPDATE SET "
                        "last_read_message_seq=MAX(chat_user_state.last_read_message_seq,excluded.last_read_message_seq),"
                        "updated_at=excluded.updated_at",
                        (
                            user_id,
                            expected_message_sequence,
                            now,
                            chat_id,
                            message_id,
                            chat_id,
                        ),
                    ),
                    (
                        "UPDATE chat_push_outbox SET event_seq=?,payload_json=?,"
                        "notification_count=notification_count+1,available_at=? WHERE id=("
                        "SELECT o.id FROM chat_push_outbox o WHERE o.source_type='chat' "
                        "AND o.chat_id=? AND o.target_user_id='*' AND o.delivered_at IS NULL "
                        "AND o.delivery_started_at IS NULL ORDER BY o.id DESC LIMIT 1) AND EXISTS("
                        "SELECT 1 FROM chat_events WHERE chat_id=? AND event_seq=? "
                        "AND entity_id=? AND event_type='message.created')",
                        (
                            expected_event_sequence,
                            payload,
                            push_available_at,
                            chat_id,
                            chat_id,
                            expected_event_sequence,
                            message_id,
                        ),
                    ),
                    (
                        "INSERT OR IGNORE INTO chat_push_outbox(source_type,chat_id,"
                        "first_event_seq,event_seq,target_user_id,payload_json,notification_count,"
                        "available_at) SELECT 'chat',id,?,?,'*',?,1,? FROM chats WHERE id=? "
                        "AND EXISTS(SELECT 1 FROM chat_events WHERE chat_id=? AND event_seq=? "
                        "AND entity_id=? AND event_type='message.created')",
                        (
                            expected_event_sequence,
                            expected_event_sequence,
                            payload,
                            push_available_at,
                            chat_id,
                            chat_id,
                            expected_event_sequence,
                            message_id,
                        ),
                    ),
                ]
            )
        except Exception:
            # A retried client UUID may have won concurrently. Return that committed message,
            # but never disguise an identifier owned by another author/chat as success.
            existing = await self.db.fetch_one(
                "SELECT chat_id,author_user_id,create_payload_hash FROM chat_messages WHERE id=?",
                (message_id,),
            )
            if (
                not existing
                or existing["chat_id"] != chat_id
                or existing["author_user_id"] != user_id
                or existing["create_payload_hash"] != payload_hash
            ):
                raise
        else:
            if not results[0].rows_affected:
                existing = await self.db.fetch_one(
                    "SELECT chat_id,author_user_id,create_payload_hash FROM chat_messages WHERE id=?",
                    (message_id,),
                )
                if existing and (
                    existing["chat_id"] != chat_id
                    or existing["author_user_id"] != user_id
                    or existing["create_payload_hash"] != payload_hash
                ):
                    raise ChatError(409, "Message ID is already in use")
                if existing:
                    return await self.message(chat_id, message_id, user_id)
                latest_access = await self.access(chat_id, user_id)
                await self._assert_direct_unblocked(latest_access, user_id)
                raise ChatError(409, "Chat changed while the message was being sent; retry")
        return await self.message(chat_id, message_id, user_id)

    async def edit_message(
        self, chat_id: str, message_id: str, user_id: str, body: str, expected_version: int
    ) -> dict[str, Any]:
        access = await self.access(chat_id, user_id)
        await self._assert_direct_unblocked(access, user_id)
        current = await self.db.fetch_one(
            "SELECT * FROM chat_messages WHERE id=? AND chat_id=?", (message_id, chat_id)
        )
        if current is None:
            raise ChatError(404, "Message not found")
        if current["author_user_id"] != user_id:
            raise ChatError(403, "Only the sender can edit this message")
        if current["deleted_at"] is not None:
            raise ChatError(409, "An unsent message cannot be edited")
        if int(current["version"]) != expected_version:
            raise ChatError(409, "Message changed on another device")
        if utc_now() - parse_datetime(current["created_at"]) > timedelta(minutes=15):
            raise ChatError(409, "Messages can only be edited for 15 minutes")
        if current["body"] == body:
            return await self.message(chat_id, message_id, user_id)
        now = isoformat(utc_now())
        cutoff = isoformat(utc_now() - timedelta(minutes=15))
        payload = json.dumps({"message_id": message_id}, separators=(",", ":"))
        results = await self.db.batch(
            [
                (
                    "INSERT INTO chat_message_audit(message_id,chat_id,message_version,author_user_id,body,"
                    "reply_snapshot_json,action,actor_user_id,captured_at,retain_until) "
                    "SELECT id,chat_id,version,author_user_id,body,reply_snapshot_json,'edit',?,?,? "
                    "FROM chat_messages WHERE id=? AND chat_id=? AND version=? AND deleted_at IS NULL "
                    "AND created_at>=?",
                    (
                        user_id,
                        now,
                        isoformat(utc_now() + timedelta(days=30)),
                        message_id,
                        chat_id,
                        expected_version,
                        cutoff,
                    ),
                ),
                (
                    "UPDATE chats SET next_event_seq=next_event_seq+1,updated_at=? WHERE id=? AND EXISTS("
                    "SELECT 1 FROM chat_messages WHERE id=? AND chat_id=? AND author_user_id=? "
                    "AND version=? AND deleted_at IS NULL AND created_at>=?)",
                    (now, chat_id, message_id, chat_id, user_id, expected_version, cutoff),
                ),
                (
                    "UPDATE chat_messages SET body=?,version=version+1,updated_at=? "
                    "WHERE id=? AND chat_id=? AND author_user_id=? AND version=? AND deleted_at IS NULL "
                    "AND created_at>=?",
                    (body, now, message_id, chat_id, user_id, expected_version, cutoff),
                ),
                (
                    "INSERT INTO chat_events(chat_id,event_seq,event_type,actor_user_id,entity_id,payload_json,created_at) "
                    "SELECT id,next_event_seq-1,'message.updated',?,?,?,? FROM chats WHERE id=? AND EXISTS("
                    "SELECT 1 FROM chat_messages WHERE id=? AND chat_id=? AND author_user_id=? "
                    "AND version=? AND updated_at=? AND body=? AND deleted_at IS NULL)",
                    (
                        user_id,
                        message_id,
                        payload,
                        now,
                        chat_id,
                        message_id,
                        chat_id,
                        user_id,
                        expected_version + 1,
                        now,
                        body,
                    ),
                ),
            ]
        )
        if not results[2].rows_affected:
            raise ChatError(409, "Message changed on another device")
        return await self.message(chat_id, message_id, user_id)

    async def unsend_message(
        self, chat_id: str, message_id: str, user_id: str, expected_version: int
    ) -> dict[str, Any]:
        await self.access(chat_id, user_id)
        current = await self.db.fetch_one(
            "SELECT * FROM chat_messages WHERE id=? AND chat_id=?", (message_id, chat_id)
        )
        if current is None:
            raise ChatError(404, "Message not found")
        if current["author_user_id"] != user_id:
            raise ChatError(403, "Only the sender can unsend this message")
        if current["deleted_at"] is not None:
            return await self.message(chat_id, message_id, user_id)
        if int(current["version"]) != expected_version:
            raise ChatError(409, "Message changed on another device")
        if utc_now() - parse_datetime(current["created_at"]) > timedelta(minutes=15):
            raise ChatError(409, "Messages can only be unsent for 15 minutes")
        now = isoformat(utc_now())
        cutoff = isoformat(utc_now() - timedelta(minutes=15))
        retain = isoformat(utc_now() + ATTACHMENT_EVIDENCE_RETENTION)
        payload = json.dumps({"message_id": message_id}, separators=(",", ":"))
        results = await self.db.batch(
            [
                (
                    "INSERT INTO chat_message_audit(message_id,chat_id,message_version,author_user_id,body,"
                    "reply_snapshot_json,action,actor_user_id,captured_at,retain_until) "
                    "SELECT id,chat_id,version,author_user_id,body,reply_snapshot_json,'unsend',?,?,? "
                    "FROM chat_messages WHERE id=? AND chat_id=? AND version=? AND deleted_at IS NULL "
                    "AND created_at>=?",
                    (user_id, now, retain, message_id, chat_id, expected_version, cutoff),
                ),
                (
                    "UPDATE chats SET next_event_seq=next_event_seq+1,updated_at=? WHERE id=? AND EXISTS("
                    "SELECT 1 FROM chat_messages WHERE id=? AND chat_id=? AND author_user_id=? "
                    "AND version=? AND deleted_at IS NULL AND created_at>=?)",
                    (now, chat_id, message_id, chat_id, user_id, expected_version, cutoff),
                ),
                (
                    "UPDATE chat_messages SET body=NULL,attachment_count=0,deleted_at=?,deleted_by_user_id=?,"
                    "deletion_kind='unsent',version=version+1,updated_at=? "
                    "WHERE id=? AND chat_id=? AND author_user_id=? AND version=? AND deleted_at IS NULL "
                    "AND created_at>=?",
                    (now, user_id, now, message_id, chat_id, user_id, expected_version, cutoff),
                ),
                (
                    "UPDATE chat_attachments SET status='retained',position=NULL,retain_until=?,"
                    "updated_at=? WHERE message_id=? AND status='attached' AND EXISTS("
                    "SELECT 1 FROM chat_messages WHERE id=? AND chat_id=? AND version=? "
                    "AND deleted_at=? AND deletion_kind='unsent')",
                    (
                        retain,
                        now,
                        message_id,
                        message_id,
                        chat_id,
                        expected_version + 1,
                        now,
                    ),
                ),
                (
                    "DELETE FROM chat_message_reactions WHERE message_id=? AND EXISTS("
                    "SELECT 1 FROM chat_messages WHERE id=? AND deleted_at=? AND updated_at=?)",
                    (message_id, message_id, now, now),
                ),
                (
                    "UPDATE chat_messages SET reply_snapshot_json=json_set(reply_snapshot_json,"
                    "'$.body',NULL,'$.attachments',json('[]'),'$.unsent_at',?) "
                    "WHERE reply_to_message_id=? AND reply_snapshot_json IS NOT NULL AND EXISTS("
                    "SELECT 1 FROM chat_messages target WHERE target.id=? AND target.deleted_at=? AND target.updated_at=?)",
                    (now, message_id, message_id, now, now),
                ),
                (
                    "INSERT INTO chat_events(chat_id,event_seq,event_type,actor_user_id,entity_id,payload_json,created_at) "
                    "SELECT id,next_event_seq-1,'message.unsent',?,?,?,? FROM chats WHERE id=? AND EXISTS("
                    "SELECT 1 FROM chat_messages WHERE id=? AND chat_id=? AND author_user_id=? "
                    "AND version=? AND updated_at=? AND deleted_at=? AND deletion_kind='unsent')",
                    (
                        user_id,
                        message_id,
                        payload,
                        now,
                        chat_id,
                        message_id,
                        chat_id,
                        user_id,
                        expected_version + 1,
                        now,
                        now,
                    ),
                ),
            ]
        )
        if not results[2].rows_affected:
            raise ChatError(409, "Message changed on another device")
        return await self.message(chat_id, message_id, user_id)

    async def set_reaction(
        self, chat_id: str, message_id: str, user_id: str, reaction: str | None
    ) -> dict[str, Any]:
        access = await self.access(chat_id, user_id)
        await self._assert_direct_unblocked(access, user_id)
        message = await self.db.fetch_one(
            "SELECT deleted_at FROM chat_messages WHERE id=? AND chat_id=?", (message_id, chat_id)
        )
        if message is None:
            raise ChatError(404, "Message not found")
        if message["deleted_at"] is not None:
            raise ChatError(409, "An unsent message cannot be reacted to")
        current = await self.db.fetch_one(
            "SELECT reaction FROM chat_message_reactions WHERE message_id=? AND user_id=?",
            (message_id, user_id),
        )
        if (current or {}).get("reaction") == reaction or (current is None and reaction is None):
            return await self.message(chat_id, message_id, user_id)
        now = isoformat(utc_now())
        payload = json.dumps({"message_id": message_id}, separators=(",", ":"))
        reaction_statement = (
            (
                "INSERT INTO chat_message_reactions(message_id,user_id,reaction,created_at,updated_at) "
                "VALUES(?,?,?,?,?) ON CONFLICT(message_id,user_id) DO UPDATE SET reaction=excluded.reaction,"
                "updated_at=excluded.updated_at",
                (message_id, user_id, reaction, now, now),
            )
            if reaction is not None
            else (
                "DELETE FROM chat_message_reactions WHERE message_id=? AND user_id=?",
                (message_id, user_id),
            )
        )
        await self.db.batch(
            [
                ("UPDATE chats SET next_event_seq=next_event_seq+1 WHERE id=?", (chat_id,)),
                reaction_statement,
                (
                    "INSERT INTO chat_events(chat_id,event_seq,event_type,actor_user_id,entity_id,payload_json,created_at) "
                    "SELECT id,next_event_seq-1,'message.reaction.updated',?,?,?,? FROM chats WHERE id=?",
                    (user_id, message_id, payload, now, chat_id),
                ),
            ]
        )
        return await self.message(chat_id, message_id, user_id)

    async def mark_read(self, chat_id: str, user_id: str, sequence: int) -> None:
        access = await self.access(chat_id, user_id)
        latest = max(0, int(access["next_message_seq"]) - 1)
        sequence = min(sequence, latest)
        previous = int(access["last_read_message_seq"] or 0)
        if sequence <= previous:
            return
        now = isoformat(utc_now())
        payload = json.dumps(
            {"user_id": user_id, "last_read_message_sequence": sequence}, separators=(",", ":")
        )
        statements: list[tuple[str, tuple[Any, ...]]] = [
            (
                "INSERT INTO chat_user_state(chat_id,user_id,last_read_message_seq,notifications_enabled,updated_at) "
                "VALUES(?,?,?,CASE WHEN ?='community' THEN 0 ELSE 1 END,?) "
                "ON CONFLICT(chat_id,user_id) DO UPDATE SET last_read_message_seq="
                "MAX(chat_user_state.last_read_message_seq,excluded.last_read_message_seq),updated_at=excluded.updated_at",
                (chat_id, user_id, sequence, access["kind"], now),
            )
        ]
        if access["kind"] != "community":
            statements.extend(
                [
                    ("UPDATE chats SET next_event_seq=next_event_seq+1 WHERE id=?", (chat_id,)),
                    (
                        "INSERT INTO chat_events(chat_id,event_seq,event_type,actor_user_id,entity_id,payload_json,created_at) "
                        "SELECT id,next_event_seq-1,'chat.read.updated',?,?,?,? FROM chats WHERE id=?",
                        (user_id, user_id, payload, now, chat_id),
                    ),
                ]
            )
        await self.db.batch(statements)

    async def set_muted(self, chat_id: str, user_id: str, muted: bool) -> dict[str, Any]:
        access = await self.access(chat_id, user_id)
        now = isoformat(utc_now())
        muted_until = "9999-12-31T23:59:59.999Z" if muted else None
        notifications_enabled = 0 if muted and access["kind"] == "community" else 1
        await self.db.execute(
            """
            INSERT INTO chat_user_state(chat_id,user_id,muted_until,notifications_enabled,updated_at) VALUES(?,?,?,?,?)
            ON CONFLICT(chat_id,user_id) DO UPDATE SET muted_until=excluded.muted_until,
                notifications_enabled=excluded.notifications_enabled,updated_at=excluded.updated_at
            """,
            (chat_id, user_id, muted_until, notifications_enabled, now),
        )
        return await self.get_chat(chat_id, user_id)

    async def _group_admin(self, chat_id: str, user_id: str) -> dict[str, Any]:
        access = await self.access(chat_id, user_id)
        if access["kind"] != "group":
            raise ChatError(409, "Membership can only be changed for group chats")
        if access["viewer_role"] not in ("owner", "admin"):
            raise ChatError(403, "A group administrator is required")
        return access

    async def add_members(
        self, chat_id: str, user_id: str, member_ids: list[str]
    ) -> dict[str, Any]:
        await self._group_admin(chat_id, user_id)
        unique = [item for item in dict.fromkeys(member_ids) if item != user_id]
        if not unique:
            return await self.get_chat(chat_id, user_id)
        placeholders = ",".join("?" for _ in unique)
        active = await self.db.fetch_all(
            f"SELECT id FROM users WHERE id IN ({placeholders}) AND status='active'", tuple(unique)
        )
        if {row["id"] for row in active} != set(unique):
            raise ChatError(404, "One or more members were not found")
        count = await self.db.fetch_one(
            "SELECT COUNT(*) AS count FROM chat_members WHERE chat_id=? AND left_at IS NULL",
            (chat_id,),
        )
        existing_rows = await self.db.fetch_all(
            f"SELECT user_id FROM chat_members WHERE chat_id=? AND user_id IN ({placeholders}) AND left_at IS NULL",
            (chat_id, *unique),
        )
        additions = [
            item for item in unique if item not in {row["user_id"] for row in existing_rows}
        ]
        if int(count["count"]) + len(additions) > MAX_GROUP_MEMBERS:
            raise ChatError(409, f"A group can contain at most {MAX_GROUP_MEMBERS} members")
        now = isoformat(utc_now())
        statements: list[tuple[str, tuple[Any, ...]]] = []
        for offset in range(0, len(additions), D1_MAX_BOUND_PARAMETERS // 3):
            chunk = additions[offset : offset + D1_MAX_BOUND_PARAMETERS // 3]
            values = ",".join("(?,?,'member',?,NULL)" for _ in chunk)
            params = tuple(value for member_id in chunk for value in (chat_id, member_id, now))
            statements.append(
                (
                    "INSERT INTO chat_members(chat_id,user_id,role,joined_at,left_at) VALUES "
                    + values
                    + " "
                    "ON CONFLICT(chat_id,user_id) DO UPDATE SET role='member',joined_at=excluded.joined_at,left_at=NULL",
                    params,
                )
            )
        if additions:
            statements.extend(self._membership_event(chat_id, user_id, now))
            await self.db.batch(statements)
        return await self.get_chat(chat_id, user_id)

    def _membership_event(
        self, chat_id: str, actor_id: str, now: str
    ) -> list[tuple[str, tuple[Any, ...]]]:
        return [
            (
                "UPDATE chats SET next_event_seq=next_event_seq+1,updated_at=? WHERE id=?",
                (now, chat_id),
            ),
            (
                "INSERT INTO chat_events(chat_id,event_seq,event_type,actor_user_id,entity_id,payload_json,created_at) "
                "SELECT id,next_event_seq-1,'chat.members.updated',?,id,'{}',? FROM chats WHERE id=?",
                (actor_id, now, chat_id),
            ),
        ]

    async def remove_member(self, chat_id: str, actor_id: str, member_id: str) -> dict[str, Any]:
        actor = await self._group_admin(chat_id, actor_id)
        target = await self.db.fetch_one(
            "SELECT role FROM chat_members WHERE chat_id=? AND user_id=? AND left_at IS NULL",
            (chat_id, member_id),
        )
        if target is None:
            raise ChatError(404, "Member is not in this chat")
        if target["role"] == "owner" or (
            actor["viewer_role"] == "admin" and target["role"] == "admin"
        ):
            raise ChatError(403, "Only the owner can manage this member")
        now = isoformat(utc_now())
        await self.db.batch(
            [
                (
                    "UPDATE chat_members SET left_at=?,role='member' WHERE chat_id=? AND user_id=? AND left_at IS NULL",
                    (now, chat_id, member_id),
                ),
                *self._membership_event(chat_id, actor_id, now),
            ]
        )
        return await self.get_chat(chat_id, actor_id)

    async def set_member_role(
        self, chat_id: str, actor_id: str, member_id: str, role: str
    ) -> dict[str, Any]:
        actor = await self._group_admin(chat_id, actor_id)
        if actor["viewer_role"] != "owner":
            raise ChatError(403, "Only the group owner can change administrator roles")
        target = await self.db.fetch_one(
            "SELECT role FROM chat_members WHERE chat_id=? AND user_id=? AND left_at IS NULL",
            (chat_id, member_id),
        )
        if target is None:
            raise ChatError(404, "Member is not in this chat")
        if target["role"] == "owner":
            raise ChatError(409, "The owner role cannot be changed")
        if target["role"] == role:
            return await self.get_chat(chat_id, actor_id)
        now = isoformat(utc_now())
        await self.db.batch(
            [
                (
                    "UPDATE chat_members SET role=? WHERE chat_id=? AND user_id=?",
                    (role, chat_id, member_id),
                ),
                *self._membership_event(chat_id, actor_id, now),
            ]
        )
        return await self.get_chat(chat_id, actor_id)

    async def leave(self, chat_id: str, user_id: str) -> None:
        access = await self.access(chat_id, user_id)
        if access["kind"] != "group":
            raise ChatError(409, "Only group chats can be left")
        if access["viewer_role"] == "owner":
            raise ChatError(409, "Transfer ownership before leaving the group")
        now = isoformat(utc_now())
        await self.db.batch(
            [
                (
                    "UPDATE chat_members SET left_at=?,role='member' WHERE chat_id=? AND user_id=? AND left_at IS NULL",
                    (now, chat_id, user_id),
                ),
                *self._membership_event(chat_id, user_id, now),
            ]
        )

    async def set_block(self, blocker_id: str, blocked_id: str, blocked: bool) -> None:
        if blocker_id == blocked_id:
            raise ChatError(409, "A member cannot block themselves")
        target = await self.db.fetch_one("SELECT id FROM users WHERE id=?", (blocked_id,))
        if target is None:
            raise ChatError(404, "Member not found")
        if blocked:
            await self.db.execute(
                "INSERT OR IGNORE INTO chat_blocks(blocker_user_id,blocked_user_id,created_at) VALUES(?,?,?)",
                (blocker_id, blocked_id, isoformat(utc_now())),
            )
        else:
            await self.db.execute(
                "DELETE FROM chat_blocks WHERE blocker_user_id=? AND blocked_user_id=?",
                (blocker_id, blocked_id),
            )

    async def events(
        self, chat_id: str, user_id: str, after: int, limit: int = MAX_EVENT_PAGE
    ) -> dict[str, Any]:
        access = await self.access(chat_id, user_id)
        latest = max(0, int(access["next_event_seq"]) - 1)
        minimum = await self.db.fetch_one(
            "SELECT MIN(event_seq) AS minimum FROM chat_events WHERE chat_id=?", (chat_id,)
        )
        min_seq = int(minimum["minimum"] or (latest + 1))
        resync = after > latest or (after > 0 and after < min_seq - 1)
        if resync:
            return {
                "items": [],
                "latest_event_sequence": latest,
                "next_after": None,
                "resync_required": True,
            }
        rows = await self.db.fetch_all(
            "SELECT * FROM chat_events WHERE chat_id=? AND event_seq>? ORDER BY event_seq LIMIT ?",
            (chat_id, after, limit + 1),
        )
        selected = rows[:limit]
        message_ids = list(
            dict.fromkeys(
                row["entity_id"]
                for row in selected
                if row["event_type"].startswith("message.") and row["entity_id"]
            )
        )
        message_by_id: dict[str, dict[str, Any]] = {}
        if message_ids:
            placeholders = ",".join("?" for _ in message_ids)
            message_rows = await self.db.fetch_all(
                f"""
                SELECT m.*,u.id AS author_id,u.name AS author_name,u.status AS author_status,
                       u.avatar_media_id AS author_avatar_media_id,
                       u.avatar_updated_at AS author_avatar_updated_at
                FROM chat_messages m JOIN users u ON u.id=m.author_user_id
                WHERE m.id IN ({placeholders})
                """,
                tuple(message_ids),
            )
            message_by_id = {
                message["id"]: message
                for message in await self._hydrate_messages(message_rows, user_id)
            }
        needs_chat = any(not row["event_type"].startswith("message.") for row in selected)
        details = await self.get_chat(chat_id, user_id) if needs_chat else None
        items = [
            {
                "event_sequence": int(row["event_seq"]),
                "type": row["event_type"],
                "message": message_by_id.get(row["entity_id"]),
                "chat": details if not row["event_type"].startswith("message.") else None,
                "occurred_at": row["created_at"],
            }
            for row in selected
        ]
        return {
            "items": items,
            "latest_event_sequence": latest,
            "next_after": int(selected[-1]["event_seq"])
            if len(rows) > limit and selected
            else None,
            "resync_required": False,
        }

    async def create_report(
        self, chat_id: str, message_id: str, reporter_id: str, category: str, details: str | None
    ) -> str:
        access = await self.access(chat_id, reporter_id)
        reporter = await self.db.fetch_one("SELECT id,name FROM users WHERE id=?", (reporter_id,))
        message = await self.db.fetch_one(
            """
            SELECT m.*,u.id AS author_id,u.name AS author_name
            FROM chat_messages m JOIN users u ON u.id=m.author_user_id
            WHERE m.id=? AND m.chat_id=?
            """,
            (message_id, chat_id),
        )
        if message is None:
            raise ChatError(404, "Message not found")
        context_rows = await self.db.fetch_all(
            """
            SELECT m.id AS message_id,m.body AS content,m.created_at,m.message_seq,
                   u.id AS author_id,u.name AS author_name
            FROM chat_messages m JOIN users u ON u.id=m.author_user_id
            WHERE m.chat_id=? AND m.id<>? AND m.message_seq BETWEEN ? AND ?
            ORDER BY m.message_seq LIMIT 8
            """,
            (
                chat_id,
                message_id,
                max(1, int(message["message_seq"]) - 4),
                int(message["message_seq"]) + 4,
            ),
        )
        evidence_attachments = await self._attachments_for_messages(
            [message_id, *[row["message_id"] for row in context_rows]],
            include_retained=True,
        )
        now = isoformat(utc_now())
        evidence_body = message["body"]
        evidence_edited_at = message["updated_at"] if int(message["version"]) > 1 else None
        if evidence_body is None:
            audit = await self.db.fetch_one(
                """
                SELECT body,captured_at FROM chat_message_audit
                WHERE message_id=? AND retain_until>? AND body IS NOT NULL
                ORDER BY captured_at DESC,id DESC LIMIT 1
                """,
                (message_id, now),
            )
            if audit:
                evidence_body = audit["body"]
                evidence_edited_at = audit["captured_at"]
        evidence = {
            "reporter": {"id": reporter["id"], "name": reporter["name"]},
            "chat": {
                "id": chat_id,
                "kind": access["kind"],
                "name": access["title"],
            },
            "reported_message": {
                "message_id": message_id,
                "author": {"id": message["author_id"], "name": message["author_name"]},
                "content": evidence_body,
                "created_at": message["created_at"],
                "edited_at": evidence_edited_at,
                "captured_at": now,
                "attachments": evidence_attachments[message_id],
            },
            "surrounding_context": [
                {
                    "message_id": row["message_id"],
                    "author": {"id": row["author_id"], "name": row["author_name"]},
                    "content": row["content"],
                    "created_at": row["created_at"],
                    "attachments": evidence_attachments[row["message_id"]],
                    "relation": "before"
                    if int(row["message_seq"]) < int(message["message_seq"])
                    else "after",
                }
                for row in context_rows
            ],
        }
        report_id = str(uuid4())
        inserted = await self.db.execute(
            """
            INSERT OR IGNORE INTO chat_reports(id,reporter_user_id,chat_id,message_id,reported_author_user_id,
                category,details,evidence_json,created_at,updated_at)
            VALUES(?,?,?,?,?,?,?,?,?,?)
            """,
            (
                report_id,
                reporter_id,
                chat_id,
                message_id,
                message["author_id"],
                category,
                details or None,
                json.dumps(evidence, separators=(",", ":")),
                now,
                now,
            ),
        )
        if not inserted.rows_affected:
            existing = await self.db.fetch_one(
                "SELECT id,category,details FROM chat_reports "
                "WHERE reporter_user_id=? AND message_id=?",
                (reporter_id, message_id),
            )
            if (
                existing
                and existing["category"] == category
                and existing["details"] == (details or None)
            ):
                return existing["id"]
            raise ChatError(409, "This message was already reported with different details")
        return report_id

    async def assert_realtime_access(self, chat_id: str, user_id: str) -> None:
        access = await self.access(chat_id, user_id)
        await self._assert_direct_unblocked(access, user_id)

    async def socket_ticket(self, chat_id: str, user_id: str, socket_url: str) -> dict[str, Any]:
        await self.assert_realtime_access(chat_id, user_id)
        ticket = secrets.token_urlsafe(32)
        now = utc_now()
        expires = now + timedelta(seconds=SOCKET_TICKET_SECONDS)
        await self.db.execute(
            "INSERT INTO chat_socket_tickets(token_hash,chat_id,user_id,expires_at,created_at) VALUES(?,?,?,?,?)",
            (
                hashlib.sha256(ticket.encode()).hexdigest(),
                chat_id,
                user_id,
                isoformat(expires),
                isoformat(now),
            ),
        )
        return {"socket_url": socket_url, "ticket": ticket, "expires_at": isoformat(expires)}

    async def register_device(
        self, user_id: str, device_id: str, platform: str, provider_token: str
    ) -> dict[str, Any]:
        now = isoformat(utc_now())
        await self.db.batch(
            [
                (
                    "DELETE FROM chat_push_devices WHERE (device_id=? OR provider_token=?) "
                    "AND NOT (user_id=? AND device_id=?)",
                    (device_id, provider_token, user_id, device_id),
                ),
                (
                    """
            INSERT INTO chat_push_devices(user_id,device_id,platform,provider_token,enabled,created_at,updated_at)
            VALUES(?,?,?,?,1,?,?) ON CONFLICT(user_id,device_id) DO UPDATE SET
              platform=excluded.platform,provider_token=excluded.provider_token,enabled=1,updated_at=excluded.updated_at
            """,
                    (user_id, device_id, platform, provider_token, now, now),
                ),
            ]
        )
        return {"device_id": device_id, "platform": platform, "enabled": True, "updated_at": now}

    async def delete_device(self, user_id: str, device_id: str) -> None:
        await self.db.execute(
            "DELETE FROM chat_push_devices WHERE user_id=? AND device_id=?", (user_id, device_id)
        )

    async def disable_devices(self, user_id: str) -> None:
        await self.db.execute(
            "UPDATE chat_push_devices SET enabled=0,updated_at=? WHERE user_id=? AND enabled=1",
            (isoformat(utc_now()), user_id),
        )

    async def admin_reports(
        self,
        *,
        status: str | None,
        category: str | None,
        limit: int,
        cursor: tuple[str, str] | None,
    ) -> tuple[list[dict[str, Any]], str | None]:
        clauses = []
        params: list[Any] = []
        if status:
            clauses.append("r.status=?")
            params.append(status)
        if category:
            clauses.append("r.category=?")
            params.append(category)
        if cursor:
            clauses.append("(r.created_at<? OR (r.created_at=? AND r.id<?))")
            params.extend((cursor[0], cursor[0], cursor[1]))
        where = "WHERE " + " AND ".join(clauses) if clauses else ""
        rows = await self.db.fetch_all(
            f"""
            SELECT r.*,reporter.name AS reporter_name,reported.name AS reported_name,
                   reviewer.name AS reviewer_name,c.kind,c.title
            FROM chat_reports r
            LEFT JOIN users reporter ON reporter.id=r.reporter_user_id
            LEFT JOIN users reported ON reported.id=r.reported_author_user_id
            LEFT JOIN users reviewer ON reviewer.id=r.reviewed_by_user_id
            LEFT JOIN chats c ON c.id=r.chat_id
            {where} ORDER BY r.created_at DESC,r.id DESC LIMIT ?
            """,
            (*params, limit + 1),
        )
        selected = rows[:limit]
        items = [self._admin_report_summary(row) for row in selected]
        next_cursor = (
            encode_cursor(selected[-1]["created_at"], selected[-1]["id"])
            if len(rows) > limit and selected
            else None
        )
        return items, next_cursor

    def _admin_report_summary(self, row: dict[str, Any]) -> dict[str, Any]:
        try:
            evidence = json.loads(row["evidence_json"])
        except (TypeError, json.JSONDecodeError):
            evidence = {}
        evidence_message = evidence.get("reported_message") or {}
        reporter_snapshot = evidence.get("reporter") or {}
        reported_snapshot = evidence_message.get("author") or {}
        chat_snapshot = evidence.get("chat") or {}
        resolution = None
        if row["action"]:
            resolution = {
                "action": row["action"],
                "resolved_at": row["reviewed_at"],
                "moderator": (
                    {"id": row["reviewed_by_user_id"], "name": row["reviewer_name"]}
                    if row["reviewed_by_user_id"]
                    else None
                ),
            }
        return {
            "id": row["id"],
            "status": row["status"],
            "category": row["category"],
            "details": row["details"],
            "reporter": {
                "id": row["reporter_user_id"] or reporter_snapshot.get("id"),
                "name": row["reporter_name"] or reporter_snapshot.get("name") or "Deleted member",
            },
            "reported_member": {
                "id": row["reported_author_user_id"] or reported_snapshot.get("id"),
                "name": row["reported_name"] or reported_snapshot.get("name") or "Deleted member",
            },
            "chat": {
                "id": row["chat_id"] or chat_snapshot.get("id"),
                "kind": row["kind"] or chat_snapshot.get("kind"),
                "name": row["title"] if row["chat_id"] else chat_snapshot.get("name"),
            },
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
            "resolution": resolution,
        }

    async def admin_report(self, report_id: str) -> dict[str, Any]:
        row = await self.db.fetch_one(
            """
            SELECT r.*,reporter.name AS reporter_name,reported.name AS reported_name,
                   reviewer.name AS reviewer_name,c.kind,c.title
            FROM chat_reports r
            LEFT JOIN users reporter ON reporter.id=r.reporter_user_id
            LEFT JOIN users reported ON reported.id=r.reported_author_user_id
            LEFT JOIN users reviewer ON reviewer.id=r.reviewed_by_user_id
            LEFT JOIN chats c ON c.id=r.chat_id WHERE r.id=?
            """,
            (report_id,),
        )
        if row is None:
            raise ChatError(404, "Chat report not found")
        try:
            evidence = json.loads(row["evidence_json"])
        except (TypeError, json.JSONDecodeError):
            evidence = {"reported_message": {}, "surrounding_context": []}
        return {
            **self._admin_report_summary(row),
            "reported_message": evidence.get("reported_message") or {},
            "surrounding_context": (evidence.get("surrounding_context") or [])[:8],
        }

    async def resolve_report(self, report_id: str, admin_id: str, action: str) -> dict[str, Any]:
        report = await self.db.fetch_one("SELECT * FROM chat_reports WHERE id=?", (report_id,))
        if report is None:
            raise ChatError(404, "Chat report not found")
        if report["status"] != "pending":
            return await self.admin_report(report_id)
        now = isoformat(utc_now())
        new_status = {"dismiss": "dismissed", "redact": "redacted", "suspend": "suspended"}[action]
        statements: list[tuple[str, tuple[Any, ...]]] = []
        redaction_guard: tuple[str, str, int] | None = None
        suspension_target_id: str | None = None
        if action == "redact" and report["message_id"] and report["chat_id"]:
            message = await self.db.fetch_one(
                "SELECT * FROM chat_messages WHERE id=? AND chat_id=?",
                (report["message_id"], report["chat_id"]),
            )
            if message and message["deleted_at"] is None:
                expected_version = int(message["version"])
                redaction_guard = (report["message_id"], report["chat_id"], expected_version)
                statements.extend(
                    [
                        (
                            "INSERT INTO chat_message_audit(message_id,chat_id,message_version,author_user_id,body,"
                            "reply_snapshot_json,action,actor_user_id,captured_at,retain_until) "
                            "SELECT id,chat_id,version,author_user_id,body,reply_snapshot_json,'moderate',?,?,? "
                            "FROM chat_messages WHERE id=? AND chat_id=? AND version=? "
                            "AND deleted_at IS NULL",
                            (
                                admin_id,
                                now,
                                isoformat(utc_now() + timedelta(days=30)),
                                report["message_id"],
                                report["chat_id"],
                                expected_version,
                            ),
                        ),
                        (
                            "UPDATE chats SET next_event_seq=next_event_seq+1,updated_at=? WHERE id=? "
                            "AND EXISTS(SELECT 1 FROM chat_messages WHERE id=? AND chat_id=? "
                            "AND version=? AND deleted_at IS NULL)",
                            (
                                now,
                                report["chat_id"],
                                report["message_id"],
                                report["chat_id"],
                                expected_version,
                            ),
                        ),
                        (
                            "UPDATE chat_messages SET body=NULL,attachment_count=0,deleted_at=?,"
                            "deleted_by_user_id=?,"
                            "deletion_kind='moderated',version=version+1,updated_at=? WHERE id=? "
                            "AND chat_id=? AND version=? AND deleted_at IS NULL",
                            (
                                now,
                                admin_id,
                                now,
                                report["message_id"],
                                report["chat_id"],
                                expected_version,
                            ),
                        ),
                        (
                            "UPDATE chat_attachments SET status='retained',position=NULL,"
                            "retain_until=?,updated_at=? WHERE message_id=? AND status='attached' "
                            "AND EXISTS(SELECT 1 FROM chat_messages WHERE id=? AND chat_id=? "
                            "AND version=? AND deleted_at=? AND deletion_kind='moderated' "
                            "AND deleted_by_user_id=?)",
                            (
                                isoformat(utc_now() + ATTACHMENT_EVIDENCE_RETENTION),
                                now,
                                report["message_id"],
                                report["message_id"],
                                report["chat_id"],
                                expected_version + 1,
                                now,
                                admin_id,
                            ),
                        ),
                        (
                            "DELETE FROM chat_message_reactions WHERE message_id=? AND EXISTS("
                            "SELECT 1 FROM chat_messages WHERE id=? AND version=? AND deleted_at=? "
                            "AND deletion_kind='moderated' AND deleted_by_user_id=?)",
                            (
                                report["message_id"],
                                report["message_id"],
                                expected_version + 1,
                                now,
                                admin_id,
                            ),
                        ),
                        (
                            "UPDATE chat_messages SET reply_snapshot_json=json_set(reply_snapshot_json,"
                            "'$.body',NULL,'$.attachments',json('[]'),'$.unsent_at',?) "
                            "WHERE reply_to_message_id=? AND reply_snapshot_json IS NOT NULL "
                            "AND EXISTS(SELECT 1 FROM chat_messages target WHERE target.id=? "
                            "AND target.version=? AND target.deleted_at=? "
                            "AND target.deletion_kind='moderated' AND target.deleted_by_user_id=?)",
                            (
                                now,
                                report["message_id"],
                                report["message_id"],
                                expected_version + 1,
                                now,
                                admin_id,
                            ),
                        ),
                        (
                            "INSERT INTO chat_events(chat_id,event_seq,event_type,actor_user_id,entity_id,payload_json,created_at) "
                            "SELECT id,next_event_seq-1,'message.unsent',?,?,?,? FROM chats WHERE id=? "
                            "AND EXISTS(SELECT 1 FROM chat_messages WHERE id=? AND chat_id=? "
                            "AND version=? AND deleted_at=? AND deletion_kind='moderated' "
                            "AND deleted_by_user_id=?)",
                            (
                                admin_id,
                                report["message_id"],
                                json.dumps({"message_id": report["message_id"]}),
                                now,
                                report["chat_id"],
                                report["message_id"],
                                report["chat_id"],
                                expected_version + 1,
                                now,
                                admin_id,
                            ),
                        ),
                    ]
                )
        if action == "suspend":
            if not report["reported_author_user_id"]:
                raise ChatError(409, "The reported account is no longer available")
            suspension_target_id = report["reported_author_user_id"]
            target = await self.db.fetch_one(
                "SELECT role FROM users WHERE id=?", (suspension_target_id,)
            )
            if target is None:
                raise ChatError(409, "The reported account is no longer available")
            if target and target["role"] == "admin":
                raise ChatError(409, "Administrator accounts cannot be suspended from chat reports")
            statements.extend(
                [
                    (
                        "UPDATE users SET status='suspended',updated_at=? WHERE id=? AND role<>'admin' "
                        "AND EXISTS(SELECT 1 FROM chat_reports WHERE id=? AND status='pending')",
                        (now, suspension_target_id, report_id),
                    ),
                    (
                        "UPDATE refresh_tokens SET revoked_at=COALESCE(revoked_at,?) WHERE user_id=? "
                        "AND EXISTS(SELECT 1 FROM users WHERE id=? AND role<>'admin') "
                        "AND EXISTS(SELECT 1 FROM chat_reports WHERE id=? AND status='pending')",
                        (now, suspension_target_id, suspension_target_id, report_id),
                    ),
                ]
            )
        resolution_guard = ""
        resolution_params: tuple[Any, ...] = ()
        if redaction_guard is not None:
            message_id, chat_id, expected_version = redaction_guard
            resolution_guard = (
                " AND EXISTS(SELECT 1 FROM chat_messages WHERE id=? AND chat_id=? AND version=? "
                "AND deleted_at=? AND deletion_kind='moderated' AND deleted_by_user_id=?)"
            )
            resolution_params = (
                message_id,
                chat_id,
                expected_version + 1,
                now,
                admin_id,
            )
        elif suspension_target_id is not None:
            resolution_guard = (
                " AND EXISTS(SELECT 1 FROM users WHERE id=? AND status='suspended' "
                "AND role<>'admin')"
            )
            resolution_params = (suspension_target_id,)
        statements.append(
            (
                "UPDATE chat_reports SET status=?,reviewed_by_user_id=?,reviewed_at=?,action=?,updated_at=? "
                f"WHERE id=? AND status='pending'{resolution_guard}",
                (new_status, admin_id, now, action, now, report_id, *resolution_params),
            )
        )
        results = await self.db.batch(statements)
        if not results[-1].rows_affected:
            latest = await self.db.fetch_one(
                "SELECT status FROM chat_reports WHERE id=?", (report_id,)
            )
            if latest and latest["status"] != "pending":
                return await self.admin_report(report_id)
            raise ChatError(409, "The report or message changed while it was being reviewed")
        return await self.admin_report(report_id)

    async def purge_retention(self, now: str, limit: int) -> dict[str, int]:
        audit = await self.db.execute(
            "DELETE FROM chat_message_audit WHERE id IN ("
            "SELECT id FROM chat_message_audit WHERE retain_until<=? ORDER BY id LIMIT ?)",
            (now, limit),
        )
        tickets = await self.db.execute(
            "DELETE FROM chat_socket_tickets WHERE token_hash IN ("
            "SELECT token_hash FROM chat_socket_tickets WHERE expires_at<=? OR used_at IS NOT NULL "
            "ORDER BY expires_at LIMIT ?)",
            (now, limit),
        )
        push_cutoff = isoformat(parse_datetime(now) - PUSH_HISTORY_RETENTION)
        push = await self.db.execute(
            "DELETE FROM chat_push_outbox WHERE id IN ("
            "SELECT id FROM chat_push_outbox WHERE "
            "(delivered_at IS NOT NULL AND delivered_at<=?) OR "
            "(delivered_at IS NULL AND attempts>=5 AND available_at<=?) "
            "ORDER BY id LIMIT ?)",
            (push_cutoff, push_cutoff, limit),
        )
        return {
            "chat_audit": audit.rows_affected,
            "chat_socket_tickets": tickets.rows_affected,
            "chat_push_outbox": push.rows_affected,
        }
