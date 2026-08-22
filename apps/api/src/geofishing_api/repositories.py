import json
from typing import Any

from geofishing_api.db.base import Database
from geofishing_api.enums import UserStatus
from geofishing_api.schemas.journal import TripCreateRequest, TripUpdateRequest
from geofishing_api.time import isoformat, utc_now

MAX_PHOTOS_PER_TRIP = 8

TRIP_SELECT = """
SELECT
    t.id,t.user_id,t.spot_name,t.fishing_mode,t.latitude,t.longitude,
    t.participants_json,t.target_species_json,t.equipment,t.initial_bait,t.current_bait,
    t.water_temperature,t.air_temperature_c,t.wind_speed_kph,t.air_pressure_hpa,
    t.weather_summary,t.weather_description,t.weather_source,t.weather_observed_at,
    t.catch_rating,t.catch_review,t.notes,t.started_at,t.finished_at,t.version,t.updated_at,
    (SELECT COUNT(*) FROM catches c
        WHERE c.trip_id=t.id AND c.user_id=t.user_id AND c.deleted_at IS NULL) AS catch_count,
    (SELECT COUNT(*) FROM trip_events e
        WHERE e.trip_id=t.id AND e.user_id=t.user_id AND e.deleted_at IS NULL
          AND e.event_type='bite') AS bite_count,
    (SELECT COUNT(*) FROM photos p
        WHERE p.trip_id=t.id AND p.user_id=t.user_id AND p.deleted_at IS NULL
          AND p.storage_key IS NOT NULL AND p.content_type IS NOT NULL
          AND p.byte_size IS NOT NULL) AS photo_count,
    (SELECT p.id FROM photos p
        WHERE p.trip_id=t.id AND p.user_id=t.user_id AND p.deleted_at IS NULL
          AND p.storage_key IS NOT NULL AND p.content_type IS NOT NULL
          AND p.byte_size IS NOT NULL
        ORDER BY p.captured_at DESC,p.id DESC LIMIT 1) AS cover_photo_id
FROM trips t
"""


def journal_trip(row: dict) -> dict:
    """Translate the canonical SQL representation into the public REST representation."""
    return {
        "id": row["id"],
        "user_id": row["user_id"],
        "spot_name": row["spot_name"],
        "fishing_mode": row["fishing_mode"],
        "latitude": row["latitude"],
        "longitude": row["longitude"],
        "participants": json.loads(row["participants_json"]),
        "target_species": json.loads(row["target_species_json"]),
        "equipment": row["equipment"],
        "initial_bait": row["initial_bait"],
        "current_bait": row["current_bait"],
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
        "catch_count": int(row.get("catch_count", 0) or 0),
        "bite_count": int(row.get("bite_count", 0) or 0),
        "photo_count": int(row.get("photo_count", 0) or 0),
        "cover_photo_id": row.get("cover_photo_id"),
    }


