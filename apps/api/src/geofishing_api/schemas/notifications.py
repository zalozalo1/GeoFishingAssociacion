from datetime import datetime
from typing import Literal

from geofishing_api.enums import Reaction
from geofishing_api.schemas.common import APIModel
from geofishing_api.schemas.journal import AuthorResponse

NotificationKind = Literal["trip_reaction", "trip_comment", "comment_reply"]


class NotificationResponse(APIModel):
    id: int
    kind: NotificationKind
    actor: AuthorResponse
    trip_id: str
    trip_spot_name: str
    comment_id: str | None
    reaction: Reaction | None
    version: int
    read_at: datetime | None
    created_at: datetime
    updated_at: datetime


class NotificationListResponse(APIModel):
    items: list[NotificationResponse]
    unread_count: int
    next_cursor: str | None


class NotificationUnreadCountResponse(APIModel):
    unread_count: int


class NotificationReadAllResponse(APIModel):
    updated: int
    unread_count: int
