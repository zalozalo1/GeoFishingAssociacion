from enum import StrEnum


class UserStatus(StrEnum):
    PENDING = "pending"
    ACTIVE = "active"
    SUSPENDED = "suspended"
    REJECTED = "rejected"


class UserRole(StrEnum):
    USER = "user"
    ADMIN = "admin"


class EntityType(StrEnum):
    TRIP = "trip"
    EVENT = "event"
    CATCH = "catch"
    PHOTO = "photo"


class EventType(StrEnum):
    BITE = "bite"
    BAIT_CHANGE = "bait_change"
    NOTE = "note"