def journal_photo(row: dict) -> dict:
    return {
        "id": row["id"],
        "trip_id": row["trip_id"],
        "catch_id": row["catch_id"],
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
        catches = await self.db.fetch_one("SELECT COUNT(*) AS value FROM catches WHERE deleted_at IS NULL")
        return {
            "total_users": sum(users.values()),
            "pending_users": users.get("pending", 0),
            "active_users": users.get("active", 0),
            "suspended_users": users.get("suspended", 0),
            "rejected_users": users.get("rejected", 0),
            "total_trips": int(trips["value"]),
            "total_catches": int(catches["value"]),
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


class EmailVerificationRepository:
    """One live email-ownership challenge per account."""

    def __init__(self, db: Database) -> None:
        self.db = db

    async def upsert(self, values: dict[str, Any]) -> None:
        # A resend replaces the previous challenge outright, so the attempt counter
        # restarts and the superseded code stops being accepted.
        await self.db.execute(
            "INSERT INTO email_verifications(user_id,code_hash,attempts,expires_at,sent_at,"
            "created_at) VALUES(?,?,0,?,?,?) "
            "ON CONFLICT(user_id) DO UPDATE SET code_hash=excluded.code_hash,attempts=0,"
            "expires_at=excluded.expires_at,sent_at=excluded.sent_at",
            tuple(
                values[key]
                for key in ("user_id", "code_hash", "expires_at", "sent_at", "created_at")
            ),
        )

    async def get(self, user_id: str) -> dict | None:
        return await self.db.fetch_one(
            "SELECT * FROM email_verifications WHERE user_id = ?", (user_id,)
        )

    async def record_failed_attempt(self, user_id: str) -> None:
        await self.db.execute(
            "UPDATE email_verifications SET attempts = attempts + 1 WHERE user_id = ?",
            (user_id,),
        )

    async def delete(self, user_id: str) -> None:
        await self.db.execute("DELETE FROM email_verifications WHERE user_id = ?", (user_id,))

    async def consume(self, user_id: str, code_hash: str, now: str) -> bool:
        """Verify the account and retire the challenge in one round trip.

        The delete is guarded by the presented hash so two concurrent submissions of
        the same code cannot both count as the winning attempt.
        """
        results = await self.db.batch([
            (
                "DELETE FROM email_verifications WHERE user_id = ? AND code_hash = ?",
                (user_id, code_hash),
            ),
            (
                "UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?), "
                "updated_at = ? WHERE id = ? AND email_verified_at IS NULL",
                (now, now, user_id),
            ),
        ])
        return results[0].rows_affected == 1


class JournalRepository:
    """Bounded, ownership-scoped persistence for the backend-first journal API."""

    def __init__(self, db: Database) -> None:
        self.db = db

    @staticmethod
    def _write_values(body: TripCreateRequest | TripUpdateRequest) -> tuple:
        return (
            body.spot_name,
            body.fishing_mode,
            body.latitude,
            body.longitude,
            json.dumps(body.participants, separators=(",", ":")),
            json.dumps(body.target_species, separators=(",", ":")),
            body.equipment,
            body.initial_bait,
            body.current_bait,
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
        return (
            trip["spot_name"],
            trip["fishing_mode"],
            trip["latitude"],
            trip["longitude"],
            json.dumps(trip["participants"], separators=(",", ":")),
            json.dumps(trip["target_species"], separators=(",", ":")),
            trip["equipment"],
            trip["initial_bait"],
            trip["current_bait"],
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
                    "SELECT "
                    "(SELECT COUNT(*) FROM trips WHERE user_id=? AND deleted_at IS NULL) "
                    "AS total_trips,"
                    "(SELECT COUNT(*) FROM catches c JOIN trips t ON t.id=c.trip_id "
                    " WHERE c.user_id=? AND c.deleted_at IS NULL AND t.user_id=? "
                    " AND t.deleted_at IS NULL) AS total_catches",
                    (user_id, user_id, user_id),
                ),
                (
                    TRIP_SELECT
                    + " WHERE t.user_id=? AND t.deleted_at IS NULL "
                    "ORDER BY t.started_at DESC,t.id DESC LIMIT 1",
                    (user_id,),
                ),
            ]
        )
        counts = results[0].rows[0]
        return {
            "total_trips": int(counts["total_trips"]),
            "total_catches": int(counts["total_catches"]),
            "recent_trip": journal_trip(results[1].rows[0]) if results[1].rows else None,
        }

    async def list_trips(
        self,
        user_id: str,
        limit: int,
        cursor: tuple[str, str] | None,
    ) -> list[dict]:
        params: list[Any] = [user_id]
        cursor_clause = ""
        if cursor:
            cursor_clause = " AND (t.started_at<? OR (t.started_at=? AND t.id<?))"
            params.extend((cursor[0], cursor[0], cursor[1]))
        params.append(limit + 1)
        rows = await self.db.fetch_all(
            TRIP_SELECT
            + " WHERE t.user_id=? AND t.deleted_at IS NULL"
            + cursor_clause
            + " ORDER BY t.started_at DESC,t.id DESC LIMIT ?",
            tuple(params),
        )
        return [journal_trip(row) for row in rows]

    async def points(self, user_id: str) -> list[dict]:
        rows = await self.db.fetch_all(
            "SELECT t.id,t.spot_name,t.latitude,t.longitude,t.started_at,"
            "(SELECT COUNT(*) FROM catches c WHERE c.trip_id=t.id AND c.user_id=t.user_id "
            " AND c.deleted_at IS NULL) AS catch_count "
            "FROM trips t WHERE t.user_id=? AND t.deleted_at IS NULL "
            "ORDER BY t.started_at DESC,t.id DESC LIMIT 200",
            (user_id,),
        )
        return [
            {
                "id": row["id"],
                "spot_name": row["spot_name"],
                "latitude": row["latitude"],
                "longitude": row["longitude"],
                "started_at": row["started_at"],
                "catch_count": int(row["catch_count"]),
            }
            for row in rows
        ]

    async def get_trip(self, trip_id: str, user_id: str) -> dict | None:
        row = await self.db.fetch_one(
            TRIP_SELECT + " WHERE t.id=? AND t.user_id=? AND t.deleted_at IS NULL",
            (trip_id, user_id),
        )
        return journal_trip(row) if row else None

    async def details(self, trip_id: str, user_id: str) -> dict | None:
        results = await self.db.batch(
            [
                (
                    TRIP_SELECT + " WHERE t.id=? AND t.user_id=? AND t.deleted_at IS NULL",
                    (trip_id, user_id),
                ),
                (
                    "SELECT c.id,c.trip_id,c.species,c.weight_kg,c.length_cm,c.bait,c.equipment,"
                    "c.latitude,c.longitude,c.caught_at,c.version,c.updated_at "
                    "FROM catches c JOIN trips t ON t.id=c.trip_id "
                    "WHERE c.trip_id=? AND c.user_id=? AND c.deleted_at IS NULL "
                    "AND t.user_id=? AND t.deleted_at IS NULL "
                    "ORDER BY c.caught_at DESC,c.id DESC",
                    (trip_id, user_id, user_id),
                ),
                (
                    "SELECT e.id,e.trip_id,e.event_type,e.latitude,e.longitude,e.payload_json,"
                    "e.occurred_at,e.version,e.updated_at "
                    "FROM trip_events e JOIN trips t ON t.id=e.trip_id "
                    "WHERE e.trip_id=? AND e.user_id=? AND e.deleted_at IS NULL "
                    "AND t.user_id=? AND t.deleted_at IS NULL "
                    "ORDER BY e.occurred_at DESC,e.id DESC",
                    (trip_id, user_id, user_id),
                ),
                (
                    "SELECT p.id,p.trip_id,p.catch_id,p.content_type,p.byte_size,p.captured_at,"
                    "p.version,p.updated_at "
                    "FROM photos p JOIN trips t ON t.id=p.trip_id "
                    "WHERE p.trip_id=? AND p.user_id=? AND p.deleted_at IS NULL "
                    "AND p.storage_key IS NOT NULL AND p.content_type IS NOT NULL "
                    "AND p.byte_size IS NOT NULL AND t.user_id=? AND t.deleted_at IS NULL "
                    "ORDER BY p.captured_at DESC,p.id DESC",
                    (trip_id, user_id, user_id),
                ),
            ]
        )
        if not results[0].rows:
            return None
        catches = [dict(row) for row in results[1].rows]
        events = [
            {
                "id": row["id"],
                "trip_id": row["trip_id"],
                "event_type": row["event_type"],
                "latitude": row["latitude"],
                "longitude": row["longitude"],
                "details": json.loads(row["payload_json"]),
                "occurred_at": row["occurred_at"],
                "version": int(row["version"]),
                "updated_at": row["updated_at"],
            }
            for row in results[2].rows
        ]
        return {
            "trip": journal_trip(results[0].rows[0]),
            "catches": catches,
            "events": events,
            "photos": [journal_photo(row) for row in results[3].rows],
        }

    async def create_trip(self, body: TripCreateRequest, user_id: str) -> tuple[str, dict | None]:
        now = isoformat(utc_now())
        values = self._write_values(body)
        result = await self.db.execute(
            "INSERT OR IGNORE INTO trips("
            "id,user_id,spot_name,fishing_mode,latitude,longitude,participants_json,"
            "target_species_json,equipment,initial_bait,current_bait,water_temperature,"
            "air_temperature_c,wind_speed_kph,air_pressure_hpa,weather_summary,"
            "weather_description,weather_source,weather_observed_at,catch_rating,catch_review,"
            "notes,started_at,finished_at,version,deleted_at,updated_at) "
            "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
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
        results = await self.db.batch(
            [
                (
                    "UPDATE trips SET spot_name=?,fishing_mode=?,latitude=?,longitude=?,"
                    "participants_json=?,target_species_json=?,equipment=?,initial_bait=?,"
                    "current_bait=?,water_temperature=?,air_temperature_c=?,wind_speed_kph=?,"
                    "air_pressure_hpa=?,weather_summary=?,weather_description=?,weather_source=?,"
                    "weather_observed_at=?,catch_rating=?,catch_review=?,notes=?,started_at=?,"
                    "finished_at=?,version=version+1,updated_at=? "
                    "WHERE id=? AND user_id=? AND deleted_at IS NULL AND version=?",
                    (*self._write_values(body), now, trip_id, user_id, body.version),
                ),
                (
                    TRIP_SELECT + " WHERE t.id=? AND t.user_id=? AND t.deleted_at IS NULL",
                    (trip_id, user_id),
                ),
            ]
        )
        current = journal_trip(results[1].rows[0]) if results[1].rows else None
        if results[0].rows_affected == 1:
            return "updated", current
        return ("conflict", current) if current else ("not_found", None)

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
                    "(SELECT COUNT(*) FROM catches c WHERE c.trip_id=t.id "
                    "AND c.user_id=t.user_id AND c.deleted_at IS NULL) "
                    "AS catch_count,"
                    "(SELECT COUNT(*) FROM trip_events e WHERE e.trip_id=t.id "
                    "AND e.user_id=t.user_id AND e.deleted_at IS NULL) "
                    "AS event_count,"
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
            ]
        )
        if not results[0].rows:
            return "not_found", None, []
        summary = results[0].rows[0]
        # `rows_affected` counts cascaded rows as well as the trip itself: D1 reports
        # SQLite's total change count, so a trip with dependent photos/catches/events
        # reports 1 + len(dependents). Requiring exactly 1 rejected every trip that had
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
        response = {
            "trip_id": trip_id,
            "catch_count": int(summary["catch_count"]),
            "event_count": int(summary["event_count"]),
            "photo_count": int(summary["photo_count"]),
        }
        keys = [row["storage_key"] for row in results[1].rows if row.get("storage_key")]
        return "deleted", response, keys

    async def photo_parent_exists(
        self, trip_id: str, catch_id: str | None, user_id: str
    ) -> bool:
        trip = await self.db.fetch_one(
            "SELECT 1 FROM trips WHERE id=? AND user_id=? AND deleted_at IS NULL",
            (trip_id, user_id),
        )
        if not trip:
            return False
        if catch_id is None:
            return True
        catch = await self.db.fetch_one(
            "SELECT 1 FROM catches WHERE id=? AND trip_id=? AND user_id=? AND deleted_at IS NULL",
            (catch_id, trip_id, user_id),
        )
        return catch is not None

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
        catch_id: str | None,
        user_id: str,
        storage_key: str,
        content_type: str,
        byte_size: int,
        captured_at: str,
    ) -> tuple[str, dict | None]:
        now = isoformat(utc_now())
        await self.db.execute(
            "INSERT INTO photos(id,user_id,trip_id,catch_id,storage_key,content_type,byte_size,"
            "captured_at,version,deleted_at,updated_at) "
            "SELECT ?,?,?,?,?,?,?,?,1,NULL,? "
            "WHERE (SELECT COUNT(*) FROM photos WHERE trip_id=? AND user_id=? "
            "AND deleted_at IS NULL AND storage_key IS NOT NULL "
            "AND content_type IS NOT NULL AND byte_size IS NOT NULL) < ? "
            "ON CONFLICT(id) DO UPDATE SET catch_id=excluded.catch_id,"
            "storage_key=excluded.storage_key,content_type=excluded.content_type,"
            "byte_size=excluded.byte_size,captured_at=excluded.captured_at,"
            "updated_at=excluded.updated_at "
            "WHERE photos.user_id=excluded.user_id AND photos.trip_id=excluded.trip_id "
            "AND photos.deleted_at IS NULL AND photos.storage_key IS NULL",
            (
                photo_id,
                user_id,
                trip_id,
                catch_id,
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
