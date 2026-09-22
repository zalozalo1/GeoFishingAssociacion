import json
import math
from typing import Any, NamedTuple
from uuid import UUID, uuid5

from geofishing_api.db.base import Database
from geofishing_api.enums import UserStatus
from geofishing_api.schemas.journal import TripCreateRequest, TripUpdateRequest
from geofishing_api.time import isoformat, utc_now

MAX_PHOTOS_PER_TRIP = 8
MAX_MEMBER_PAGE = 25
# The map draws what is under the viewport, so this cap bounds one screenful rather than
# the club's whole archive. A response that reaches it reports itself truncated, which is
# what lets the client ask for a closer look instead of silently drawing a partial map.
MAX_TRIP_POINTS = 200
MAX_SPOT_POINTS = 200
SPOT_UPDATE_NAMESPACE = UUID("791f8d4f-d607-4a1c-9813-f25a4f862f49")
# The two profile-image slots. Each names a fixed group of `users` columns, so the writers
# below build column names from this value: it must never come from request data unchecked.
PROFILE_MEDIA_KINDS = ("avatar", "cover")


class MapBounds(NamedTuple):
    """One map viewport, as the four edges the client is actually showing.

    Longitude is stored exactly as the map reported it, wrap included: a box dragged over
    the antimeridian has its west edge numerically east of its east edge, and normalizing
    that away here would turn a real window into an empty one.
    """

    south: float
    west: float
    north: float
    east: float

    @property
    def crosses_antimeridian(self) -> bool:
        return self.west > self.east


def _profile_media_kind(kind: str) -> str:
    if kind not in PROFILE_MEDIA_KINDS:
        raise ValueError(f"Unknown profile media kind: {kind!r}")
    return kind


def _escape_like(value: str) -> str:
    """Neutralize LIKE wildcards so a typed `%` searches for that character."""
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


# A member's public identity travels with every piece of shared content: the display name
# and the pointer to their profile picture. `avatar_updated_at` rides along as the version
# a client caches under, so replacing a picture invalidates it without changing its id.
# Every statement that already joins `users` for the name projects these three columns
# under fixed aliases, and `author_of` is the single place that shapes them for the API.
AUTHOR_COLUMNS = (
    "u.name AS author_name,"
    "u.avatar_media_id AS author_avatar_id,"
    "u.avatar_updated_at AS author_avatar_version"
)


def author_of(row: dict, user_id: str) -> dict:
    return {
        "id": user_id,
        "name": row["author_name"],
        "avatar_media_id": row["author_avatar_id"],
        "avatar_version": row["author_avatar_version"],
    }


def member_author(row: dict) -> dict:
    """Shape a directly selected `users` row as a public author."""
    return {
        "id": row["id"],
        "name": row["name"],
        "avatar_media_id": row["avatar_media_id"],
        "avatar_version": row["avatar_updated_at"],
    }


# The journal is readable by every active member, so a trip is visible on its own merits
# rather than on who is asking. Authorship still gates writes; suspending an account also
# retracts its trips from the shared feed, which is the only moderation lever the schema has.
VISIBLE_TRIP = "t.deleted_at IS NULL AND u.status='active'"

# Every statement built on this prefix takes the *viewer* id as its first bound parameter,
# before any predicate parameters. `viewer_reaction` is the only viewer-dependent column and
# is kept last in the select list so that ordering cannot drift as columns are added.
#
# `CROSS JOIN` is a join-order directive, not a different join: SQLite reads it as "do not
# reorder these two tables". Left to choose, the planner drives the shared feed from `users`
# -- `status='active'` looks like the selective term -- and then has to sort every visible
# trip in a temp B-tree, because rows no longer arrive in `started_at` order. `LIMIT` then
# bounds what is returned but not what is read, so the cost of one feed page grows with the
# whole archive. Pinning `trips` first is what lets `idx_trips_started_live` supply the
# ordering directly, turning each page into a bounded walk plus a primary-key seek per row.
# Every predicate this prefix is used with is on `t`, so trips-first is also the right plan
# for the single-trip reads built on it.
TRIP_SELECT = (
    """
SELECT
    t.id,t.user_id,"""
    + AUTHOR_COLUMNS
    + """,t.spot_id,t.spot_name,t.fishing_mode,t.latitude,t.longitude,
    s.id AS canonical_spot_id,s.name AS canonical_spot_name,
    s.latitude AS canonical_spot_latitude,s.longitude AS canonical_spot_longitude,
    s.version AS canonical_spot_version,
    t.participants_json,t.participant_members_json,t.target_species_json,t.equipment,
    t.baits_json,t.initial_bait,
    t.water_temperature,t.air_temperature_c,t.wind_speed_kph,t.air_pressure_hpa,
    t.weather_summary,t.weather_description,t.weather_source,t.weather_observed_at,
    t.catch_rating,t.catch_review,t.notes,t.started_at,t.finished_at,t.version,t.updated_at,
    (SELECT COUNT(*) FROM photos p
        WHERE p.trip_id=t.id AND p.user_id=t.user_id AND p.deleted_at IS NULL
          AND p.storage_key IS NOT NULL AND p.content_type IS NOT NULL
          AND p.byte_size IS NOT NULL) AS photo_count,
    (SELECT COUNT(*) FROM photos p
        WHERE p.trip_id=t.id AND p.user_id=t.user_id AND p.purpose='gallery'
          AND p.deleted_at IS NULL AND p.storage_key IS NOT NULL
          AND p.content_type IS NOT NULL AND p.byte_size IS NOT NULL) AS gallery_media_count,
    -- A still frame is what a feed card can draw without starting a player, so a trip that
    -- holds both kinds covers itself with a photo. Video-only trips still return their clip,
    -- and the content type is what lets the card badge it instead of trying to decode video
    -- bytes as an image. Both facts come from the same row, so they are read together: as
    -- two subqueries this was one ordered seek of the partial index performed twice per
    -- trip, and the second one could only ever find what the first had just found.
    (SELECT json_object('id',p.id,'content_type',p.content_type) FROM photos p
        WHERE p.trip_id=t.id AND p.user_id=t.user_id AND p.deleted_at IS NULL
          AND p.purpose='gallery'
          AND p.storage_key IS NOT NULL AND p.content_type IS NOT NULL
          AND p.byte_size IS NOT NULL
        ORDER BY (substr(p.content_type,1,6)='video/') ASC,p.captured_at DESC,p.id DESC
        LIMIT 1) AS cover,
    -- The "still before clip" term is spelled with `substr` rather than LIKE so that
    -- `idx_photos_trip_cover` can supply this exact order. LIKE's behaviour depends on a
    -- connection pragma and therefore cannot appear in an index, which left this sorting
    -- every photo the author had ever uploaded -- across all of their trips -- to choose
    -- one row, once per trip, on every feed page. Uploads lowercase the content type, so
    -- the case-sensitive comparison agrees with LIKE on every row this API writes.
    (SELECT COUNT(*) FROM trip_reactions r JOIN users ru ON ru.id=r.user_id
        WHERE r.trip_id=t.id AND ru.status='active') AS reaction_count,
    (SELECT COUNT(*) FROM trip_comments cm JOIN users cu ON cu.id=cm.user_id
        WHERE cm.trip_id=t.id AND cu.status='active') AS comment_count,
    (SELECT r.reaction FROM trip_reactions r
        WHERE r.trip_id=t.id AND r.user_id=?) AS viewer_reaction
FROM trips t CROSS JOIN users u ON u.id=t.user_id
LEFT JOIN fishing_spots s ON s.id=t.spot_id
"""
)


def trip_baits(row: dict) -> list[str]:
    """Read a trip's bait list, falling back to the retired single-bait column.

    Migration 0011 backfills `baits_json`, so the fallback only covers a row written by an
    older deployment between the migration and this code reaching production.
    """
    stored = json.loads(row["baits_json"] or "[]")
    if stored:
        return stored
    legacy = (row["initial_bait"] or "").strip()
    return [legacy] if legacy else []


def trip_participant_members(row: dict) -> list[dict]:
    return json.loads(row["participant_members_json"] or "[]")


def trip_cover(row: dict) -> dict:
    """Split the cover row TRIP_SELECT reads as one value back into its two fields."""
    stored = row.get("cover")
    return json.loads(stored) if stored else {"id": None, "content_type": None}


def journal_trip(row: dict) -> dict:
    """Translate the canonical SQL representation into the public REST representation."""
    members = trip_participant_members(row)
    cover = trip_cover(row)
    canonical_spot = None
    if row.get("canonical_spot_id"):
        canonical_spot = {
            "id": row["canonical_spot_id"],
            "name": row["canonical_spot_name"],
            "latitude": row["canonical_spot_latitude"],
            "longitude": row["canonical_spot_longitude"],
            "version": int(row["canonical_spot_version"]),
        }
    return {
        "id": row["id"],
        "user_id": row["user_id"],
        "author": author_of(row, row["user_id"]),
        "spot_name": row["spot_name"],
        "spot_id": canonical_spot["id"] if canonical_spot else None,
        "spot_version": canonical_spot["version"] if canonical_spot else None,
        "spot": canonical_spot,
        "fishing_mode": row["fishing_mode"],
        "latitude": row["latitude"],
        "longitude": row["longitude"],
        "participants": json.loads(row["participants_json"]),
        "participant_ids": [member["id"] for member in members],
        "participant_members": members,
        "target_species": json.loads(row["target_species_json"]),
        "equipment": row["equipment"],
        "baits": trip_baits(row),
        "water_temperature": row["water_temperature"],
        "air_temperature_c": row["air_temperature_c"],
        "wind_speed_kph": row["wind_speed_kph"],
        "air_pressure_hpa": row["air_pressure_hpa"],
        "weather_summary": row["weather_summary"],
        "weather_description": row["weather_description"],
        "weather_source": row["weather_source"],
        "weather_observed_at": row["weather_observed_at"],
        "catch_rating": row["catch_rating"],
        "catch_review": row["catch_review"],
        "notes": row["notes"],
        "started_at": row["started_at"],
        "finished_at": row["finished_at"],
        "version": int(row["version"]),
        "updated_at": row["updated_at"],
        "photo_count": int(row.get("photo_count", 0) or 0),
        "gallery_media_count": int(row.get("gallery_media_count", 0) or 0),
        "cover_photo_id": cover["id"],
        "cover_content_type": cover["content_type"],
        "reaction_count": int(row.get("reaction_count", 0) or 0),
        "comment_count": int(row.get("comment_count", 0) or 0),
        "viewer_reaction": row.get("viewer_reaction"),
    }


def journal_photo(row: dict) -> dict:
    return {
        "id": row["id"],
        "trip_id": row["trip_id"],
        "content_type": row["content_type"],
        "byte_size": int(row["byte_size"]),
        "purpose": row.get("purpose", "gallery"),
        "captured_at": row["captured_at"],
        "version": int(row["version"]),
        "updated_at": row["updated_at"],
    }


def spot_summary(row: dict) -> dict:
    return {
        "id": row["id"],
        "name": row["name"],
        "latitude": row["latitude"],
        "longitude": row["longitude"],
        "version": int(row["version"]),
        "trip_count": int(row.get("trip_count", 0) or 0),
        "latest_trip_at": row.get("latest_trip_at"),
    }


def _haversine_metres(
    latitude: float, longitude: float, target_latitude: float, target_longitude: float
) -> float:
    """Great-circle distance with longitude wrap, used after the indexed box lookup."""
    radius = 6_371_008.8
    first_latitude = math.radians(latitude)
    second_latitude = math.radians(target_latitude)
    latitude_delta = second_latitude - first_latitude
    longitude_delta = math.radians(((target_longitude - longitude + 180) % 360) - 180)
    value = (
        math.sin(latitude_delta / 2) ** 2
        + math.cos(first_latitude) * math.cos(second_latitude) * math.sin(longitude_delta / 2) ** 2
    )
    return radius * 2 * math.atan2(math.sqrt(value), math.sqrt(max(0.0, 1 - value)))


