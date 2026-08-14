from geofishing_api.schemas.admin import AdminStats, UserListResponse, UserStatusResponse
from geofishing_api.schemas.auth import (
    LoginRequest,
    LogoutRequest,
    RefreshRequest,
    RegisterRequest,
    RegistrationResponse,
    TokenPair,
    UserResponse,
)
from geofishing_api.schemas.common import MessageResponse
from geofishing_api.schemas.photos import PhotoResponse
from geofishing_api.schemas.sync import SyncRequest, SyncResponse

__all__ = [
    "AdminStats",
    "LoginRequest",
    "LogoutRequest",
    "MessageResponse",
    "PhotoResponse",
    "RefreshRequest",
    "RegisterRequest",
    "RegistrationResponse",
    "SyncRequest",
    "SyncResponse",
    "TokenPair",
    "UserListResponse",
    "UserResponse",
    "UserStatusResponse",
]
