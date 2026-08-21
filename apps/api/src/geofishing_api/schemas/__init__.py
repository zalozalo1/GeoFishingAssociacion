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
from geofishing_api.schemas.journal import (
    CatchResponse,
    DeleteTripResponse,
    EventResponse,
    JournalOverviewResponse,
    TripCreateRequest,
    TripDetailResponse,
    TripListResponse,
    TripPointListResponse,
    TripPointResponse,
    TripResponse,
    TripUpdateRequest,
)
from geofishing_api.schemas.photos import PhotoResponse

__all__ = [
    "AdminStats",
    "CatchResponse",
    "DeleteTripResponse",
    "EventResponse",
    "JournalOverviewResponse",
    "LoginRequest",
    "LogoutRequest",
    "MessageResponse",
    "PhotoResponse",
    "RefreshRequest",
    "RegisterRequest",
    "RegistrationResponse",
    "TokenPair",
    "TripCreateRequest",
    "TripDetailResponse",
    "TripListResponse",
    "TripPointListResponse",
    "TripPointResponse",
    "TripResponse",
    "TripUpdateRequest",
    "UserListResponse",
    "UserResponse",
    "UserStatusResponse",
]
