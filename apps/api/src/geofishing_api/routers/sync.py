import json
from uuid import UUID

from fastapi import APIRouter

from geofishing_api.dependencies import CurrentUser, ServicesDep
from geofishing_api.enums import EntityType
from geofishing_api.schemas.sync import (
    CatchPayload,
    EventPayload,
    PhotoPayload,
    SyncAcknowledgement,
    SyncChange,
    SyncRequest,
    SyncResponse,
    TripPayload,
)
from geofishing_api.time import parse_datetime

router = APIRouter(tags=["Offline synchronization"])


def payload_from_row(entity_type: EntityType, row: dict):
    if entity_type == EntityType.TRIP:
        return TripPayload(
            kind="trip", spot_name=row["spot_name"], fishing_mode=row["fishing_mode"],
            latitude=row["latitude"], longitude=row["longitude"],
            participants=json.loads(row["participants_json"]),
            target_species=json.loads(row["target_species_json"]), equipment=row["equipment"],
            initial_bait=row["initial_bait"], current_bait=row["current_bait"],
            water_temperature=row["water_temperature"],
            air_temperature_c=row["air_temperature_c"], wind_speed_kph=row["wind_speed_kph"],
            air_pressure_hpa=row["air_pressure_hpa"],
            weather_summary=row["weather_summary"],
            weather_description=row["weather_description"], weather_source=row["weather_source"],
            weather_observed_at=(
                parse_datetime(row["weather_observed_at"])
                if row["weather_observed_at"]
                else None
            ),
            catch_rating=row["catch_rating"], catch_review=row["catch_review"],
            notes=row["notes"],
            started_at=parse_datetime(row["started_at"]),
            finished_at=parse_datetime(row["finished_at"]) if row["finished_at"] else None,
        )
    if entity_type == EntityType.EVENT:
        return EventPayload(
            kind="event", trip_id=UUID(row["trip_id"]), event_type=row["event_type"],
            latitude=row["latitude"], longitude=row["longitude"],
            details=json.loads(row["payload_json"]), occurred_at=parse_datetime(row["occurred_at"]),
        )
    if entity_type == EntityType.CATCH:
        return CatchPayload(
            kind="catch", trip_id=UUID(row["trip_id"]), species=row["species"],
            weight_kg=row["weight_kg"], length_cm=row["length_cm"], bait=row["bait"],
            equipment=row["equipment"], latitude=row["latitude"], longitude=row["longitude"],
            caught_at=parse_datetime(row["caught_at"]),
        )
    return PhotoPayload(
        kind="photo", trip_id=UUID(row["trip_id"]),
        catch_id=UUID(row["catch_id"]) if row["catch_id"] else None,
        captured_at=parse_datetime(row["captured_at"]),
    )


@router.post("/sync", response_model=SyncResponse)
async def synchronize(body: SyncRequest, user: CurrentUser, services: ServicesDep) -> SyncResponse:
    acknowledgements: list[SyncAcknowledgement] = []
    for operation in body.operations:
        operation_id = str(operation.operation_id)
        entity_id = str(operation.entity_id)
        prior_operation = await services.sync.operation(user["id"], operation_id)
        if prior_operation:
            same_identity = (
                prior_operation["entity_type"] == operation.payload.kind
                and prior_operation["entity_id"] == entity_id
            )
            acknowledgements.append(SyncAcknowledgement(
                operation_id=operation.operation_id,
                entity_id=operation.entity_id,
                status="duplicate" if same_identity else "conflict",
                server_version=(
                    await services.sync.version(
                        EntityType(operation.payload.kind), entity_id, user["id"]
                    )
                    if same_identity
                    else None
                ),
            ))
            continue
        entity_type = EntityType(operation.payload.kind)
        owner = await services.sync.owner(entity_type, entity_id)
        if (owner is not None and owner != user["id"]) or not await services.sync.parent_owned(
            user["id"], operation.payload, allow_deleted=operation.deleted
        ):
            acknowledgements.append(SyncAcknowledgement(
                operation_id=operation.operation_id, entity_id=operation.entity_id,
                status="conflict", server_version=None,
            ))
            continue
        server_version = await services.sync.version(entity_type, entity_id, user["id"])
        if server_version is not None and operation.version <= server_version:
            # Stale writes are retained locally by clients and surfaced with the current version.
            # The entity may predate the caller's pull cursor, so clients must not assume it will
            # also be present in this response's change page.
            acknowledgements.append(SyncAcknowledgement(
                operation_id=operation.operation_id, entity_id=operation.entity_id,
                status="conflict", server_version=server_version,
            ))
            continue
        statements = services.sync.statements(
            user["id"], str(body.device_id), operation_id, entity_id, operation.version,
            operation.deleted, operation.changed_at, operation.payload,
        )
        results = await services.db.batch(statements)
        applied = results[1].rows_affected == 1
        acknowledgements.append(SyncAcknowledgement(
            operation_id=operation.operation_id, entity_id=operation.entity_id,
            status="applied" if applied else "conflict",
            server_version=(
                operation.version if applied
                else await services.sync.version(entity_type, entity_id, user["id"])
            ),
        ))

    raw_changes = await services.sync.changes(user["id"], body.pull_cursor, body.pull_limit)
    has_more = len(raw_changes) > body.pull_limit
    selected = raw_changes[: body.pull_limit]
    changes: list[SyncChange] = []
    for change in selected:
        entity_type = EntityType(change["entity_type"])
        row = await services.sync.entity(entity_type, change["entity_id"], user["id"])
        if row is None:
            continue
        changes.append(SyncChange(
            change_id=change["change_id"], entity_id=UUID(change["entity_id"]),
            version=row["version"], deleted=row["deleted_at"] is not None,
            changed_at=parse_datetime(row["updated_at"]), payload=payload_from_row(entity_type, row),
        ))
    next_cursor = selected[-1]["change_id"] if selected else body.pull_cursor
    return SyncResponse(
        acknowledgements=acknowledgements, changes=changes,
        next_cursor=next_cursor, has_more=has_more,
    )