class UserRepository:
    def __init__(self, db: Database) -> None:
        self.db = db

    async def create(self, values: dict[str, Any]) -> dict:
        # `email_verified_at` stays NULL for ordinary registrations; only a seeded or
        # pre-verified account (tests, admin bootstrap) passes it explicitly.
        await self.db.execute(
            "INSERT INTO users(id,name,email,password_hash,status,role,email_verified_at,"
            "terms_accepted_at,terms_version,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
            (
                values["id"],
                values["name"],
                values["email"],
                values["password_hash"],
                values["status"],
                values["role"],
                values.get("email_verified_at"),
                values.get("terms_accepted_at"),
                values.get("terms_version"),
                values["created_at"],
                values["updated_at"],
            ),
        )
        return await self.get(values["id"])

    async def get(self, user_id: str) -> dict | None:
        return await self.db.fetch_one("SELECT * FROM users WHERE id = ?", (user_id,))

    async def public_profile(self, user_id: str) -> dict | None:
        """Return a profile only while its owner remains an active member."""
        return await self.db.fetch_one(
            "SELECT id,name,bio,avatar_media_id,avatar_updated_at,cover_media_id,cover_updated_at "
            "FROM users WHERE id=? AND status='active'",
            (user_id,),
        )

    async def by_email(self, email: str) -> dict | None:
        return await self.db.fetch_one("SELECT * FROM users WHERE email = ?", (email.lower(),))

    async def active_admin_emails(self) -> list[str]:
        rows = await self.db.fetch_all(
            "SELECT email FROM users WHERE role='admin' AND status='active' "
            "AND email_verified_at IS NOT NULL ORDER BY email"
        )
        return [str(row["email"]) for row in rows]

    async def update_profile(
        self, user_id: str, name: str, bio: str, updated_at: str
    ) -> dict | None:
        await self.db.execute(
            "UPDATE users SET name=?,bio=?,updated_at=? WHERE id=?",
            (name, bio, updated_at, user_id),
        )
        return await self.get(user_id)

    async def by_media_id(self, media_id: str) -> dict | None:
        """Find the member a profile-image id belongs to, whichever slot holds it.

        The download route resolves trip photos first and falls back to here, so this
        runs only for an id that names no photo. Both partial indexes are unique, so
        each branch is a seek that can match at most one member.
        """
        return await self.db.fetch_one(
            "SELECT * FROM users WHERE avatar_media_id=? OR cover_media_id=?",
            (media_id, media_id),
        )

    async def set_profile_media(
        self,
        user_id: str,
        kind: str,
        media_id: str,
        storage_key: str,
        content_type: str,
        updated_at: str,
    ) -> str | None:
        """Point a member's avatar or cover at newly stored bytes.

        Returns the storage key this replaced, if any, so the caller can delete the
        orphaned object. The read happens in the same call rather than in the endpoint
        because only the row that was actually overwritten names the object to remove.
        """
        column = _profile_media_kind(kind)
        previous = await self.get(user_id)
        await self.db.execute(
            f"UPDATE users SET {column}_media_id=?,{column}_storage_key=?,"
            f"{column}_content_type=?,{column}_updated_at=?,updated_at=? WHERE id=?",
            (media_id, storage_key, content_type, updated_at, updated_at, user_id),
        )
        return previous[f"{column}_storage_key"] if previous else None

    async def clear_profile_media(self, user_id: str, kind: str, updated_at: str) -> str | None:
        """Remove a member's avatar or cover, returning the storage key it freed."""
        column = _profile_media_kind(kind)
        previous = await self.get(user_id)
        await self.db.execute(
            f"UPDATE users SET {column}_media_id=NULL,{column}_storage_key=NULL,"
            f"{column}_content_type=NULL,{column}_updated_at=NULL,updated_at=? WHERE id=?",
            (updated_at, user_id),
        )
        return previous[f"{column}_storage_key"] if previous else None

    async def delete_account(self, user_id: str, updated_at: str) -> list[str]:
        """Erase the member record and their owned content, returning orphaned object keys.

        Database deletion is one transaction on both SQLite and D1.  Chat messages use a
        restrictive author foreign key, so they and their attachments must be removed before
        the account row.  Other chat members and their messages stay intact; an owned group
        is handed to its longest-standing remaining member when there is one.
        """
        photo_rows = await self.db.fetch_all(
            "SELECT storage_key FROM photos WHERE user_id=? AND storage_key IS NOT NULL",
            (user_id,),
        )
        profile_rows = await self.db.fetch_all(
            "SELECT avatar_storage_key AS storage_key FROM users WHERE id=? AND avatar_storage_key IS NOT NULL "
            "UNION ALL SELECT cover_storage_key AS storage_key FROM users "
            "WHERE id=? AND cover_storage_key IS NOT NULL",
            (user_id, user_id),
        )
        attachment_rows = await self.db.fetch_all(
            "SELECT storage_key FROM chat_attachments WHERE uploader_user_id=? OR message_id IN "
            "(SELECT id FROM chat_messages WHERE author_user_id=?) "
            "UNION ALL SELECT storage_key || '.preview' AS storage_key FROM chat_attachments "
            "WHERE preview_byte_size>0 AND (uploader_user_id=? OR message_id IN "
            "(SELECT id FROM chat_messages WHERE author_user_id=?))",
            (user_id, user_id, user_id, user_id),
        )
        participant_rows = await self.db.fetch_all(
            "SELECT DISTINCT trip.id,trip.participant_members_json FROM trips AS trip, "
            "json_each(trip.participant_members_json) AS member "
            "WHERE json_extract(member.value,'$.id')=?",
            (user_id,),
        )
        participant_updates: list[tuple[str, tuple[Any, ...]]] = []
        for trip in participant_rows:
            try:
                members = json.loads(str(trip["participant_members_json"]))
            except (TypeError, json.JSONDecodeError):  # Existing rows are validated on write.
                continue
            if not isinstance(members, list):
                continue
            kept = [
                member
                for member in members
                if not (isinstance(member, dict) and member.get("id") == user_id)
            ]
            if len(kept) != len(members):
                participant_updates.append(
                    (
                        "UPDATE trips SET participant_members_json=?,updated_at=? WHERE id=?",
                        (json.dumps(kept, separators=(",", ":")), updated_at, str(trip["id"])),
                    )
                )
        storage_keys = list(
            dict.fromkeys(
                str(row["storage_key"])
                for row in [*photo_rows, *profile_rows, *attachment_rows]
                if row.get("storage_key")
            )
        )

        await self.db.batch(
            [
                *participant_updates,
                # A group must not become ownerless just because its owner chose to leave.
                (
                    "UPDATE chat_members SET role='member' WHERE user_id=? AND role='owner'",
                    (user_id,),
                ),
                (
                    "UPDATE chat_members AS candidate SET role='owner' WHERE candidate.rowid IN ("
                    "SELECT current.rowid FROM chat_members AS current JOIN chats AS chat ON chat.id=current.chat_id "
                    "WHERE chat.kind='group' AND current.user_id<>? AND current.left_at IS NULL "
                    "AND NOT EXISTS (SELECT 1 FROM chat_members AS owner WHERE owner.chat_id=current.chat_id "
                    "AND owner.role='owner' AND owner.left_at IS NULL) "
                    "AND current.rowid=(SELECT next_member.rowid FROM chat_members AS next_member "
                    "WHERE next_member.chat_id=current.chat_id AND next_member.user_id<>? "
                    "AND next_member.left_at IS NULL ORDER BY next_member.joined_at,next_member.user_id LIMIT 1))",
                    (user_id, user_id),
                ),
                # Push payloads and audit/event rows can contain a copy of message text.
                (
                    "DELETE FROM chat_push_outbox WHERE target_user_id=? OR EXISTS("
                    "SELECT 1 FROM chat_events AS event WHERE event.chat_id=chat_push_outbox.chat_id "
                    "AND event.event_seq BETWEEN COALESCE(chat_push_outbox.first_event_seq,"
                    "chat_push_outbox.event_seq) "
                    "AND chat_push_outbox.event_seq AND (event.actor_user_id=? "
                    "OR event.entity_id IN (SELECT id FROM chat_messages WHERE author_user_id=?) "
                    "OR event.payload_json LIKE ?))",
                    (user_id, user_id, user_id, f"%{user_id}%"),
                ),
                (
                    "DELETE FROM chat_push_receipts WHERE user_id=?",
                    (user_id,),
                ),
                (
                    "DELETE FROM chat_message_audit WHERE author_user_id=? OR message_id IN "
                    "(SELECT id FROM chat_messages WHERE author_user_id=?)",
                    (user_id, user_id),
                ),
                (
                    "DELETE FROM chat_events WHERE actor_user_id=? OR entity_id IN "
                    "(SELECT id FROM chat_messages WHERE author_user_id=?) OR payload_json LIKE ?",
                    (user_id, user_id, f"%{user_id}%"),
                ),
                (
                    "DELETE FROM chat_attachments WHERE uploader_user_id=? OR message_id IN "
                    "(SELECT id FROM chat_messages WHERE author_user_id=?)",
                    (user_id, user_id),
                ),
                (
                    "UPDATE chat_messages SET reply_snapshot_json=NULL WHERE reply_to_message_id IN "
                    "(SELECT id FROM chat_messages WHERE author_user_id=?)",
                    (user_id,),
                ),
                (
                    "DELETE FROM chat_messages WHERE author_user_id=?",
                    (user_id,),
                ),
                (
                    "DELETE FROM chat_reports WHERE reporter_user_id=? OR reported_author_user_id=? "
                    "OR reviewed_by_user_id=?",
                    (user_id, user_id, user_id),
                ),
                (
                    "DELETE FROM users WHERE id=?",
                    (user_id,),
                ),
            ]
        )
        return storage_keys

    async def transition_status(
        self, user_id: str, expected: UserStatus, status: UserStatus, updated_at: str
    ) -> dict | None:
        result = await self.db.execute(
            "UPDATE users SET status = ?, updated_at = ? WHERE id = ? AND status = ?",
            (status.value, updated_at, user_id, expected.value),
        )
        return await self.get(user_id) if result.rows_affected == 1 else None

    async def list(
        self, status: UserStatus | None, search: str | None, limit: int, offset: int
    ) -> tuple[list[dict], int]:
        clauses, params = [], []
        if status:
            clauses.append("status = ?")
            params.append(status.value)
        if search:
            clauses.append("(name LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\')")
            safe = search.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
            params.extend([f"%{safe}%", f"%{safe}%"])
        where = f" WHERE {' AND '.join(clauses)}" if clauses else ""
        total_row = await self.db.fetch_one(
            f"SELECT COUNT(*) AS value FROM users{where}", tuple(params)
        )
        rows = await self.db.fetch_all(
            f"SELECT * FROM users{where} ORDER BY created_at DESC LIMIT ? OFFSET ?",
            (*params, limit, offset),
        )
        return rows, int(total_row["value"])

    async def stats(self) -> dict:
        rows = await self.db.fetch_all(
            "SELECT status, COUNT(*) AS value FROM users GROUP BY status"
        )
        users = {row["status"]: int(row["value"]) for row in rows}
        trips = await self.db.fetch_one(
            "SELECT COUNT(*) AS value FROM trips WHERE deleted_at IS NULL"
        )
        return {
            "total_users": sum(users.values()),
            "pending_users": users.get("pending", 0),
            "active_users": users.get("active", 0),
            "suspended_users": users.get("suspended", 0),
            "rejected_users": users.get("rejected", 0),
            "total_trips": int(trips["value"]),
        }


