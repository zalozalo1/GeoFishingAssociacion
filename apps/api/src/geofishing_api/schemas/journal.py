from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from pydantic import Field, computed_field, field_validator, model_validator

from geofishing_api.enums import Reaction
from geofishing_api.schemas.common import APIModel
from geofishing_api.schemas.photos import PhotoResponse

MAX_BAITS = 8
MAX_BAIT_LENGTH = 100
MAX_PARTICIPANT_MEMBERS = 10


def _deduplicate(values: list[str]) -> list[str]:
    """Keep the first spelling of each value, comparing case-insensitively."""
    seen: set[str] = set()
    kept: list[str] = []
    for value in values:
        key = value.casefold()
        if key in seen:
            continue
        seen.add(key)
        kept.append(value)
    return kept


class TripFields(APIModel):
    spot_name: str = Field(min_length=1, max_length=200)
    # Both values are supplied when the member explicitly reuses a canonical spot. Their
    # absence means "create a distinct spot" for a create, or lets the update path apply
    # the legacy unchanged-snapshot compatibility rule.
    spot_id: UUID | None = None
    spot_version: int | None = Field(default=None, ge=1)
    fishing_mode: Literal["shore", "boat"]
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    participants: list[str] = Field(default_factory=list, max_length=50)
    # Members tagged from the directory. Names are never taken from the request: the write
    # path resolves each id against `users` and stores the canonical name alongside it.
    participant_ids: list[UUID] = Field(
        default_factory=list, max_length=MAX_PARTICIPANT_MEMBERS
    )
    target_species: list[str] = Field(default_factory=list, max_length=100)
    equipment: str = Field(min_length=1, max_length=500)
    baits: list[str] = Field(min_length=1, max_length=MAX_BAITS)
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

    @model_validator(mode="before")
    @classmethod
    def accept_legacy_single_bait(cls, data: Any) -> Any:
        """Read a pre-multi-bait `bait` string as a one-item list.

        `APIModel` forbids unknown fields, so an installed client still writing the retired
        singular key would otherwise be answered 422 rather than understood.
        """
        if not isinstance(data, dict) or "bait" not in data:
            return data
        remaining = {key: value for key, value in data.items() if key != "bait"}
        legacy = data["bait"]
        if remaining.get("baits") is None and isinstance(legacy, str):
            remaining["baits"] = [part for part in legacy.split(",") if part.strip()] or [legacy]
        return remaining

    @field_validator("spot_name", "equipment", mode="after")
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

    @field_validator("baits")
    @classmethod
    def normalize_baits(cls, values: list[str]) -> list[str]:
        normalized = _deduplicate([value.strip() for value in values if value.strip()])
        if not normalized:
            raise ValueError("Choose at least one bait")
        if any(len(value) > MAX_BAIT_LENGTH for value in normalized):
            raise ValueError(f"Each bait must be at most {MAX_BAIT_LENGTH} characters")
        return normalized

    @field_validator("participants")
    @classmethod
    def normalize_participants(cls, values: list[str]) -> list[str]:
        normalized = _deduplicate([value.strip() for value in values if value.strip()])
        if any(len(value) > 100 for value in normalized):
            raise ValueError("Each participant must be at most 100 characters")
        return normalized

    @field_validator("participant_ids")
    @classmethod
    def normalize_participant_ids(cls, values: list[UUID]) -> list[UUID]:
        seen: set[UUID] = set()
        kept: list[UUID] = []
        for value in values:
            if value in seen:
                continue
            seen.add(value)
            kept.append(value)
        return kept

    @field_validator("target_species")
    @classmethod
    def normalize_target_species(cls, values: list[str]) -> list[str]:
        normalized = _deduplicate([value.strip() for value in values if value.strip()])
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
        if (self.spot_id is None) != (self.spot_version is None):
            raise ValueError("spot_id and spot_version must be supplied together")
        return self


class TripCreateRequest(TripFields):
    id: UUID


class TripUpdateRequest(TripFields):
    version: int = Field(ge=1)


class AuthorResponse(APIModel):
    """The public identity attached to shared journal content.

    The picture fields are absent for a companion tagged on a trip: that list is a stored
    name snapshot, so it carries no live pointer and those chips render initials. Every
    author read from `users` supplies both, and `avatar_version` is what the client caches
    the image under, so replacing a picture invalidates it without changing its id.
    """

    id: UUID
    name: str
    avatar_media_id: UUID | None = None
    avatar_version: datetime | None = None


class MemberListResponse(APIModel):
    """The member directory the trip form's companion picker searches."""

    items: list[AuthorResponse]


class SpotResponse(APIModel):
    id: UUID
    name: str
    latitude: float
    longitude: float
    version: int


class SpotSummaryResponse(SpotResponse):
    trip_count: int
    latest_trip_at: datetime


class NearbySpotResponse(SpotSummaryResponse):
    distance_m: int


class NearbySpotListResponse(APIModel):
    items: list[NearbySpotResponse]


class SpotPointResponse(SpotSummaryResponse):
    pass


class SpotPointListResponse(APIModel):
    items: list[SpotPointResponse]
    truncated: bool = False


class TripResponse(TripFields):
    # Trips written by the retired live-session flow can still carry no end time. Reads stay
    # permissive so historic rows remain readable; writing one back fills the gap.
    finished_at: datetime | None = None
    id: UUID
    user_id: UUID
    author: AuthorResponse
    # The tagged members with the name each carried when the trip was written.
    # `participant_ids` holds the same ids; this adds the labels a reader needs to render
    # the trip without a second request.
    participant_members: list[AuthorResponse] = Field(default_factory=list)
    version: int
    updated_at: datetime
    photo_count: int
    gallery_media_count: int
    cover_photo_id: UUID | None
    cover_content_type: str | None = None
    reaction_count: int
    comment_count: int
    viewer_reaction: Reaction | None
    # Current canonical metadata. The top-level name and coordinates above remain the
    # immutable trip snapshot and are intentionally not rewritten by administrator edits.
    spot: SpotResponse | None = None

    @computed_field  # type: ignore[prop-decorator]
    @property
    def bait(self) -> str:
        """The retired single-bait spelling, kept so an older client still renders a trip."""
        return ", ".join(self.baits)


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
    """One map viewport's worth of spots.

    `truncated` says the requested window holds more spots than the cap returned. The rows
    that came back are still the most recent ones, so a client can draw them and invite the
    member to zoom in rather than treat a busy region as a complete answer.
    """

    items: list[TripPointResponse]
    truncated: bool = False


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
