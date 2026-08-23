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


class Reaction(StrEnum):
    """The fixed reaction set. Adding a member requires the matching CHECK migration."""

    LIKE = "like"
    FISH = "fish"
    FIRE = "fire"
    WOW = "wow"