class RefreshTokenRepository:
    def __init__(self, db: Database) -> None:
        self.db = db

    async def create(self, values: dict[str, Any]) -> None:
        await self.db.execute(
            "INSERT INTO refresh_tokens(jti,family_id,user_id,token_hash,issued_at,expires_at,"
            "created_at) VALUES(?,?,?,?,?,?,?)",
            tuple(
                values[key]
                for key in (
                    "jti",
                    "family_id",
                    "user_id",
                    "token_hash",
                    "issued_at",
                    "expires_at",
                    "created_at",
                )
            ),
        )

    async def get(self, jti: str) -> dict | None:
        return await self.db.fetch_one("SELECT * FROM refresh_tokens WHERE jti = ?", (jti,))

    async def rotate(self, old_jti: str, replacement: dict[str, Any], now: str) -> bool:
        results = await self.db.batch(
            [
                (
                    "UPDATE refresh_tokens SET revoked_at = ?, replaced_by = ? "
                    "WHERE jti = ? AND revoked_at IS NULL",
                    (now, replacement["jti"], old_jti),
                ),
                (
                    "INSERT INTO refresh_tokens(jti,family_id,user_id,token_hash,issued_at,expires_at,"
                    "created_at) SELECT ?,?,?,?,?,?,? WHERE EXISTS "
                    "(SELECT 1 FROM refresh_tokens WHERE jti=? AND replaced_by=?)",
                    (
                        *tuple(
                            replacement[key]
                            for key in (
                                "jti",
                                "family_id",
                                "user_id",
                                "token_hash",
                                "issued_at",
                                "expires_at",
                                "created_at",
                            )
                        ),
                        old_jti,
                        replacement["jti"],
                    ),
                ),
            ]
        )
        return results[0].rows_affected == 1 and results[1].rows_affected == 1

    async def immediate_replacement(self, old_jti: str) -> dict | None:
        """Return an old token's direct successor plus the parent rotation evidence."""
        return await self.db.fetch_one(
            "SELECT successor.*,parent.revoked_at AS parent_revoked_at,"
            "parent.token_hash AS parent_token_hash,parent.user_id AS parent_user_id,"
            "parent.family_id AS parent_family_id "
            "FROM refresh_tokens AS parent "
            "JOIN refresh_tokens AS successor ON successor.jti=parent.replaced_by "
            "WHERE parent.jti=?",
            (old_jti,),
        )

    async def revoke(self, jti: str, now: str) -> None:
        await self.db.execute(
            "UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, ?) WHERE jti = ?",
            (now, jti),
        )

    async def revoke_family(self, family_id: str, now: str) -> None:
        await self.db.execute(
            "UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, ?) WHERE family_id = ?",
            (now, family_id),
        )

    async def revoke_logout(
        self,
        *,
        jti: str,
        family_id: str | None,
        user_id: str,
        device_id: str | None,
        now: str,
    ) -> None:
        """Atomically revoke this session family and remove only its named push installation."""
        statements: list[tuple[str, tuple[Any, ...]]] = [
            (
                "UPDATE refresh_tokens SET revoked_at=COALESCE(revoked_at,?) WHERE "
                + ("family_id=?" if family_id else "jti=?"),
                (now, family_id or jti),
            )
        ]
        if device_id:
            statements.append(
                (
                    "DELETE FROM chat_push_devices WHERE user_id=? AND device_id=?",
                    (user_id, device_id),
                )
            )
        await self.db.batch(statements)

    async def revoke_user(self, user_id: str, now: str) -> None:
        await self.db.execute(
            "UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, ?) WHERE user_id = ?",
            (now, user_id),
        )

    async def purge_expired(self, cutoff: str, limit: int) -> int:
        """Delete a bounded batch of tokens that can no longer be presented.

        Rotation only ever soft-revokes, because a revoked row is the evidence that detects
        a replayed token; nothing has ever removed one, so the table grew by a row per login
        and per refresh for the life of the deployment. Expiry is the safe line to cut on:
        an expired token fails signature validation before any lookup happens, so its row
        can prove nothing that the clock has not already proven.

        The subselect is what keeps this bounded -- a single unqualified DELETE on a table
        that has never been swept could touch every row it ever accumulated.
        """
        result = await self.db.execute(
            "DELETE FROM refresh_tokens WHERE jti IN ("
            "SELECT jti FROM refresh_tokens WHERE expires_at<? ORDER BY expires_at LIMIT ?)",
            (cutoff, limit),
        )
        return result.rows_affected


class PasswordResetRepository:
    """Single-use reset challenges and their atomic password/session transition."""

    def __init__(self, db: Database) -> None:
        self.db = db

    async def upsert(self, values: dict[str, Any]) -> None:
        await self.db.execute(
            "INSERT INTO password_resets(email,user_id,code_hash,attempts,expires_at,sent_at,"
            "created_at) VALUES(?,?,?,0,?,?,?) ON CONFLICT(email) DO UPDATE SET "
            "user_id=excluded.user_id,code_hash=excluded.code_hash,attempts=0,"
            "expires_at=excluded.expires_at,sent_at=excluded.sent_at,created_at=excluded.created_at",
            tuple(
                values[key]
                for key in ("email", "user_id", "code_hash", "expires_at", "sent_at", "created_at")
            ),
        )

    async def get(self, email: str) -> dict | None:
        return await self.db.fetch_one(
            "SELECT * FROM password_resets WHERE email=?", (email.lower(),)
        )

    async def record_failed_attempt(self, email: str, code_hash: str) -> None:
        await self.db.execute(
            "UPDATE password_resets SET attempts=attempts+1 WHERE email=? AND code_hash=?",
            (email.lower(), code_hash),
        )

    async def complete(
        self,
        *,
        email: str,
        user_id: str,
        code_hash: str,
        current_password_hash: str,
        new_password_hash: str,
        now: str,
    ) -> bool:
        """Consume the current challenge, change the password, and revoke every session.

        The EXISTS predicate makes the password write conditional on the exact challenge
        that was checked. This closes the race where a resend replaces that challenge
        between the endpoint's read and this transaction.
        """
        results = await self.db.batch(
            [
                (
                    "UPDATE users SET password_hash=?,updated_at=? WHERE id=? "
                    "AND password_hash=? AND EXISTS(SELECT 1 FROM password_resets "
                    "WHERE email=? AND user_id=? AND code_hash=?)",
                    (
                        new_password_hash,
                        now,
                        user_id,
                        current_password_hash,
                        email.lower(),
                        user_id,
                        code_hash,
                    ),
                ),
                (
                    "UPDATE refresh_tokens SET revoked_at=COALESCE(revoked_at,?) "
                    "WHERE user_id=? AND EXISTS(SELECT 1 FROM users WHERE id=? "
                    "AND password_hash=?)",
                    (now, user_id, user_id, new_password_hash),
                ),
                (
                    "DELETE FROM password_resets WHERE email=? AND user_id=? AND code_hash=?",
                    (email.lower(), user_id, code_hash),
                ),
            ]
        )
        return results[0].rows_affected == 1


class PendingRegistrationRepository:
    """Registrations that have not yet proved their email address.

    Rows here are not accounts: nothing else in the schema references them, and an
    abandoned or expired attempt only ever blocks its own email address from starting a
    second attempt, never from being registered.
    """

    def __init__(self, db: Database) -> None:
        self.db = db

    async def upsert(self, values: dict[str, Any]) -> None:
        # Registering again with the same address replaces the previous attempt outright:
        # the newest name/password win, the attempt counter restarts, and the superseded
        # code stops being accepted.
        await self.db.execute(
            "INSERT INTO pending_registrations(email,name,password_hash,code_hash,attempts,"
            "expires_at,sent_at,terms_accepted_at,terms_version,created_at) VALUES(?,?,?,?,0,?,?,?,?,?) "
            "ON CONFLICT(email) DO UPDATE SET name=excluded.name,"
            "password_hash=excluded.password_hash,code_hash=excluded.code_hash,attempts=0,"
            "expires_at=excluded.expires_at,sent_at=excluded.sent_at,"
            "terms_accepted_at=excluded.terms_accepted_at,terms_version=excluded.terms_version",
            (
                values["email"],
                values["name"],
                values["password_hash"],
                values["code_hash"],
                values["expires_at"],
                values["sent_at"],
                values.get("terms_accepted_at"),
                values.get("terms_version"),
                values["created_at"],
            ),
        )

    async def get(self, email: str) -> dict | None:
        return await self.db.fetch_one(
            "SELECT * FROM pending_registrations WHERE email = ?", (email.lower(),)
        )

    async def record_failed_attempt(self, email: str) -> None:
        await self.db.execute(
            "UPDATE pending_registrations SET attempts = attempts + 1 WHERE email = ?",
            (email.lower(),),
        )

    async def delete(self, email: str) -> None:
        await self.db.execute("DELETE FROM pending_registrations WHERE email = ?", (email.lower(),))

    async def purge_abandoned(self, cutoff: str, limit: int) -> int:
        """Delete a bounded batch of signups nobody ever came back to finish.

        The cutoff is deliberately far behind the code's own expiry rather than equal to it.
        An expired code is not an abandoned attempt: `resend-verification` reads this row for
        the name and password hash it needs to send a fresh code, so sweeping on expiry alone
        would quietly turn "my code ran out" into "start over". Past the retention window the
        row can only be an attempt that was never completed.
        """
        result = await self.db.execute(
            "DELETE FROM pending_registrations WHERE email IN ("
            "SELECT email FROM pending_registrations WHERE expires_at<? "
            "ORDER BY expires_at LIMIT ?)",
            (cutoff, limit),
        )
        return result.rows_affected


class RateLimitRepository:
    """Fixed-window counters, one row per caller per named budget."""

    def __init__(self, db: Database) -> None:
        self.db = db

    async def hit(self, bucket: str, window_seconds: int) -> int:
        """Count one request and return the running total for the current window.

        One statement, because a read followed by a write would let concurrent requests
        both observe the same total and both be admitted. `RETURNING` makes the count the
        statement's own answer, so the row's new value is what the caller is judged on.

        A window that has rolled over resets the row in place rather than inserting a new
        one, so the table holds at most one row per caller per budget.
        """
        window_start = int(utc_now().timestamp()) // window_seconds * window_seconds
        # This is a write that returns a row, so route it through the transactional writer
        # path rather than a SQLite read-pool connection marked query_only.
        result = (
            await self.db.batch(
                [
                    (
                        "INSERT INTO rate_limits(bucket,window_start,hits) VALUES(?,?,1) "
                        "ON CONFLICT(bucket) DO UPDATE SET "
                        "hits=CASE WHEN rate_limits.window_start=excluded.window_start "
                        "THEN rate_limits.hits+1 ELSE 1 END,"
                        "window_start=excluded.window_start RETURNING hits",
                        (bucket, window_start),
                    )
                ]
            )
        )[0]
        row = result.rows[0] if result.rows else None
        return int(row["hits"]) if row else 1

    async def purge_stale(self, cutoff: int, limit: int) -> int:
        """Drop counters whose window closed long enough ago to be irrelevant."""
        result = await self.db.execute(
            "DELETE FROM rate_limits WHERE bucket IN ("
            "SELECT bucket FROM rate_limits WHERE window_start<? "
            "ORDER BY window_start LIMIT ?)",
            (cutoff, limit),
        )
        return result.rows_affected


