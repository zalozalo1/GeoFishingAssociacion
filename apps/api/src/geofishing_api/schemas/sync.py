from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field, TypeAdapter, field_validator

from geofishing_api.enums import EventType
from geofishing_api.schemas.common import APIModel


class TripPayload(APIModel):
    kind: Literal["trip"]
    spot_name: str = Field(min_length=1, max_length=200)
    fishing_mode: Literal["shore", "boat"]
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    participants: list[str] = Field(default_factory=list, max_length=50)
    target_species: list[str] = Field(default_factory=list, max_length=100)
    equipment: str = Field(min_length=1, max_length=500)
    initial_bait: str = Field(min_length=1, max_length=200)
    current_bait: str = Field(min_length=1, max_length=200)
    water_temperature: float | None = Field(default=None, ge=-5, le=60)
    air_temperature_c: float | None = Field(default=None, ge=-100, le=70)
    wind_speed_kph: float | None = Field(default=None, ge=0, le=500)
    air_pressure_hpa: float | None = Field(default=None, ge=800, le=1100)
    weather_summary: str | None = Field(default=None, max_length=500)
    weather_description: str | None = Field(default=None, max_length=1000)
    weather_source: str | None = Field(default=None, max_length=200)
    weather_observed_at: datetime | None = None
    catch_rating: int | None = Field(default=None, ge=1, le=5, strict=True)
    catch_review: str | None = Field(default=None, max_length=2000)
    notes: str | None = Field(default=None, max_length=5000)
    started_at: datetime
    finished_at: datetime | None = None

    @field_validator("catch_review", "weather_description")
    @classmethod
    def normalize_optional_description(cls, value: str | None) -> str | None:
        if value is None:
            return None
        normalized = value.strip()
        return normalized or None


class EventPayload(APIModel):
    kind: Literal["event"]
    trip_id: UUID
    event_type: EventType
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    details: dict = Field(default_factory=dict)
    occurred_at: datetime


class CatchPayload(APIModel):
    kind: Literal["catch"]
    trip_id: UUID
    species: str = Field(min_length=1, max_length=200)
    weight_kg: float | None = Field(default=None, ge=0, le=1000)
    length_cm: float | None = Field(default=None, ge=0, le=2000)
    bait: str = Field(min_length=1, max_length=200)
    equipment: str = Field(min_length=1, max_length=500)
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    caught_at: datetime


class PhotoPayload(APIModel):
    kind: Literal["photo"]
    trip_id: UUID
    catch_id: UUID | None = None
    captured_at: datetime


EntityPayload = Annotated[
    TripPayload | EventPayload | CatchPayload | PhotoPayload, Field(discriminator="kind")
]
entity_payload_adapter = TypeAdapter(EntityPayload)


class SyncOperation(APIModel):
    operation_id: UUID
    entity_id: UUID
    version: int = Field(ge=1)
    deleted: bool = False
    changed_at: datetime
    payload: EntityPayload


class SyncRequest(APIModel):
    device_id: UUID
    pull_cursor: int = Field(default=0, ge=0)
    operations: list[SyncOperation] = Field(default_factory=list, max_length=500)
    pull_limit: int = Field(default=500, ge=1, le=1000)


class SyncAcknowledgement(APIModel):
    operation_id: UUID
    entity_id: UUID
    status: Literal["applied", "duplicate", "conflict"]
    server_version: int | None = None


class SyncChange(APIModel):
    change_id: int
    entity_id: UUID
    version: int
    deleted: bool
    changed_at: datetime
    payload: EntityPayload


class SyncResponse(APIModel):
    acknowledgements: list[SyncAcknowledgement]
    changes: list[SyncChange]
    next_cursor: int
    has_more: bool
