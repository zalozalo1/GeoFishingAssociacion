import json
from datetime import datetime
from typing import Any

from geofishing_api.db.base import Database
from geofishing_api.enums import EntityType, UserStatus
from geofishing_api.schemas.sync import (
    CatchPayload,
    EntityPayload,
    EventPayload,
    PhotoPayload,
    TripPayload,
)
from geofishing_api.time import isoformat


class UserRepository:
    def __init__(self, db: Database) -> None:
        self.db = db

    async def create(self, values: dict[str, Any]) -> dict:
        await self.db.execute(
            "INSERT INTO users(id,name,email,password_hash,status,role,created_at,updated_at) "
            "VALUES(?,?,?,?,?,?,?,?)",
            (
                values["id"], values["name"], values["email"], values["password_hash"],
                values["status"], values["role"], values["created_at"], values["updated_at"],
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
            "INSERT INTO refresh_tokens(jti,family_id,user_id,token_hash,expires_at,created_at) "
            "VALUES(?,?,?,?,?,?)",
            tuple(values[key] for key in (
                "jti", "family_id", "user_id", "token_hash", "expires_at", "created_at"
            )),
        )

    async def get(self, jti: str) -> dict | None:
        return await self.db.fetch_one("SELECT * FROM refresh_tokens WHERE jti = ?", (jti,))

    async def rotate(self, old_jti: str, replacement: dict[str, Any], now: str) -> bool:
        current = await self.get(old_jti)
        if not current or current["revoked_at"]:
            return False
        results = await self.db.batch([
            (
                "UPDATE refresh_tokens SET revoked_at = ?, replaced_by = ? "
                "WHERE jti = ? AND revoked_at IS NULL",
                (now, replacement["jti"], old_jti),
            ),
            (
                "INSERT INTO refresh_tokens(jti,family_id,user_id,token_hash,expires_at,created_at) "
                "SELECT ?,?,?,?,?,? WHERE EXISTS "
                "(SELECT 1 FROM refresh_tokens WHERE jti=? AND replaced_by=?)",
                (*tuple(replacement[key] for key in (
                    "jti", "family_id", "user_id", "token_hash", "expires_at", "created_at"
                )), old_jti, replacement["jti"]),
            ),
        ])
        return results[0].rows_affected == 1 and results[1].rows_affected == 1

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


class SyncRepository:
    tables = {
        EntityType.TRIP: "trips",
        EntityType.EVENT: "trip_events",
        EntityType.CATCH: "catches",
        EntityType.PHOTO: "photos",
    }

    def __init__(self, db: Database) -> None:
        self.db = db

    async def operation(self, user_id: str, operation_id: str) -> dict | None:
        return await self.db.fetch_one(
            "SELECT entity_type,entity_id FROM sync_operations "
            "WHERE user_id=? AND operation_id=?",
            (user_id, operation_id),
        )

    async def version(self, entity_type: EntityType, entity_id: str, user_id: str) -> int | None:
        row = await self.db.fetch_one(
            f"SELECT version FROM {self.tables[entity_type]} WHERE id=? AND user_id=?",
            (entity_id, user_id),
        )
        return int(row["version"]) if row else None

    async def owner(self, entity_type: EntityType, entity_id: str) -> str | None:
        row = await self.db.fetch_one(
            f"SELECT user_id FROM {self.tables[entity_type]} WHERE id=?", (entity_id,)
        )
        return row["user_id"] if row else None

    async def parent_owned(
        self, user_id: str, payload: EntityPayload, *, allow_deleted: bool = False
    ) -> bool:
        trip_id = getattr(payload, "trip_id", None)
        if trip_id is not None:
            live_clause = "" if allow_deleted else " AND deleted_at IS NULL"
            row = await self.db.fetch_one(
                f"SELECT 1 FROM trips WHERE id=? AND user_id=?{live_clause}",
                (str(trip_id), user_id),
            )
            if not row:
                return False
        catch_id = getattr(payload, "catch_id", None)
        if catch_id is not None:
            live_clause = "" if allow_deleted else " AND deleted_at IS NULL"
            row = await self.db.fetch_one(
                "SELECT trip_id FROM catches "
                f"WHERE id=? AND user_id=?{live_clause}",
                (str(catch_id), user_id),
            )
            if not row:
                return False
            if trip_id is not None and row["trip_id"] != str(trip_id):
                return False
        return True

    def statements(
        self,
        user_id: str,
        device_id: str,
        operation_id: str,
        entity_id: str,
        version: int,
        deleted: bool,
        changed_at: datetime,
        payload: EntityPayload,
    ) -> list[tuple[str, tuple]]:
        entity_type = EntityType(payload.kind)
        changed = isoformat(changed_at)
        deleted_at = changed if deleted else None
        if isinstance(payload, TripPayload):
            sql = (
                "INSERT INTO trips(id,user_id,spot_name,fishing_mode,latitude,longitude,participants_json,"
                "target_species_json,equipment,initial_bait,current_bait,water_temperature,air_temperature_c,"
                "wind_speed_kph,notes,started_at,"
                "finished_at,air_pressure_hpa,weather_summary,weather_description,weather_source,weather_observed_at,catch_rating,"
                "catch_review,version,deleted_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) "
                "ON CONFLICT(id) DO UPDATE SET spot_name=excluded.spot_name,fishing_mode=excluded.fishing_mode,"
                "latitude=excluded.latitude,longitude=excluded.longitude,participants_json=excluded.participants_json,"
                "target_species_json=excluded.target_species_json,equipment=excluded.equipment,"
                "initial_bait=excluded.initial_bait,current_bait=excluded.current_bait,"
                "water_temperature=excluded.water_temperature,air_temperature_c=excluded.air_temperature_c,"
                "wind_speed_kph=excluded.wind_speed_kph,notes=excluded.notes,started_at=excluded.started_at,"
                "finished_at=excluded.finished_at,air_pressure_hpa=excluded.air_pressure_hpa,"
                "weather_summary=excluded.weather_summary,weather_description=excluded.weather_description,"
                "weather_source=excluded.weather_source,"
                "weather_observed_at=excluded.weather_observed_at,catch_rating=excluded.catch_rating,"
                "catch_review=excluded.catch_review,version=excluded.version,"
                "deleted_at=excluded.deleted_at,"
                "updated_at=excluded.updated_at WHERE excluded.user_id=trips.user_id AND excluded.version>trips.version"
            )
            params = (
                entity_id, user_id, payload.spot_name, payload.fishing_mode, payload.latitude,
                payload.longitude, json.dumps(payload.participants), json.dumps(payload.target_species),
                payload.equipment, payload.initial_bait, payload.current_bait, payload.water_temperature,
                payload.air_temperature_c, payload.wind_speed_kph, payload.notes,
                isoformat(payload.started_at),
                isoformat(payload.finished_at) if payload.finished_at else None,
                payload.air_pressure_hpa, payload.weather_summary, payload.weather_description,
                payload.weather_source,
                isoformat(payload.weather_observed_at) if payload.weather_observed_at else None,
                payload.catch_rating, payload.catch_review, version, deleted_at, changed,
            )
        elif isinstance(payload, EventPayload):
            sql = (
                "INSERT INTO trip_events(id,trip_id,user_id,event_type,latitude,longitude,payload_json,"
                "occurred_at,version,deleted_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?) "
                "ON CONFLICT(id) DO UPDATE SET event_type=excluded.event_type,latitude=excluded.latitude,"
                "longitude=excluded.longitude,payload_json=excluded.payload_json,occurred_at=excluded.occurred_at,"
                "version=excluded.version,deleted_at=excluded.deleted_at,updated_at=excluded.updated_at "
                "WHERE excluded.user_id=trip_events.user_id AND excluded.version>trip_events.version"
            )
            params = (
                entity_id, str(payload.trip_id), user_id, payload.event_type.value, payload.latitude,
                payload.longitude, json.dumps(payload.details), isoformat(payload.occurred_at), version,
                deleted_at, changed,
            )
        elif isinstance(payload, CatchPayload):
            sql = (
                "INSERT INTO catches(id,trip_id,user_id,species,weight_kg,length_cm,bait,equipment,latitude,"
                "longitude,caught_at,version,deleted_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?) "
                "ON CONFLICT(id) DO UPDATE SET species=excluded.species,weight_kg=excluded.weight_kg,"
                "length_cm=excluded.length_cm,bait=excluded.bait,equipment=excluded.equipment,"
                "latitude=excluded.latitude,longitude=excluded.longitude,caught_at=excluded.caught_at,"
                "version=excluded.version,deleted_at=excluded.deleted_at,updated_at=excluded.updated_at "
                "WHERE excluded.user_id=catches.user_id AND excluded.version>catches.version"
            )
            params = (
                entity_id, str(payload.trip_id), user_id, payload.species, payload.weight_kg,
                payload.length_cm, payload.bait, payload.equipment, payload.latitude, payload.longitude,
                isoformat(payload.caught_at), version, deleted_at, changed,
            )
        else:
            assert isinstance(payload, PhotoPayload)
            sql = (
                "INSERT INTO photos(id,user_id,trip_id,catch_id,storage_key,content_type,byte_size,captured_at,"
                "version,deleted_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET "
                "trip_id=excluded.trip_id,catch_id=excluded.catch_id,captured_at=excluded.captured_at,"
                "version=excluded.version,deleted_at=excluded.deleted_at,updated_at=excluded.updated_at "
                "WHERE excluded.user_id=photos.user_id AND excluded.version>photos.version"
            )
            params = (
                entity_id, user_id, str(payload.trip_id),
                str(payload.catch_id) if payload.catch_id else None, None,
                None, None, isoformat(payload.captured_at), version,
                deleted_at, changed,
            )
        applied_predicate = (
            f"EXISTS (SELECT 1 FROM {self.tables[entity_type]} "
            "WHERE id=? AND user_id=? AND version=? AND updated_at=?)"
        )
        applied_params = (entity_id, user_id, version, changed)
        return [
            (sql, params),
            (
                "INSERT INTO sync_operations(user_id,operation_id,device_id,entity_type,entity_id,applied_at) "
                f"SELECT ?,?,?,?,?,? WHERE {applied_predicate}",
                (
                    user_id, operation_id, device_id, entity_type.value, entity_id, changed,
                    *applied_params,
                ),
            ),
            (
                "INSERT INTO sync_changes(user_id,entity_type,entity_id,changed_at) "
                f"SELECT ?,?,?,? WHERE {applied_predicate}",
                (user_id, entity_type.value, entity_id, changed, *applied_params),
            ),
        ]

    async def changes(self, user_id: str, cursor: int, limit: int) -> list[dict]:
        return await self.db.fetch_all(
            "SELECT change_id,entity_type,entity_id,changed_at FROM sync_changes "
            "WHERE user_id=? AND change_id>? ORDER BY change_id LIMIT ?",
            (user_id, cursor, limit + 1),
        )

    async def entity(self, entity_type: EntityType, entity_id: str, user_id: str) -> dict | None:
        return await self.db.fetch_one(
            f"SELECT * FROM {self.tables[entity_type]} WHERE id=? AND user_id=?", (entity_id, user_id)
        )