class StorageCleanupRepository:
    """The ledger of stored objects whose deletion did not succeed.

    Removing bytes is deliberately not part of the transaction that removes the row that
    named them: the database write is the authoritative one, and failing a member's delete
    because object storage hiccuped would leave them with a trip they cannot remove. What
    was missing is what happened next -- the failure was written to a log and forgotten, so
    the bytes stayed billable with nothing left in the system that knew about them.

    A row here is exactly that knowledge, and the housekeeping sweep is what acts on it.
    """

    def __init__(self, db: Database) -> None:
        self.db = db

    async def record(self, keys: list[str], reason: str, now: str) -> None:
        """Remember objects that should be gone. Re-recording a known key changes nothing."""
        statements = [
            (
                "INSERT OR IGNORE INTO orphaned_objects(storage_key,reason,attempts,"
                "first_seen_at) VALUES(?,?,0,?)",
                (key, reason, now),
            )
            for key in keys
        ]
        if statements:
            await self.db.batch(statements)

    async def due(self, limit: int) -> list[dict]:
        """The next batch to retry, least-tried first.

        Ordering on `attempts` before age is what stops one undeletable key from holding up
        every key behind it: each failed pass sinks it below the ones still worth trying.
        """
        return await self.db.fetch_all(
            "SELECT storage_key,reason,attempts FROM orphaned_objects "
            "ORDER BY attempts,first_seen_at LIMIT ?",
            (limit,),
        )

    async def forget(self, keys: list[str]) -> None:
        """Drop keys whose objects are now gone."""
        if not keys:
            return
        placeholders = ",".join("?" for _ in keys)
        await self.db.execute(
            f"DELETE FROM orphaned_objects WHERE storage_key IN ({placeholders})",
            tuple(keys),
        )

    async def record_attempt(self, keys: list[str], now: str) -> None:
        """Count a retry that did not succeed, so the next pass tries something else first."""
        if not keys:
            return
        placeholders = ",".join("?" for _ in keys)
        await self.db.execute(
            "UPDATE orphaned_objects SET attempts=attempts+1,last_attempt_at=? "
            f"WHERE storage_key IN ({placeholders})",
            (now, *keys),
        )


class SpotRepository:
    """Canonical fishing spots and their bounded public/admin projections."""

    def __init__(self, db: Database) -> None:
        self.db = db

    @staticmethod
    def _visible_aggregate_select() -> str:
        return (
            "SELECT s.id,s.name,s.latitude,s.longitude,s.version,"
            "COUNT(t.id) AS trip_count,MAX(t.started_at) AS latest_trip_at "
            "FROM fishing_spots s "
            "JOIN trips t ON t.spot_id=s.id AND t.deleted_at IS NULL "
            "JOIN users u ON u.id=t.user_id AND u.status='active' "
        )

    async def get_public(self, spot_id: str) -> dict | None:
        spot, _ = await self.resolve_public(spot_id)
        return spot

    async def resolve_public(self, spot_id: str) -> tuple[dict | None, str | None]:
        """Resolve a merged source to its visible canonical target.

        Old spot links are durable public identifiers. A recursive CTE handles data written
        before merge-chain flattening was introduced; the depth ceiling turns corrupt cycles
        into a private 404 rather than an unbounded query.
        """
        row = await self.db.fetch_one(
            "WITH RECURSIVE chain(id,merged_into_id,depth) AS ("
            "SELECT id,merged_into_id,0 FROM fishing_spots WHERE id=? UNION ALL "
            "SELECT next.id,next.merged_into_id,chain.depth+1 FROM fishing_spots next "
            "JOIN chain ON next.id=chain.merged_into_id "
            "WHERE chain.merged_into_id IS NOT NULL AND chain.depth<31),"
            "target AS MATERIALIZED (SELECT id,depth FROM chain "
            "WHERE merged_into_id IS NULL ORDER BY depth DESC LIMIT 1) "
            "SELECT s.id,s.name,s.latitude,s.longitude,s.version,target.depth,"
            "COUNT(t.id) AS trip_count,MAX(t.started_at) AS latest_trip_at "
            "FROM target JOIN fishing_spots s ON s.id=target.id "
            "JOIN trips t ON t.spot_id=s.id AND t.deleted_at IS NULL "
            "JOIN users u ON u.id=t.user_id AND u.status='active' GROUP BY s.id,target.depth",
            (spot_id,),
        )
        if row is None:
            return None, None
        spot = spot_summary(row)
        return spot, (spot["id"] if int(row["depth"]) > 0 else None)

    async def nearby(
        self, latitude: float, longitude: float, radius_m: int, limit: int
    ) -> list[dict]:
        # The B-tree handles the rectangular candidate set; the exact great-circle filter
        # runs only over that bounded result. Longitude widens toward the poles and splits
        # at the antimeridian rather than treating a wrapped box as empty.
        latitude_delta = radius_m / 111_320
        cosine = max(0.000_001, abs(math.cos(math.radians(latitude))))
        longitude_delta = min(180.0, radius_m / (111_320 * cosine))
        south = max(-90.0, latitude - latitude_delta)
        north = min(90.0, latitude + latitude_delta)
        raw_west = longitude - longitude_delta
        raw_east = longitude + longitude_delta
        params: list[Any] = [south, north]
        if longitude_delta >= 180:
            longitude_clause = ""
        elif raw_west < -180:
            longitude_clause = " AND (s.longitude>=? OR s.longitude<=?)"
            params.extend((raw_west + 360, raw_east))
        elif raw_east > 180:
            longitude_clause = " AND (s.longitude>=? OR s.longitude<=?)"
            params.extend((raw_west, raw_east - 360))
        else:
            longitude_clause = " AND s.longitude BETWEEN ? AND ?"
            params.extend((raw_west, raw_east))
        # D1 and the local SQLite build both expose SQLite's math functions. Computing the
        # great-circle distance in the bounded CTE means the final LIMIT applies to the
        # actual nearest spots, not to an arbitrary first page of coordinate-ordered rows.
        # The coordinate rectangle still uses the active-spot B-tree before any trig work.
        distance_sql = (
            "2*6371008.8*asin(min(1,sqrt("
            "pow(sin(radians(s.latitude-?)/2),2)+"
            "cos(radians(?))*cos(radians(s.latitude))*"
            "pow(sin(radians(s.longitude-?)/2),2))))"
        )
        distance_params: list[Any] = [latitude, latitude, longitude]
        rows = await self.db.fetch_all(
            "WITH bounded AS MATERIALIZED ("
            "SELECT s.id,s.name,s.latitude,s.longitude,s.version,"
            + distance_sql
            + " AS distance_m FROM fishing_spots s "
            "WHERE s.merged_into_id IS NULL AND s.latitude BETWEEN ? AND ?"
            + longitude_clause
            + " AND EXISTS (SELECT 1 FROM trips visible JOIN users visible_user "
            "ON visible_user.id=visible.user_id AND visible_user.status='active' "
            "WHERE visible.spot_id=s.id AND visible.deleted_at IS NULL)),"
            "candidates AS MATERIALIZED (SELECT * FROM bounded WHERE distance_m<=? "
            "ORDER BY distance_m,name COLLATE NOCASE,id LIMIT ?) "
            "SELECT candidate.id,candidate.name,candidate.latitude,candidate.longitude,"
            "candidate.version,candidate.distance_m,COUNT(t.id) AS trip_count,"
            "MAX(t.started_at) AS latest_trip_at FROM candidates candidate "
            "JOIN trips t ON t.spot_id=candidate.id AND t.deleted_at IS NULL "
            "JOIN users u ON u.id=t.user_id AND u.status='active' "
            "GROUP BY candidate.id ORDER BY candidate.distance_m,"
            "candidate.name COLLATE NOCASE,candidate.id",
            tuple(distance_params + params + [radius_m, limit]),
        )
        return [
            {**spot_summary(row), "distance_m": round(float(row["distance_m"]))} for row in rows
        ]

    async def points(self, bounds: MapBounds | None, limit: int) -> tuple[list[dict], bool]:
        params: list[Any] = []
        bounds_clause = ""
        if bounds is not None:
            longitude_test = (
                "(s.longitude>=? OR s.longitude<=?)"
                if bounds.crosses_antimeridian
                else "s.longitude BETWEEN ? AND ?"
            )
            bounds_clause = f" AND s.latitude BETWEEN ? AND ? AND {longitude_test}"
            params.extend((bounds.south, bounds.north, bounds.west, bounds.east))
        # Sample from both coordinate ends. The old single ascending walk always removed the
        # north/east side of a dense viewport. Each half is index-ordered and capped, and all
        # grouping/sorting remains downstream of at most limit+2 rows.
        half_limit = limit // 2 + 1
        branch_params = tuple((*params, half_limit))
        rows = await self.db.fetch_all(
            "WITH sampled AS MATERIALIZED ("
            "SELECT * FROM (SELECT s.id,s.name,s.latitude,s.longitude,s.version "
            "FROM fishing_spots s WHERE s.merged_into_id IS NULL"
            + bounds_clause
            + " AND EXISTS (SELECT 1 FROM trips visible JOIN users visible_user "
            "ON visible_user.id=visible.user_id AND visible_user.status='active' "
            "WHERE visible.spot_id=s.id AND visible.deleted_at IS NULL) "
            "ORDER BY s.latitude,s.longitude,s.id LIMIT ?) UNION ALL "
            "SELECT * FROM (SELECT s.id,s.name,s.latitude,s.longitude,s.version "
            "FROM fishing_spots s WHERE s.merged_into_id IS NULL"
            + bounds_clause
            + " AND EXISTS (SELECT 1 FROM trips visible JOIN users visible_user "
            "ON visible_user.id=visible.user_id AND visible_user.status='active' "
            "WHERE visible.spot_id=s.id AND visible.deleted_at IS NULL) "
            "ORDER BY s.latitude DESC,s.longitude DESC,s.id DESC LIMIT ?)),"
            "candidates AS MATERIALIZED (SELECT id,name,latitude,longitude,version "
            "FROM sampled GROUP BY id) "
            "SELECT candidate.id,candidate.name,candidate.latitude,candidate.longitude,"
            "candidate.version,COUNT(t.id) AS trip_count,MAX(t.started_at) AS latest_trip_at "
            "FROM candidates candidate "
            "JOIN trips t ON t.spot_id=candidate.id AND t.deleted_at IS NULL "
            "JOIN users u ON u.id=t.user_id AND u.status='active' "
            "GROUP BY candidate.id ORDER BY latest_trip_at DESC,candidate.id DESC",
            (*branch_params, *branch_params),
        )
        return [spot_summary(row) for row in rows[:limit]], len(rows) > limit

    async def list_admin(
        self, search: str | None, include_merged: bool, limit: int, offset: int
    ) -> tuple[list[dict], int]:
        clauses: list[str] = []
        params: list[Any] = []
        if not include_merged:
            clauses.append("s.merged_into_id IS NULL")
        if search and search.strip():
            clauses.append("s.name LIKE ? ESCAPE '\\'")
            params.append(f"%{_escape_like(search.strip())}%")
        where = f" WHERE {' AND '.join(clauses)}" if clauses else ""
        total = await self.db.fetch_one(
            "SELECT COUNT(*) AS value FROM fishing_spots s" + where, tuple(params)
        )
        rows = await self.db.fetch_all(
            "SELECT s.*,COUNT(t.id) AS trip_count FROM fishing_spots s "
            "LEFT JOIN trips t ON t.spot_id=s.id AND t.deleted_at IS NULL"
            + where
            + " GROUP BY s.id ORDER BY s.updated_at DESC,s.id DESC LIMIT ? OFFSET ?",
            (*params, limit, offset),
        )
        return [self._admin_spot(row) for row in rows], int(total["value"])

    @staticmethod
    def _admin_spot(row: dict) -> dict:
        return {
            "id": row["id"],
            "name": row["name"],
            "latitude": row["latitude"],
            "longitude": row["longitude"],
            "version": int(row["version"]),
            "created_by_user_id": row["created_by_user_id"],
            "merged_into_id": row["merged_into_id"],
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
            "trip_count": int(row.get("trip_count", 0) or 0),
        }

    async def get_admin(self, spot_id: str) -> dict | None:
        row = await self.db.fetch_one(
            "SELECT s.*,(SELECT COUNT(*) FROM trips t WHERE t.spot_id=s.id "
            "AND t.deleted_at IS NULL) AS trip_count FROM fishing_spots s WHERE s.id=?",
            (spot_id,),
        )
        return self._admin_spot(row) if row else None

    async def update_admin(
        self,
        spot_id: str,
        name: str,
        latitude: float,
        longitude: float,
        version: int,
        updated_at: str,
    ) -> tuple[str, dict | None]:
        result = await self.db.execute(
            "UPDATE fishing_spots SET name=?,latitude=?,longitude=?,version=version+1,"
            "updated_at=? WHERE id=? AND version=? AND merged_into_id IS NULL",
            (name.strip(), latitude, longitude, updated_at, spot_id, version),
        )
        current = await self.get_admin(spot_id)
        if current is None:
            return "not_found", None
        return ("updated" if result.rows_affected == 1 else "conflict"), current

    async def merge_admin(
        self,
        source_id: str,
        target_id: str,
        source_version: int,
        target_version: int,
        updated_at: str,
    ) -> tuple[str, dict | None, int]:
        results = await self.db.batch(
            [
                (
                    "UPDATE trips SET spot_id=? WHERE spot_id=? AND EXISTS ("
                    "SELECT 1 FROM fishing_spots source,fishing_spots target "
                    "WHERE source.id=? AND source.version=? AND source.merged_into_id IS NULL "
                    "AND target.id=? AND target.version=? AND target.merged_into_id IS NULL)",
                    (
                        target_id,
                        source_id,
                        source_id,
                        source_version,
                        target_id,
                        target_version,
                    ),
                ),
                (
                    "UPDATE fishing_spots SET merged_into_id=?,version=version+1,updated_at=? "
                    "WHERE merged_into_id=? AND id<>? AND EXISTS ("
                    "SELECT 1 FROM fishing_spots source,fishing_spots target "
                    "WHERE source.id=? AND source.version=? AND source.merged_into_id IS NULL "
                    "AND target.id=? AND target.version=? AND target.merged_into_id IS NULL)",
                    (
                        target_id,
                        updated_at,
                        source_id,
                        target_id,
                        source_id,
                        source_version,
                        target_id,
                        target_version,
                    ),
                ),
                (
                    "UPDATE fishing_spots SET merged_into_id=?,version=version+1,updated_at=? "
                    "WHERE id=? AND version=? AND merged_into_id IS NULL AND EXISTS ("
                    "SELECT 1 FROM fishing_spots target WHERE target.id=? "
                    "AND target.version=? AND target.merged_into_id IS NULL)",
                    (target_id, updated_at, source_id, source_version, target_id, target_version),
                ),
                (
                    "UPDATE fishing_spots SET version=version+1,updated_at=? WHERE id=? "
                    "AND version=? AND merged_into_id IS NULL AND EXISTS ("
                    "SELECT 1 FROM fishing_spots source WHERE source.id=? "
                    "AND source.merged_into_id=?)",
                    (updated_at, target_id, target_version, source_id, target_id),
                ),
            ]
        )
        source = await self.get_admin(source_id)
        target = await self.get_admin(target_id)
        if source is None or target is None:
            return "not_found", target, 0
        if results[2].rows_affected != 1 or results[3].rows_affected != 1:
            return "conflict", target, 0
        return "merged", target, results[0].rows_affected


