import json
from typing import Any, NamedTuple
from uuid import UUID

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
TRIP_SELECT = """
SELECT
    t.id,t.user_id,""" + AUTHOR_COLUMNS + """,t.spot_name,t.fishing_mode,t.latitude,t.longitude,
    t.participants_json,t.participant_members_json,t.target_species_json,t.equipment,
    t.baits_json,t.initial_bait,
    t.water_temperature,t.air_temperature_c,t.wind_speed_kph,t.air_pressure_hpa,
    t.weather_summary,t.weather_description,t.weather_source,t.weather_observed_at,
    t.catch_rating,t.catch_review,t.notes,t.started_at,t.finished_at,t.version,t.updated_at,
    (SELECT COUNT(*) FROM photos p
        WHERE p.trip_id=t.id AND p.user_id=t.user_id AND p.deleted_at IS NULL
          AND p.storage_key IS NOT NULL AND p.content_type IS NOT NULL
          AND p.byte_size IS NOT NULL) AS photo_count,
    -- A still frame is what a feed card can draw without starting a player, so a trip that
    -- holds both kinds covers itself with a photo. Video-only trips still return their clip,
    -- and the content type is what lets the card badge it instead of trying to decode video
    -- bytes as an image. Both facts come from the same row, so they are read together: as
    -- two subqueries this was one ordered seek of the partial index performed twice per
    -- trip, and the second one could only ever find what the first had just found.
    (SELECT json_object('id',p.id,'content_type',p.content_type) FROM photos p
        WHERE p.trip_id=t.id AND p.user_id=t.user_id AND p.deleted_at IS NULL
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
"""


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
    return {
        "id": row["id"],
        "user_id": row["user_id"],
        "author": author_of(row, row["user_id"]),
        "spot_name": row["spot_name"],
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
        "captured_at": row["captured_at"],
        "version": int(row["version"]),
        "updated_at": row["updated_at"],
    }


