from datetime import datetime
from typing import Literal
from uuid import UUID

from pydantic import Field, field_validator, model_validator

from geofishing_api.enums import Reaction
from geofishing_api.schemas.common import APIModel
from geofishing_api.schemas.photos import PhotoResponse


class TripFields(APIModel):
    spot_name: str = Field(min_length=1, max_length=200)
    fishing_mode: Literal["shore", "boat"]
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    participants: list[str] = Field(default_factory=list, max_length=50)
    target_species: list[str] = Field(default_factory=list, max_length=100)
    equipment: str = Field(min_length=1, max_length=500)
    bait: str = Field(min_length=1, max_length=200)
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
    # A trip is logged after it has been fished, so an end time is part of writing one. The
    # optional `finished_at` was the live-session marker for "still on the water"; the write
    # models require it, and only `TripResponse` stays permissive, for rows written then.
    finished_at: datetime

    @field_validator("spot_name", "equipment", "bait", mode="after")
    @classmethod
    def normalize_required_text(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("Value must not be blank")
        return normalized

    @field_validator(
        "weather_summary",
        "weather_description",
        "weather_source",
        "catch_review",
        "notes",
        mode="after",
    )
    @classmethod
    def normalize_optional_text(cls, value: str | None) -> str | None:
        if value is None:
            return None
        normalized = value.strip()
        return normalized or None

    @field_validator("participants")
    @classmethod
    def normalize_participants(cls, values: list[str]) -> list[str]:
        normalized = [value.strip() for value in values if value.strip()]
        if any(len(value) > 100 for value in normalized):
            raise ValueError("Each participant must be at most 100 characters")
        return normalized

    @field_validator("target_species")
    @classmethod
    def normalize_target_species(cls, values: list[str]) -> list[str]:
        normalized = [value.strip() for value in values if value.strip()]
        if any(len(value) > 200 for value in normalized):
            raise ValueError("Each target species must be at most 200 characters")
        return normalized

    @field_validator("started_at", "finished_at", "weather_observed_at")
    @classmethod
    def require_timezone(cls, value: datetime | None) -> datetime | None:
        if value is not None and value.utcoffset() is None:
            raise ValueError("Datetime values must include a timezone")
        return value

    @model_validator(mode="after")
    def validate_trip_times(self) -> "TripFields":
        if self.finished_at is not None and self.finished_at < self.started_at:
            raise ValueError("finished_at must be on or after started_at")
        return self


class TripCreateRequest(TripFields):
    id: UUID


class TripUpdateRequest(TripFields):
    version: int = Field(ge=1)


class AuthorResponse(APIModel):
    """The public identity attached to shared journal content."""

    id: UUID
    name: str


class TripResponse(TripFields):
    # Trips written by the retired live-session flow can still carry no end time. Reads stay
    # permissive so historic rows remain readable; writing one back fills the gap.
    finished_at: datetime | None = None
    id: UUID
    user_id: UUID
    author: AuthorResponse
    version: int
    updated_at: datetime
    photo_count: int
    cover_photo_id: UUID | None
    reaction_count: int
    comment_count: int
    viewer_reaction: Reaction | None


class TripListResponse(APIModel):
    items: list[TripResponse]
    next_cursor: str | None


class TripPointResponse(APIModel):
    id: UUID
    author: AuthorResponse
    spot_name: str
    latitude: float
    longitude: float
    started_at: datetime
    is_own: bool


class TripPointListResponse(APIModel):
    items: list[TripPointResponse]


class ReactionCountResponse(APIModel):
    reaction: Reaction
    count: int


class TripDetailResponse(APIModel):
    trip: TripResponse
    photos: list[PhotoResponse]
    reaction_summary: list[ReactionCountResponse]


class JournalOverviewResponse(APIModel):
    total_trips: int
    recent_trip: TripResponse | None


class DeleteTripResponse(APIModel):
    trip_id: UUID