class JournalRepository:
    """Bounded, ownership-scoped persistence for the backend-first journal API."""

    def __init__(self, db: Database) -> None:
        self.db = db

    async def resolve_members(self, member_ids: list[UUID]) -> list[dict]:
        """Snapshot the tagged companions as `[{"id","name"}]`, in the order given.

        The list is capped by the request schema, so this is one bounded lookup on the write
        path and none at all on any read. An id that is not an active member is dropped
        rather than rejected: an account suspended after the trip was written must not block
        an unrelated edit, and the response echoes exactly what was stored.

        Only the name is snapshotted. A profile picture is replaceable, so freezing a
        pointer to it here would serve a companion's old picture forever; companion chips
        therefore render initials rather than resolving a photo per tagged member per trip.
        """
        if not member_ids:
            return []
        unique = [str(member_id) for member_id in member_ids]
        placeholders = ",".join("?" for _ in unique)
        rows = await self.db.fetch_all(
            f"SELECT id,name FROM users WHERE status='active' AND id IN ({placeholders})",
            tuple(unique),
        )
        names = {row["id"]: row["name"] for row in rows}
        return [
            {"id": member_id, "name": names[member_id]}
            for member_id in unique
            if member_id in names
        ]

    async def search_members(self, viewer_id: str, query: str, limit: int) -> list[dict]:
        """Page the active member directory for the companion picker.

        `idx_users_active_name` keeps this to the active members rather than the whole
        table, and supplies the `name` ordering. It cannot do more than that: a substring
        match has no prefix to seek on, so every active member is still examined, and the
        `id` tiebreak is sorted afterwards. The output is bounded by `limit`; the work is
        bounded by the size of the club, which is the right trade at this scale and the
        thing to revisit -- with a prefix match or an FTS index -- if it stops being one.
        """
        params: list[Any] = [viewer_id]
        name_clause = ""
        normalized = query.strip()
        if normalized:
            name_clause = " AND name LIKE ? ESCAPE '\\'"
            params.append(f"%{_escape_like(normalized)}%")
        params.append(limit)
        rows = await self.db.fetch_all(
            "SELECT id,name,avatar_media_id,avatar_updated_at FROM users "
            f"WHERE status='active' AND id<>?{name_clause} "
            "ORDER BY name,id LIMIT ?",
            tuple(params),
        )
        return [member_author(row) for row in rows]

    # `initial_bait` and `current_bait` were a live-session pair: the second advanced as
    # `bait_change` events were logged during a trip. Trips are written whole now, and a
    # trip can carry several baits, so `baits_json` is the truth. Both legacy columns are
    # NOT NULL and keep receiving the comma-joined spelling the old single-value contract
    # meant; retiring them needs its own migration.
    @staticmethod
    def _write_values(
        body: TripCreateRequest | TripUpdateRequest,
        members: list[dict],
        spot: dict | None = None,
    ) -> tuple:
        joined_baits = ", ".join(body.baits)
        return (
            spot["name"] if spot else body.spot_name,
            body.fishing_mode,
            spot["latitude"] if spot else body.latitude,
            spot["longitude"] if spot else body.longitude,
            json.dumps(body.participants, separators=(",", ":")),
            json.dumps(members, separators=(",", ":")),
            json.dumps(body.target_species, separators=(",", ":")),
            body.equipment,
            json.dumps(body.baits, separators=(",", ":")),
            joined_baits,
            joined_baits,
            body.water_temperature,
            body.air_temperature_c,
            body.wind_speed_kph,
            body.air_pressure_hpa,
            body.weather_summary,
            body.weather_description,
            body.weather_source,
            isoformat(body.weather_observed_at) if body.weather_observed_at else None,
            body.catch_rating,
            body.catch_review,
            body.notes,
            isoformat(body.started_at),
            isoformat(body.finished_at) if body.finished_at else None,
        )

    async def _requested_spot(self, spot_id: UUID | None, spot_version: int | None) -> dict | None:
        if spot_id is None or spot_version is None:
            return None
        return await self.db.fetch_one(
            "SELECT id,name,latitude,longitude,version FROM fishing_spots "
            "WHERE id=? AND version=? AND merged_into_id IS NULL",
            (str(spot_id), spot_version),
        )

    @staticmethod
    def _stored_write_values(trip: dict) -> tuple:
        """Return the canonical write fields in the same order as `_write_values`."""
        joined_baits = ", ".join(trip["baits"])
        return (
            trip["spot_name"],
            trip["fishing_mode"],
            trip["latitude"],
            trip["longitude"],
            json.dumps(trip["participants"], separators=(",", ":")),
            json.dumps(trip["participant_members"], separators=(",", ":")),
            json.dumps(trip["target_species"], separators=(",", ":")),
            trip["equipment"],
            json.dumps(trip["baits"], separators=(",", ":")),
            joined_baits,
            joined_baits,
            trip["water_temperature"],
            trip["air_temperature_c"],
            trip["wind_speed_kph"],
            trip["air_pressure_hpa"],
            trip["weather_summary"],
            trip["weather_description"],
            trip["weather_source"],
            trip["weather_observed_at"],
            trip["catch_rating"],
            trip["catch_review"],
            trip["notes"],
            trip["started_at"],
            trip["finished_at"],
        )

    async def overview(self, user_id: str) -> dict:
        results = await self.db.batch(
            [
                (
                    "SELECT COUNT(*) AS total_trips FROM trips "
                    "WHERE user_id=? AND deleted_at IS NULL",
                    (user_id,),
                ),
                (
                    TRIP_SELECT + " WHERE t.user_id=? AND t.deleted_at IS NULL "
                    "ORDER BY t.started_at DESC,t.id DESC LIMIT 1",
                    (user_id, user_id),
                ),
            ]
        )
        counts = results[0].rows[0]
        return {
            "total_trips": int(counts["total_trips"]),
            "recent_trip": journal_trip(results[1].rows[0]) if results[1].rows else None,
        }

    async def list_trips(
        self,
        viewer_id: str,
        author_id: str | None,
        limit: int,
        cursor: tuple[str, str] | None,
        spot_id: str | None = None,
    ) -> list[dict]:
        """Page the shared feed, one member's trips, or one canonical spot's history."""
        params: list[Any] = [viewer_id]
        author_clause = ""
        if author_id is not None:
            author_clause = " AND t.user_id=?"
            params.append(author_id)
        spot_clause = ""
        if spot_id is not None:
            spot_clause = " AND t.spot_id=?"
            params.append(spot_id)
        cursor_clause = ""
        if cursor:
            cursor_clause = " AND (t.started_at<? OR (t.started_at=? AND t.id<?))"
            params.extend((cursor[0], cursor[0], cursor[1]))
        params.append(limit + 1)
        rows = await self.db.fetch_all(
            TRIP_SELECT
            + f" WHERE {VISIBLE_TRIP}"
            + author_clause
            + spot_clause
            + cursor_clause
            + " ORDER BY t.started_at DESC,t.id DESC LIMIT ?",
            tuple(params),
        )
        return [journal_trip(row) for row in rows]

    async def points(
        self, viewer_id: str, bounds: MapBounds | None, limit: int
    ) -> tuple[list[dict], bool]:
        """Project the spots inside one map viewport, newest first.

        `bounds` is the window the member is looking at, so panning the map loads the next
        region instead of every client holding every spot the club has ever logged. The
        cap is per-viewport, not per-account: it bounds what one request materializes in a
        single Worker invocation. Passing no bounds keeps the whole-club projection, still
        capped, for a caller that has no viewport to report yet.

        The second element says the cap was reached -- there are more spots inside this box
        than were returned. That is a prompt to look closer, not an error, so the rows that
        did fit are still the most recent ones.
        """
        params: list[Any] = []
        bounds_clause = ""
        if bounds is not None:
            # Splitting the longitude test is what keeps an antimeridian-crossing viewport
            # a real window: its two halves live at opposite ends of the number line.
            longitude_test = (
                "(t.longitude>=? OR t.longitude<=?)"
                if bounds.crosses_antimeridian
                else "t.longitude BETWEEN ? AND ?"
            )
            bounds_clause = f" AND t.latitude BETWEEN ? AND ? AND {longitude_test}"
            params.extend((bounds.south, bounds.north, bounds.west, bounds.east))
        params.append(limit + 1)
        rows = await self.db.fetch_all(
            "SELECT t.id,t.user_id," + AUTHOR_COLUMNS + ",t.spot_name,t.latitude,t.longitude,"
            "t.started_at "
            # `CROSS JOIN` for the same reason as TRIP_SELECT: this is the other statement
            # whose predicate cannot be met by a seek into `users`.
            "FROM trips t CROSS JOIN users u ON u.id=t.user_id "
            f"WHERE {VISIBLE_TRIP}"
            + bounds_clause
            + " ORDER BY t.started_at DESC,t.id DESC LIMIT ?",
            tuple(params),
        )
        return [
            {
                "id": row["id"],
                "author": author_of(row, row["user_id"]),
                "spot_name": row["spot_name"],
                "latitude": row["latitude"],
                "longitude": row["longitude"],
                "started_at": row["started_at"],
                "is_own": row["user_id"] == viewer_id,
            }
            for row in rows[:limit]
        ], len(rows) > limit

    async def get_trip(self, trip_id: str, user_id: str) -> dict | None:
        """Load a trip the caller owns. Every write path authorizes through this."""
        row = await self.db.fetch_one(
            TRIP_SELECT + " WHERE t.id=? AND t.user_id=? AND t.deleted_at IS NULL",
            (user_id, trip_id, user_id),
        )
        return journal_trip(row) if row else None

    async def trip_author(self, trip_id: str) -> str | None:
        """Return a visible trip's owner so a write can answer 403 instead of 404."""
        row = await self.db.fetch_one(
            "SELECT t.user_id FROM trips t JOIN users u ON u.id=t.user_id "
            f"WHERE t.id=? AND {VISIBLE_TRIP}",
            (trip_id,),
        )
        return row["user_id"] if row else None

    async def details(self, trip_id: str, viewer_id: str) -> dict | None:
        """Load one trip for any active member.

        The nested rows are scoped to the trip's *author* (`p.user_id=t.user_id`), not to
        the caller. Scoping them to the caller was correct while a trip was only ever
        readable by the member who wrote it; under public reads it would hand every
        visitor an empty trip with no photos.
        """
        results = await self.db.batch(
            [
                (
                    TRIP_SELECT + f" WHERE t.id=? AND {VISIBLE_TRIP}",
                    (viewer_id, trip_id),
                ),
                (
                    "SELECT p.id,p.trip_id,p.content_type,p.byte_size,p.purpose,p.captured_at,"
                    "p.version,p.updated_at "
                    "FROM photos p JOIN trips t ON t.id=p.trip_id "
                    "WHERE p.trip_id=? AND p.user_id=t.user_id AND p.deleted_at IS NULL "
                    "AND p.storage_key IS NOT NULL AND p.content_type IS NOT NULL "
                    "AND p.byte_size IS NOT NULL AND t.deleted_at IS NULL "
                    "ORDER BY p.captured_at DESC,p.id DESC",
                    (trip_id,),
                ),
                (
                    "SELECT r.reaction,COUNT(*) AS value FROM trip_reactions r "
                    "JOIN users ru ON ru.id=r.user_id "
                    "WHERE r.trip_id=? AND ru.status='active' "
                    "GROUP BY r.reaction ORDER BY value DESC,r.reaction ASC",
                    (trip_id,),
                ),
            ]
        )
        if not results[0].rows:
            return None
        return {
            "trip": journal_trip(results[0].rows[0]),
            "photos": [journal_photo(row) for row in results[1].rows],
            "reaction_summary": [
                {"reaction": row["reaction"], "count": int(row["value"])} for row in results[2].rows
            ],
        }

    async def create_trip(self, body: TripCreateRequest, user_id: str) -> tuple[str, dict | None]:
        now = isoformat(utc_now())
        trip_id = str(body.id)
        members = await self.resolve_members(body.participant_ids)
        selected = await self._requested_spot(body.spot_id, body.spot_version)
        if body.spot_id is not None and selected is None:
            return "spot_conflict", None

        new_spot = body.spot_id is None
        spot_id = trip_id if new_spot else str(body.spot_id)
        spot = selected or {
            "id": spot_id,
            "name": body.spot_name,
            "latitude": body.latitude,
            "longitude": body.longitude,
            "version": 1,
        }
        values = self._write_values(body, members, selected)
        statements: list[tuple[str, tuple]] = []
        if new_spot:
            statements.append(
                (
                    "INSERT OR IGNORE INTO fishing_spots(id,name,latitude,longitude,version,"
                    "created_by_user_id,merged_into_id,created_at,updated_at) "
                    "VALUES(?,?,?,?,1,?,NULL,?,?)",
                    (
                        spot_id,
                        body.spot_name,
                        body.latitude,
                        body.longitude,
                        user_id,
                        now,
                        now,
                    ),
                )
            )
        trip_values = (trip_id, user_id, spot_id, *values, 1, None, now)
        guard = "id=? AND version=? AND merged_into_id IS NULL"
        guard_params: tuple[Any, ...] = (spot_id, int(spot["version"]))
        if new_spot:
            guard += " AND name=? AND latitude=? AND longitude=?"
            guard_params += (body.spot_name, body.latitude, body.longitude)
        placeholders = ",".join("?" for _ in trip_values)
        statements.append(
            (
                "INSERT OR IGNORE INTO trips("
                "id,user_id,spot_id,spot_name,fishing_mode,latitude,longitude,participants_json,"
                "participant_members_json,target_species_json,equipment,baits_json,initial_bait,"
                "current_bait,water_temperature,air_temperature_c,wind_speed_kph,air_pressure_hpa,"
                "weather_summary,weather_description,weather_source,weather_observed_at,"
                "catch_rating,catch_review,notes,started_at,finished_at,version,deleted_at,updated_at) "
                f"SELECT {placeholders} WHERE EXISTS (SELECT 1 FROM fishing_spots WHERE {guard})",
                (*trip_values, *guard_params),
            )
        )
        trip_result_index = len(statements) - 1
        if new_spot:
            statements.append(
                (
                    "DELETE FROM fishing_spots WHERE id=? AND created_by_user_id=? "
                    "AND NOT EXISTS (SELECT 1 FROM trips WHERE spot_id=fishing_spots.id)",
                    (spot_id, user_id),
                )
            )
        statements.extend(
            [
                ("SELECT user_id,deleted_at FROM trips WHERE id=?", (trip_id,)),
                (
                    TRIP_SELECT + " WHERE t.id=? AND t.user_id=? AND t.deleted_at IS NULL",
                    (user_id, trip_id, user_id),
                ),
            ]
        )
        results = await self.db.batch(statements)
        result = results[trip_result_index]
        owner_rows = results[-2].rows
        owner = owner_rows[0] if owner_rows else None
        if not owner or owner["user_id"] != user_id or owner["deleted_at"] is not None:
            return ("spot_conflict" if body.spot_id is not None or new_spot else "conflict"), None
        trip = journal_trip(results[-1].rows[0]) if results[-1].rows else None
        if result.rows_affected == 0 and trip is not None:
            # A client-generated ID makes an identical retry safe after a lost response. Silently
            # accepting different data would be data loss: the client would believe its edits were
            # saved even though the original representation remained canonical.
            if self._stored_write_values(trip) != values or trip["spot_id"] != spot_id:
                return "mismatch", trip
        return ("created" if result.rows_affected == 1 else "existing"), trip

    async def update_trip(
        self, trip_id: str, body: TripUpdateRequest, user_id: str
    ) -> tuple[str, dict | None]:
        now = isoformat(utc_now())
        stored = await self.get_trip(trip_id, user_id)
        if stored is None:
            return ("forbidden", None) if await self.trip_author(trip_id) else ("not_found", None)
        members = await self.resolve_members(body.participant_ids)
        selected = await self._requested_spot(body.spot_id, body.spot_version)
        if body.spot_id is not None and selected is None:
            return "spot_conflict", stored

        snapshot_unchanged = (
            body.spot_name == stored["spot_name"]
            and body.latitude == stored["latitude"]
            and body.longitude == stored["longitude"]
        )
        new_spot = body.spot_id is None and (not snapshot_unchanged or stored["spot_id"] is None)
        if body.spot_id is not None:
            spot_id = str(body.spot_id)
        elif new_spot:
            spot_id = str(uuid5(SPOT_UPDATE_NAMESPACE, f"{trip_id}:{body.version}"))
        else:
            spot_id = str(stored["spot_id"])
        values = self._write_values(body, members, selected)

        statements: list[tuple[str, tuple]] = []
        if new_spot:
            statements.append(
                (
                    "INSERT OR IGNORE INTO fishing_spots(id,name,latitude,longitude,version,"
                    "created_by_user_id,merged_into_id,created_at,updated_at) "
                    "VALUES(?,?,?,?,1,?,NULL,?,?)",
                    (spot_id, body.spot_name, body.latitude, body.longitude, user_id, now, now),
                )
            )

        spot_guard = "id=? AND merged_into_id IS NULL"
        spot_guard_params: tuple[Any, ...] = (spot_id,)
        if selected is not None:
            spot_guard += " AND version=?"
            spot_guard_params += (int(selected["version"]),)
        elif new_spot:
            spot_guard += " AND version=1 AND name=? AND latitude=? AND longitude=?"
            spot_guard_params += (body.spot_name, body.latitude, body.longitude)
        results = await self.db.batch(
            statements
            + [
                (
                    "UPDATE trips SET spot_id=?,spot_name=?,fishing_mode=?,latitude=?,longitude=?,"
                    "participants_json=?,participant_members_json=?,target_species_json=?,"
                    "equipment=?,baits_json=?,initial_bait=?,"
                    "current_bait=?,water_temperature=?,air_temperature_c=?,wind_speed_kph=?,"
                    "air_pressure_hpa=?,weather_summary=?,weather_description=?,weather_source=?,"
                    "weather_observed_at=?,catch_rating=?,catch_review=?,notes=?,started_at=?,"
                    "finished_at=?,version=version+1,updated_at=? "
                    "WHERE id=? AND user_id=? AND deleted_at IS NULL AND version=? "
                    f"AND EXISTS (SELECT 1 FROM fishing_spots WHERE {spot_guard})",
                    (
                        spot_id,
                        *values,
                        now,
                        trip_id,
                        user_id,
                        body.version,
                        *spot_guard_params,
                    ),
                ),
                *(
                    (
                        (
                            "DELETE FROM fishing_spots WHERE id=? AND created_by_user_id=? "
                            "AND NOT EXISTS (SELECT 1 FROM trips WHERE spot_id=fishing_spots.id)",
                            (spot_id, user_id),
                        ),
                    )
                    if new_spot
                    else ()
                ),
                (
                    TRIP_SELECT + " WHERE t.id=? AND t.user_id=? AND t.deleted_at IS NULL",
                    (user_id, trip_id, user_id),
                ),
                (
                    "SELECT t.user_id FROM trips t JOIN users u ON u.id=t.user_id "
                    f"WHERE t.id=? AND {VISIBLE_TRIP}",
                    (trip_id,),
                ),
            ]
        )
        update_index = 1 if new_spot else 0
        current_index = update_index + (2 if new_spot else 1)
        visibility_index = current_index + 1
        current = (
            journal_trip(results[current_index].rows[0]) if results[current_index].rows else None
        )
        if results[update_index].rows_affected == 1:
            return "updated", current
        if current:
            if body.spot_id is not None and current["version"] == body.version:
                return "spot_conflict", current
            return "conflict", current
        # The trip is readable by every member now, so "you do not own this" and "this does
        # not exist" are different answers. Collapsing both into 404 would tell a member
        # that a trip they can see on the feed is missing.
        return ("forbidden", None) if results[visibility_index].rows else ("not_found", None)

    async def delete_trip(
        self,
        trip_id: str,
        user_id: str,
        expected_version: int,
        expected_photo_count: int,
    ) -> tuple[str, dict | None, list[str]]:
        results = await self.db.batch(
            [
                (
                    "SELECT t.version,"
                    "(SELECT COUNT(*) FROM photos p WHERE p.trip_id=t.id "
                    "AND p.user_id=t.user_id AND p.deleted_at IS NULL "
                    "AND p.storage_key IS NOT NULL AND p.content_type IS NOT NULL "
                    "AND p.byte_size IS NOT NULL) "
                    "AS photo_count "
                    "FROM trips t WHERE t.id=? AND t.user_id=? AND t.deleted_at IS NULL",
                    (trip_id, user_id),
                ),
                (
                    "SELECT p.storage_key FROM photos p JOIN trips t ON t.id=p.trip_id "
                    "WHERE p.trip_id=? AND p.user_id=? AND p.deleted_at IS NULL "
                    "AND p.storage_key IS NOT NULL AND t.user_id=? AND t.deleted_at IS NULL",
                    (trip_id, user_id, user_id),
                ),
                (
                    "DELETE FROM trips WHERE id=? AND user_id=? AND deleted_at IS NULL AND version=? "
                    "AND (SELECT COUNT(*) FROM photos p WHERE p.trip_id=trips.id "
                    "AND p.user_id=trips.user_id AND p.deleted_at IS NULL "
                    "AND p.storage_key IS NOT NULL AND p.content_type IS NOT NULL "
                    "AND p.byte_size IS NOT NULL)=?",
                    (trip_id, user_id, expected_version, expected_photo_count),
                ),
                (
                    "SELECT t.user_id FROM trips t JOIN users u ON u.id=t.user_id "
                    f"WHERE t.id=? AND {VISIBLE_TRIP}",
                    (trip_id,),
                ),
            ]
        )
        if not results[0].rows:
            # `results[3]` still sees the trip when another member owns it. The delete
            # statement above could not have matched, so nothing was removed either way.
            outcome = "forbidden" if results[3].rows else "not_found"
            return outcome, None, []
        summary = results[0].rows[0]
        # `rows_affected` counts cascaded rows as well as the trip itself: D1 reports
        # SQLite's total change count, so a trip with dependent photos, comments or
        # reactions reports 1 + len(dependents). Requiring exactly 1 rejected every trip that had
        # any dependent row, returning 409 to the client *after* the delete had already
        # committed -- which also skipped R2 cleanup and orphaned the objects. The SQL
        # predicate already enforces the version and photo-count guard, so any positive
        # count means the trip row matched and was removed.
        if (
            int(summary["version"]) != expected_version
            or int(summary["photo_count"]) != expected_photo_count
            or results[2].rows_affected < 1
        ):
            return (
                "conflict",
                {
                    "version": int(summary["version"]),
                    "photo_count": int(summary["photo_count"]),
                },
                [],
            )
        response = {"trip_id": trip_id}
        keys = [row["storage_key"] for row in results[1].rows if row.get("storage_key")]
        return "deleted", response, keys

    async def photo_by_id(self, photo_id: str) -> dict | None:
        return await self.db.fetch_one("SELECT * FROM photos WHERE id=?", (photo_id,))

    async def photo_capacity_available(self, trip_id: str, user_id: str) -> bool:
        row = await self.db.fetch_one(
            "SELECT COUNT(*) AS value FROM photos WHERE trip_id=? AND user_id=? "
            "AND deleted_at IS NULL AND storage_key IS NOT NULL "
            "AND content_type IS NOT NULL AND byte_size IS NOT NULL",
            (trip_id, user_id),
        )
        return int(row["value"]) < MAX_PHOTOS_PER_TRIP

    async def save_photo(
        self,
        *,
        photo_id: str,
        trip_id: str,
        user_id: str,
        storage_key: str,
        content_type: str,
        byte_size: int,
        purpose: str,
        captured_at: str,
    ) -> tuple[str, dict | None]:
        now = isoformat(utc_now())
        await self.db.execute(
            "INSERT INTO photos(id,user_id,trip_id,storage_key,content_type,byte_size,"
            "purpose,captured_at,version,deleted_at,updated_at) "
            "SELECT ?,?,?,?,?,?,?,?,1,NULL,? "
            "WHERE (SELECT COUNT(*) FROM photos WHERE trip_id=? AND user_id=? "
            "AND deleted_at IS NULL AND storage_key IS NOT NULL "
            "AND content_type IS NOT NULL AND byte_size IS NOT NULL) < ? "
            "ON CONFLICT(id) DO UPDATE SET "
            "storage_key=excluded.storage_key,content_type=excluded.content_type,"
            "byte_size=excluded.byte_size,purpose=excluded.purpose,captured_at=excluded.captured_at,"
            "updated_at=excluded.updated_at "
            "WHERE photos.user_id=excluded.user_id AND photos.trip_id=excluded.trip_id "
            "AND photos.deleted_at IS NULL AND photos.storage_key IS NULL",
            (
                photo_id,
                user_id,
                trip_id,
                storage_key,
                content_type,
                byte_size,
                purpose,
                captured_at,
                now,
                trip_id,
                user_id,
                MAX_PHOTOS_PER_TRIP,
            ),
        )
        row = await self.photo_by_id(photo_id)
        if row is None:
            outcome = (
                "conflict" if await self.photo_capacity_available(trip_id, user_id) else "limit"
            )
            return outcome, None
        if row["user_id"] != user_id or row["trip_id"] != trip_id or row["deleted_at"] is not None:
            return "conflict", None
        if not row["storage_key"] or row["content_type"] is None or row["byte_size"] is None:
            if row["storage_key"] == storage_key:
                # The attempt may already be canonical even though its response metadata is
                # unusable. Treat this as ambiguous so the caller preserves the object.
                raise RuntimeError("Persisted photo metadata is incomplete")
            outcome = (
                "conflict" if await self.photo_capacity_available(trip_id, user_id) else "limit"
            )
            return outcome, None
        outcome = "saved" if row["storage_key"] == storage_key else "existing"
        return outcome, journal_photo(row)


