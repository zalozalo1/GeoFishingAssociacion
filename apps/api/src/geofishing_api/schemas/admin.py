from datetime import datetime
from uuid import UUID

from pydantic import Field, field_validator

from geofishing_api.enums import UserStatus
from geofishing_api.schemas.auth import UserResponse
from geofishing_api.schemas.common import APIModel


class AdminStats(APIModel):
    total_users: int
    pending_users: int
    active_users: int
    suspended_users: int
    rejected_users: int
    total_trips: int


class UserListResponse(APIModel):
    items: list[UserResponse]
    total: int
    limit: int
    offset: int


class UserStatusResponse(APIModel):
    user: UserResponse
    previous_status: UserStatus


class AdminSpotResponse(APIModel):
    id: UUID
    name: str
    latitude: float
    longitude: float
    version: int
    created_by_user_id: UUID | None
    merged_into_id: UUID | None
    created_at: datetime
    updated_at: datetime
    trip_count: int


class AdminSpotListResponse(APIModel):
    items: list[AdminSpotResponse]
    total: int
    limit: int
    offset: int


class AdminSpotUpdateRequest(APIModel):
    name: str = Field(min_length=1, max_length=200)
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    version: int = Field(ge=1)

    @field_validator("name")
    @classmethod
    def normalize_name(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("Value must not be blank")
        return normalized


class AdminSpotMergeRequest(APIModel):
    target_id: UUID
    source_version: int = Field(ge=1)
    target_version: int = Field(ge=1)


class AdminSpotMergeResponse(APIModel):
    source_id: UUID
    target: AdminSpotResponse
    moved_trip_count: int