class UserRepository:
    def __init__(self, db: Database) -> None:
        self.db = db

    async def create(self, values: dict[str, Any]) -> dict:
        # `email_verified_at` stays NULL for ordinary registrations; only a seeded or
        # pre-verified account (tests, admin bootstrap) passes it explicitly.
        await self.db.execute(
            "INSERT INTO users(id,name,email,password_hash,status,role,email_verified_at,"
            "created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)",
            (
                values["id"], values["name"], values["email"], values["password_hash"],
                values["status"], values["role"], values.get("email_verified_at"),
                values["created_at"], values["updated_at"],
            ),
        )
        return await self.get(values["id"])

    async def get(self, user_id: str) -> dict | None:
        return await self.db.fetch_one("SELECT * FROM users WHERE id = ?", (user_id,))

    async def by_email(self, email: str) -> dict | None:
        return await self.db.fetch_one("SELECT * FROM users WHERE email = ?", (email.lower(),))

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

    async def clear_profile_media(
        self, user_id: str, kind: str, updated_at: str
    ) -> str | None:
        """Remove a member's avatar or cover, returning the storage key it freed."""
        column = _profile_media_kind(kind)
        previous = await self.get(user_id)
        await self.db.execute(
            f"UPDATE users SET {column}_media_id=NULL,{column}_storage_key=NULL,"
            f"{column}_content_type=NULL,{column}_updated_at=NULL,updated_at=? WHERE id=?",
            (updated_at, user_id),
        )
        return previous[f"{column}_storage_key"] if previous else None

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
        total_row = await self.db.fetch_one(f"SELECT COUNT(*) AS value FROM users{where}", tuple(params))
        rows = await self.db.fetch_all(
            f"SELECT * FROM users{where} ORDER BY created_at DESC LIMIT ? OFFSET ?",
            (*params, limit, offset),
        )
        return rows, int(total_row["value"])

    async def stats(self) -> dict:
        rows = await self.db.fetch_all("SELECT status, COUNT(*) AS value FROM users GROUP BY status")
        users = {row["status"]: int(row["value"]) for row in rows}
        trips = await self.db.fetch_one("SELECT COUNT(*) AS value FROM trips WHERE deleted_at IS NULL")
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
            tuple(values[key] for key in (
                "jti", "family_id", "user_id", "token_hash", "issued_at", "expires_at",
                "created_at",
            )),
        )

    async def get(self, jti: str) -> dict | None:
        return await self.db.fetch_one("SELECT * FROM refresh_tokens WHERE jti = ?", (jti,))

    async def rotate(self, old_jti: str, replacement: dict[str, Any], now: str) -> bool:
        results = await self.db.batch([
            (
                "UPDATE refresh_tokens SET revoked_at = ?, replaced_by = ? "
                "WHERE jti = ? AND revoked_at IS NULL",
                (now, replacement["jti"], old_jti),
            ),
            (
                "INSERT INTO refresh_tokens(jti,family_id,user_id,token_hash,issued_at,expires_at,"
                "created_at) SELECT ?,?,?,?,?,?,? WHERE EXISTS "
                "(SELECT 1 FROM refresh_tokens WHERE jti=? AND replaced_by=?)",
                (*tuple(replacement[key] for key in (
                    "jti", "family_id", "user_id", "token_hash", "issued_at", "expires_at",
                    "created_at",
                )), old_jti, replacement["jti"]),
            ),
        ])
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
            "UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, ?) WHERE jti = ?", (now, jti)
        )

    async def revoke_family(self, family_id: str, now: str) -> None:
        await self.db.execute(
            "UPDATE refresh_tokens SET revoked_at = COALESCE(revoked_at, ?) WHERE family_id = ?",
            (now, family_id),
        )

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
            "expires_at,sent_at,created_at) VALUES(?,?,?,?,0,?,?,?) "
            "ON CONFLICT(email) DO UPDATE SET name=excluded.name,"
            "password_hash=excluded.password_hash,code_hash=excluded.code_hash,attempts=0,"
            "expires_at=excluded.expires_at,sent_at=excluded.sent_at",
            tuple(
                values[key]
                for key in (
                    "email", "name", "password_hash", "code_hash", "expires_at", "sent_at",
                    "created_at",
                )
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
        await self.db.execute(
            "DELETE FROM pending_registrations WHERE email = ?", (email.lower(),)
        )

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
        row = await self.db.fetch_one(
            "INSERT INTO rate_limits(bucket,window_start,hits) VALUES(?,?,1) "
            "ON CONFLICT(bucket) DO UPDATE SET "
            "hits=CASE WHEN rate_limits.window_start=excluded.window_start "
            "THEN rate_limits.hits+1 ELSE 1 END,"
            "window_start=excluded.window_start "
            "RETURNING hits",
            (bucket, window_start),
        )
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
        body: TripCreateRequest | TripUpdateRequest, members: list[dict]
    ) -> tuple:
        joined_baits = ", ".join(body.baits)
        return (
            body.spot_name,
            body.fishing_mode,
            body.latitude,
            body.longitude,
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
                    TRIP_SELECT
                    + " WHERE t.user_id=? AND t.deleted_at IS NULL "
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
    ) -> list[dict]:
        """Page the shared feed, or one member's trips when `author_id` is given."""
        params: list[Any] = [viewer_id]
        author_clause = ""
        if author_id is not None:
            author_clause = " AND t.user_id=?"
            params.append(author_id)
        cursor_clause = ""
        if cursor:
            cursor_clause = " AND (t.started_at<? OR (t.started_at=? AND t.id<?))"
            params.extend((cursor[0], cursor[0], cursor[1]))
        params.append(limit + 1)
        rows = await self.db.fetch_all(
            TRIP_SELECT
            + f" WHERE {VISIBLE_TRIP}"
            + author_clause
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
                    "SELECT p.id,p.trip_id,p.content_type,p.byte_size,p.captured_at,"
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
                {"reaction": row["reaction"], "count": int(row["value"])}
                for row in results[2].rows
            ],
        }

    async def create_trip(self, body: TripCreateRequest, user_id: str) -> tuple[str, dict | None]:
        now = isoformat(utc_now())
        values = self._write_values(body, await self.resolve_members(body.participant_ids))
        result = await self.db.execute(
            "INSERT OR IGNORE INTO trips("
            "id,user_id,spot_name,fishing_mode,latitude,longitude,participants_json,"
            "participant_members_json,target_species_json,equipment,baits_json,initial_bait,"
            "current_bait,water_temperature,"
            "air_temperature_c,wind_speed_kph,air_pressure_hpa,weather_summary,"
            "weather_description,weather_source,weather_observed_at,catch_rating,catch_review,"
            "notes,started_at,finished_at,version,deleted_at,updated_at) "
            "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (str(body.id), user_id, *values, 1, None, now),
        )
        owner = await self.db.fetch_one("SELECT user_id,deleted_at FROM trips WHERE id=?", (str(body.id),))
        if not owner or owner["user_id"] != user_id or owner["deleted_at"] is not None:
            return "conflict", None
        trip = await self.get_trip(str(body.id), user_id)
        if result.rows_affected == 0 and trip is not None:
            # A client-generated ID makes an identical retry safe after a lost response. Silently
            # accepting different data would be data loss: the client would believe its edits were
            # saved even though the original representation remained canonical.
            if self._stored_write_values(trip) != values:
                return "mismatch", trip
        return ("created" if result.rows_affected == 1 else "existing"), trip

    async def update_trip(
        self, trip_id: str, body: TripUpdateRequest, user_id: str
    ) -> tuple[str, dict | None]:
        now = isoformat(utc_now())
        members = await self.resolve_members(body.participant_ids)
        results = await self.db.batch(
            [
                (
                    "UPDATE trips SET spot_name=?,fishing_mode=?,latitude=?,longitude=?,"
                    "participants_json=?,participant_members_json=?,target_species_json=?,"
                    "equipment=?,baits_json=?,initial_bait=?,"
                    "current_bait=?,water_temperature=?,air_temperature_c=?,wind_speed_kph=?,"
                    "air_pressure_hpa=?,weather_summary=?,weather_description=?,weather_source=?,"
                    "weather_observed_at=?,catch_rating=?,catch_review=?,notes=?,started_at=?,"
                    "finished_at=?,version=version+1,updated_at=? "
                    "WHERE id=? AND user_id=? AND deleted_at IS NULL AND version=?",
                    (*self._write_values(body, members), now, trip_id, user_id, body.version),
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
        current = journal_trip(results[1].rows[0]) if results[1].rows else None
        if results[0].rows_affected == 1:
            return "updated", current
        if current:
            return "conflict", current
        # The trip is readable by every member now, so "you do not own this" and "this does
        # not exist" are different answers. Collapsing both into 404 would tell a member
        # that a trip they can see on the feed is missing.
        return ("forbidden", None) if results[2].rows else ("not_found", None)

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
            return "conflict", {
                "version": int(summary["version"]),
                "photo_count": int(summary["photo_count"]),
            }, []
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
        captured_at: str,
    ) -> tuple[str, dict | None]:
        now = isoformat(utc_now())
        await self.db.execute(
            "INSERT INTO photos(id,user_id,trip_id,storage_key,content_type,byte_size,"
            "captured_at,version,deleted_at,updated_at) "
            "SELECT ?,?,?,?,?,?,?,1,NULL,? "
            "WHERE (SELECT COUNT(*) FROM photos WHERE trip_id=? AND user_id=? "
            "AND deleted_at IS NULL AND storage_key IS NOT NULL "
            "AND content_type IS NOT NULL AND byte_size IS NOT NULL) < ? "
            "ON CONFLICT(id) DO UPDATE SET "
            "storage_key=excluded.storage_key,content_type=excluded.content_type,"
            "byte_size=excluded.byte_size,captured_at=excluded.captured_at,"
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
                "conflict"
                if await self.photo_capacity_available(trip_id, user_id)
                else "limit"
            )
            return outcome, None
        if (
            row["user_id"] != user_id
            or row["trip_id"] != trip_id
            or row["deleted_at"] is not None
        ):
            return "conflict", None
        if not row["storage_key"] or row["content_type"] is None or row["byte_size"] is None:
            if row["storage_key"] == storage_key:
                # The attempt may already be canonical even though its response metadata is
                # unusable. Treat this as ambiguous so the caller preserves the object.
                raise RuntimeError("Persisted photo metadata is incomplete")
            outcome = (
                "conflict"
                if await self.photo_capacity_available(trip_id, user_id)
                else "limit"
            )
            return outcome, None
        outcome = "saved" if row["storage_key"] == storage_key else "existing"
        return outcome, journal_photo(row)


REACTIONS = ("like", "fish", "fire", "wow")
MAX_COMMENT_PAGE = 50
REPLY_PREVIEW_COUNT = 3

# A comment is identity-bearing public content, so it is visible on the same terms as a
# trip: suspending a member withdraws their contributions from every shared surface.
COMMENT_SELECT = """
SELECT c.id,c.trip_id,c.parent_id,c.user_id,""" + AUTHOR_COLUMNS + """,c.body,
    c.created_at,c.updated_at,
    (SELECT COUNT(*) FROM trip_comments r JOIN users ru ON ru.id=r.user_id
        WHERE r.parent_id=c.id AND ru.status='active') AS reply_count
FROM trip_comments c JOIN users u ON u.id=c.user_id
"""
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
        result = await self.db.execute(
            "INSERT INTO trip_reactions(trip_id,user_id,reaction,created_at,updated_at) "
            "SELECT ?,?,?,?,? WHERE EXISTS ("
            "  SELECT 1 FROM trips t JOIN users u ON u.id=t.user_id "
            f"  WHERE t.id=? AND {VISIBLE_TRIP}) "
            "ON CONFLICT(trip_id,user_id) DO UPDATE SET reaction=excluded.reaction,"
            "updated_at=excluded.updated_at",
            (trip_id, user_id, reaction, now, now, trip_id),
        )
        if result.rows_affected >= 1:
            return "saved"
        # Either the trip is not visible, or the upsert matched a row that already held
        # this exact value. Only the second case leaves a row behind to find.
        existing = await self.db.fetch_one(
            "SELECT 1 FROM trip_reactions WHERE trip_id=? AND user_id=?", (trip_id, user_id)
        )
        return "saved" if existing else "not_found"

    async def clear_reaction(self, trip_id: str, user_id: str) -> str:
        result = await self.db.execute(
            "DELETE FROM trip_reactions WHERE trip_id=? AND user_id=?", (trip_id, user_id)
        )
        if result.rows_affected >= 1:
            return "cleared"
        # Removing a reaction that is not there is a success: the requested end state
        # holds. Only an unreachable trip is worth reporting, so that check runs second.
        visible = await self.db.fetch_one(
            "SELECT 1 FROM trips t JOIN users u ON u.id=t.user_id "
            f"WHERE t.id=? AND {VISIBLE_TRIP}",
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
        await self.db.execute(
            "INSERT OR IGNORE INTO trip_comments(id,trip_id,user_id,parent_id,body,"
            "created_at,updated_at) SELECT ?,?,?,?,?,?,? WHERE EXISTS ("
            "  SELECT 1 FROM trips t JOIN users u ON u.id=t.user_id "
            f"  WHERE t.id=? AND {VISIBLE_TRIP}"
            ") AND (? IS NULL OR EXISTS ("
            "  SELECT 1 FROM trip_comments p WHERE p.id=? AND p.trip_id=? "
            "  AND p.parent_id IS NULL"
            "))",
            (
                comment_id, trip_id, user_id, parent_id, body, now, now,
                trip_id, parent_id, parent_id, trip_id,
            ),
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