REACTIONS = ("like", "fish", "fire", "wow")
MAX_COMMENT_PAGE = 50
REPLY_PREVIEW_COUNT = 3

# A comment is identity-bearing public content, so it is visible on the same terms as a
# trip: suspending a member withdraws their contributions from every shared surface.
COMMENT_SELECT = (
    """
SELECT c.id,c.trip_id,c.parent_id,c.user_id,"""
    + AUTHOR_COLUMNS
    + """,c.body,
    c.created_at,c.updated_at,
    (SELECT COUNT(*) FROM trip_comments r JOIN users ru ON ru.id=r.user_id
        WHERE r.parent_id=c.id AND ru.status='active') AS reply_count
FROM trip_comments c JOIN users u ON u.id=c.user_id
"""
)
VISIBLE_COMMENT = "u.status='active'"


def journal_comment(row: dict) -> dict:
    return {
        "id": row["id"],
        "trip_id": row["trip_id"],
        "parent_id": row["parent_id"],
        "author": author_of(row, row["user_id"]),
        "body": row["body"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
        "reply_count": int(row.get("reply_count", 0) or 0),
    }


class SocialRepository:
    """Reactions and one-level comment threads on the shared journal."""

    def __init__(self, db: Database) -> None:
        self.db = db

    async def set_reaction(self, trip_id: str, user_id: str, reaction: str) -> str:
        """Record the member's single reaction to a trip, replacing any earlier choice.

        The primary key carries the whole identity of the row, so this is idempotent: an
        ambiguous retry re-applies the same value instead of double-counting.
        """
        now = isoformat(utc_now())
        dedupe_key = f"trip-reaction:{trip_id}:{user_id}"
        results = await self.db.batch(
            [
                (
                    "INSERT INTO trip_reactions(trip_id,user_id,reaction,created_at,updated_at) "
                    "SELECT ?,?,?,?,? WHERE EXISTS ("
                    "  SELECT 1 FROM trips t JOIN users u ON u.id=t.user_id "
                    f"  WHERE t.id=? AND {VISIBLE_TRIP}) "
                    "ON CONFLICT(trip_id,user_id) DO UPDATE SET reaction=excluded.reaction,"
                    "updated_at=excluded.updated_at WHERE trip_reactions.reaction<>excluded.reaction",
                    (trip_id, user_id, reaction, now, now, trip_id),
                ),
                (
                    "INSERT INTO notifications(target_user_id,actor_user_id,kind,trip_id,"
                    "comment_id,reaction,dedupe_key,version,read_at,created_at,updated_at) "
                    "SELECT t.user_id,?,'trip_reaction',t.id,NULL,?,?,1,NULL,?,? "
                    "FROM trips t JOIN users owner ON owner.id=t.user_id "
                    "WHERE t.id=? AND owner.status='active' AND t.deleted_at IS NULL "
                    "AND t.user_id<>? AND EXISTS(SELECT 1 FROM trip_reactions r "
                    "WHERE r.trip_id=t.id AND r.user_id=? AND r.reaction=? AND r.updated_at=?) "
                    "ON CONFLICT(dedupe_key) DO UPDATE SET reaction=excluded.reaction,"
                    "version=notifications.version+1,read_at=NULL,updated_at=excluded.updated_at "
                    "WHERE notifications.reaction<>excluded.reaction",
                    (
                        user_id,
                        reaction,
                        dedupe_key,
                        now,
                        now,
                        trip_id,
                        user_id,
                        user_id,
                        reaction,
                        now,
                    ),
                ),
                (
                    "INSERT OR IGNORE INTO chat_push_outbox(source_type,chat_id,first_event_seq,"
                    "event_seq,notification_id,notification_version,target_user_id,payload_json,"
                    "notification_count,available_at) SELECT 'social',NULL,NULL,NULL,n.id,n.version,"
                    "n.target_user_id,'{}',1,? FROM notifications n WHERE n.dedupe_key=? "
                    "AND n.updated_at=?",
                    (now, dedupe_key, now),
                ),
            ]
        )
        if results[0].rows_affected >= 1:
            return "saved"
        # Either the trip is not visible, or the upsert matched a row that already held
        # this exact value. Only the second case leaves a row behind to find.
        existing = await self.db.fetch_one(
            "SELECT 1 FROM trip_reactions WHERE trip_id=? AND user_id=?", (trip_id, user_id)
        )
        return "saved" if existing else "not_found"

    async def clear_reaction(self, trip_id: str, user_id: str) -> str:
        results = await self.db.batch(
            [
                (
                    "DELETE FROM trip_reactions WHERE trip_id=? AND user_id=?",
                    (trip_id, user_id),
                ),
                (
                    "DELETE FROM notifications WHERE dedupe_key=?",
                    (f"trip-reaction:{trip_id}:{user_id}",),
                ),
            ]
        )
        if results[0].rows_affected >= 1:
            return "cleared"
        # Removing a reaction that is not there is a success: the requested end state
        # holds. Only an unreachable trip is worth reporting, so that check runs second.
        visible = await self.db.fetch_one(
            f"SELECT 1 FROM trips t JOIN users u ON u.id=t.user_id WHERE t.id=? AND {VISIBLE_TRIP}",
            (trip_id,),
        )
        return "cleared" if visible else "not_found"

    async def reaction_summary(self, trip_id: str, viewer_id: str) -> dict:
        results = await self.db.batch(
            [
                (
                    "SELECT r.reaction,COUNT(*) AS value FROM trip_reactions r "
                    "JOIN users ru ON ru.id=r.user_id "
                    "WHERE r.trip_id=? AND ru.status='active' "
                    "GROUP BY r.reaction ORDER BY value DESC,r.reaction ASC",
                    (trip_id,),
                ),
                (
                    "SELECT reaction FROM trip_reactions WHERE trip_id=? AND user_id=?",
                    (trip_id, viewer_id),
                ),
            ]
        )
        counts = [
            {"reaction": row["reaction"], "count": int(row["value"])} for row in results[0].rows
        ]
        return {
            "trip_id": trip_id,
            "counts": counts,
            "total": sum(item["count"] for item in counts),
            "viewer_reaction": results[1].rows[0]["reaction"] if results[1].rows else None,
        }

    async def create_comment(
        self,
        *,
        comment_id: str,
        trip_id: str,
        user_id: str,
        parent_id: str | None,
        body: str,
    ) -> tuple[str, dict | None]:
        """Write one comment, enforcing the visible trip and the one-level thread shape.

        Both guards live in the INSERT's WHERE clause rather than in a preceding read, so
        a parent cannot be deleted, or a trip retracted, between the check and the write.
        """
        now = isoformat(utc_now())
        trip_dedupe = f"trip-comment:{comment_id}"
        reply_dedupe = f"comment-reply:{comment_id}"
        await self.db.batch(
            [
                (
                    "INSERT OR IGNORE INTO trip_comments(id,trip_id,user_id,parent_id,body,"
                    "created_at,updated_at) SELECT ?,?,?,?,?,?,? WHERE EXISTS ("
                    "  SELECT 1 FROM trips t JOIN users u ON u.id=t.user_id "
                    f"  WHERE t.id=? AND {VISIBLE_TRIP}"
                    ") AND (? IS NULL OR EXISTS ("
                    "  SELECT 1 FROM trip_comments p WHERE p.id=? AND p.trip_id=? "
                    "  AND p.parent_id IS NULL"
                    "))",
                    (
                        comment_id,
                        trip_id,
                        user_id,
                        parent_id,
                        body,
                        now,
                        now,
                        trip_id,
                        parent_id,
                        parent_id,
                        trip_id,
                    ),
                ),
                (
                    "INSERT OR IGNORE INTO notifications(target_user_id,actor_user_id,kind,"
                    "trip_id,comment_id,reaction,dedupe_key,version,read_at,created_at,updated_at) "
                    "SELECT t.user_id,c.user_id,CASE WHEN parent.user_id=t.user_id "
                    "THEN 'comment_reply' ELSE 'trip_comment' END,c.trip_id,c.id,NULL,?,1,NULL,?,? "
                    "FROM trip_comments c JOIN trips t ON t.id=c.trip_id "
                    "LEFT JOIN trip_comments parent ON parent.id=c.parent_id "
                    "JOIN users target ON target.id=t.user_id AND target.status='active' "
                    "WHERE c.id=? AND c.trip_id=? AND c.user_id=? AND c.created_at=? "
                    "AND t.user_id<>c.user_id",
                    (trip_dedupe, now, now, comment_id, trip_id, user_id, now),
                ),
                (
                    "INSERT OR IGNORE INTO notifications(target_user_id,actor_user_id,kind,"
                    "trip_id,comment_id,reaction,dedupe_key,version,read_at,created_at,updated_at) "
                    "SELECT parent.user_id,c.user_id,'comment_reply',c.trip_id,c.id,NULL,?,1,NULL,?,? "
                    "FROM trip_comments c JOIN trip_comments parent ON parent.id=c.parent_id "
                    "JOIN trips t ON t.id=c.trip_id JOIN users target ON target.id=parent.user_id "
                    "AND target.status='active' WHERE c.id=? AND c.trip_id=? AND c.user_id=? "
                    "AND c.created_at=? AND parent.user_id<>c.user_id AND parent.user_id<>t.user_id",
                    (reply_dedupe, now, now, comment_id, trip_id, user_id, now),
                ),
                (
                    "INSERT OR IGNORE INTO chat_push_outbox(source_type,chat_id,first_event_seq,"
                    "event_seq,notification_id,notification_version,target_user_id,payload_json,"
                    "notification_count,available_at) SELECT 'social',NULL,NULL,NULL,n.id,n.version,"
                    "n.target_user_id,'{}',1,? FROM notifications n WHERE n.dedupe_key=? "
                    "AND n.created_at=?",
                    (now, trip_dedupe, now),
                ),
                (
                    "INSERT OR IGNORE INTO chat_push_outbox(source_type,chat_id,first_event_seq,"
                    "event_seq,notification_id,notification_version,target_user_id,payload_json,"
                    "notification_count,available_at) SELECT 'social',NULL,NULL,NULL,n.id,n.version,"
                    "n.target_user_id,'{}',1,? FROM notifications n WHERE n.dedupe_key=? "
                    "AND n.created_at=?",
                    (now, reply_dedupe, now),
                ),
            ]
        )
        stored = await self.comment_by_id(comment_id)
        if stored is None:
            visible_trip = await self.db.fetch_one(
                "SELECT 1 FROM trips t JOIN users u ON u.id=t.user_id "
                f"WHERE t.id=? AND {VISIBLE_TRIP}",
                (trip_id,),
            )
            return ("invalid_parent" if visible_trip else "not_found"), None
        # A client-generated UUID makes an identical retry safe after a lost response, and
        # makes a reused UUID detectable rather than a silent overwrite of someone else's
        # comment. Anything that does not match what was sent is a collision, not a retry.
        if (
            stored["author"]["id"] != user_id
            or stored["trip_id"] != trip_id
            or stored["parent_id"] != parent_id
            or stored["body"] != body
        ):
            return "conflict", stored
        return "created", stored

    async def comment_by_id(self, comment_id: str) -> dict | None:
        row = await self.db.fetch_one(
            COMMENT_SELECT + f" WHERE c.id=? AND {VISIBLE_COMMENT}", (comment_id,)
        )
        return journal_comment(row) if row else None

    async def comment_permissions(self, comment_id: str) -> dict | None:
        """Return the identities that may remove a comment, without loading its content."""
        return await self.db.fetch_one(
            "SELECT c.user_id AS author_id,t.user_id AS trip_owner_id "
            "FROM trip_comments c JOIN trips t ON t.id=c.trip_id WHERE c.id=?",
            (comment_id,),
        )

    async def list_root_comments(
        self, trip_id: str, limit: int, cursor: tuple[str, str] | None
    ) -> list[dict]:
        params: list[Any] = [trip_id]
        cursor_clause = ""
        if cursor:
            cursor_clause = " AND (c.created_at<? OR (c.created_at=? AND c.id<?))"
            params.extend((cursor[0], cursor[0], cursor[1]))
        params.append(limit + 1)
        rows = await self.db.fetch_all(
            COMMENT_SELECT
            + f" WHERE c.trip_id=? AND c.parent_id IS NULL AND {VISIBLE_COMMENT}"
            + cursor_clause
            + " ORDER BY c.created_at DESC,c.id DESC LIMIT ?",
            tuple(params),
        )
        return [journal_comment(row) for row in rows]

    async def reply_previews(self, root_ids: list[str]) -> dict[str, list[dict]]:
        """Fetch the opening replies for a page of roots in one bounded query.

        A query per root would multiply Worker subrequests by the page size. The window
        function keeps it to a single statement whose row count is capped by the caller's
        page limit times `REPLY_PREVIEW_COUNT`.
        """
        if not root_ids:
            return {}
        placeholders = ",".join("?" for _ in root_ids)
        rows = await self.db.fetch_all(
            "SELECT * FROM (SELECT c.id,c.trip_id,c.parent_id,c.user_id," + AUTHOR_COLUMNS + ","
            "c.body,c.created_at,c.updated_at,0 AS reply_count,"
            "ROW_NUMBER() OVER (PARTITION BY c.parent_id ORDER BY c.created_at,c.id) "
            "AS position FROM trip_comments c JOIN users u ON u.id=c.user_id "
            f"WHERE c.parent_id IN ({placeholders}) AND {VISIBLE_COMMENT}) "
            "WHERE position<=? ORDER BY parent_id,created_at,id",
            (*root_ids, REPLY_PREVIEW_COUNT),
        )
        previews: dict[str, list[dict]] = {root_id: [] for root_id in root_ids}
        for row in rows:
            previews[row["parent_id"]].append(journal_comment(row))
        return previews

    async def list_replies(
        self, comment_id: str, limit: int, cursor: tuple[str, str] | None
    ) -> list[dict]:
        params: list[Any] = [comment_id]
        cursor_clause = ""
        if cursor:
            # Replies read oldest-first so a thread is read in the order it was written.
            cursor_clause = " AND (c.created_at>? OR (c.created_at=? AND c.id>?))"
            params.extend((cursor[0], cursor[0], cursor[1]))
        params.append(limit + 1)
        rows = await self.db.fetch_all(
            COMMENT_SELECT
            + f" WHERE c.parent_id=? AND {VISIBLE_COMMENT}"
            + cursor_clause
            + " ORDER BY c.created_at,c.id LIMIT ?",
            tuple(params),
        )
        return [journal_comment(row) for row in rows]

    async def delete_comment(self, comment_id: str) -> int:
        """Remove a comment and, by cascade, the replies written underneath it."""
        result = await self.db.execute("DELETE FROM trip_comments WHERE id=?", (comment_id,))
        return result.rows_affected


class NotificationRepository:
    """Durable, user-scoped activity built on the same push pipeline as chat."""

    def __init__(self, db: Database) -> None:
        self.db = db

    async def list(
        self, user_id: str, limit: int, cursor: tuple[str, int] | None
    ) -> list[dict[str, Any]]:
        params: list[Any] = [user_id]
        cursor_clause = ""
        if cursor:
            cursor_clause = " AND (n.updated_at<? OR (n.updated_at=? AND n.id<?))"
            params.extend((cursor[0], cursor[0], cursor[1]))
        params.append(limit + 1)
        return await self.db.fetch_all(
            "SELECT n.id,n.kind,n.trip_id,n.comment_id,n.reaction,n.version,n.read_at,"
            "n.created_at,n.updated_at,n.actor_user_id AS user_id," + AUTHOR_COLUMNS + ","
            "t.spot_name AS trip_spot_name FROM notifications n "
            "JOIN users u ON u.id=n.actor_user_id AND u.status='active' "
            "JOIN trips t ON t.id=n.trip_id AND t.deleted_at IS NULL "
            "WHERE n.target_user_id=?"
            + cursor_clause
            + " ORDER BY n.updated_at DESC,n.id DESC LIMIT ?",
            tuple(params),
        )

    async def unread_count(self, user_id: str) -> int:
        row = await self.db.fetch_one(
            "SELECT COUNT(*) AS value FROM notifications n "
            "JOIN users actor ON actor.id=n.actor_user_id AND actor.status='active' "
            "JOIN trips t ON t.id=n.trip_id AND t.deleted_at IS NULL "
            "WHERE n.target_user_id=? AND n.read_at IS NULL",
            (user_id,),
        )
        return int(row["value"] if row else 0)

    async def mark_read(self, notification_id: int, user_id: str) -> bool:
        result = await self.db.execute(
            "UPDATE notifications SET read_at=COALESCE(read_at,?) WHERE id=? AND target_user_id=?",
            (isoformat(utc_now()), notification_id, user_id),
        )
        if result.rows_affected:
            return True
        return (
            await self.db.fetch_one(
                "SELECT 1 FROM notifications WHERE id=? AND target_user_id=?",
                (notification_id, user_id),
            )
            is not None
        )

    async def mark_all_read(self, user_id: str) -> int:
        result = await self.db.execute(
            "UPDATE notifications SET read_at=? WHERE target_user_id=? AND read_at IS NULL",
            (isoformat(utc_now()), user_id),
        )
        return result.rows_affected
