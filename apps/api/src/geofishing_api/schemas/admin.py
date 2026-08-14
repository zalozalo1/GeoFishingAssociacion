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
    total_catches: int


class UserListResponse(APIModel):
    items: list[UserResponse]
    total: int
    limit: int
    offset: int


class UserStatusResponse(APIModel):
    user: UserResponse
    previous_status: UserStatus

