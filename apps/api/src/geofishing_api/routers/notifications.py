import base64
import json

from fastapi import APIRouter, HTTPException, Query, Response, status

from geofishing_api.dependencies import CurrentUser, ServicesDep
from geofishing_api.repositories import author_of
from geofishing_api.schemas.notifications import (
    NotificationListResponse,
    NotificationReadAllResponse,
    NotificationResponse,
    NotificationUnreadCountResponse,
)
from geofishing_api.time import isoformat, parse_datetime

router = APIRouter(prefix="/notifications", tags=["Notifications"])
MAX_NOTIFICATION_PAGE = 50


def encode_notification_cursor(item: dict) -> str:
    payload = json.dumps([item["updated_at"], item["id"]], separators=(",", ":"))
    return base64.urlsafe_b64encode(payload.encode()).decode().rstrip("=")


def decode_notification_cursor(value: str | None) -> tuple[str, int] | None:
    if value is None:
        return None
    try:
        padding = "=" * (-len(value) % 4)
        decoded = json.loads(base64.b64decode(value + padding, altchars=b"-_", validate=True))
        if (
            not isinstance(decoded, list)
            or len(decoded) != 2
            or not isinstance(decoded[0], str)
            or not isinstance(decoded[1], int)
            or decoded[1] < 1
        ):
            raise ValueError
        return isoformat(parse_datetime(decoded[0])), decoded[1]
    except (ValueError, TypeError, json.JSONDecodeError):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Invalid notification cursor") from None


def notification_response(row: dict) -> NotificationResponse:
    return NotificationResponse.model_validate(
        {
            "id": row["id"],
            "kind": row["kind"],
            "actor": author_of(row, row["user_id"]),
            "trip_id": row["trip_id"],
            "trip_spot_name": row["trip_spot_name"],
            "comment_id": row["comment_id"],
            "reaction": row["reaction"],
            "version": row["version"],
            "read_at": row["read_at"],
            "created_at": row["created_at"],
            "updated_at": row["updated_at"],
        }
    )


@router.get("", response_model=NotificationListResponse)
async def list_notifications(
    user: CurrentUser,
    services: ServicesDep,
    limit: int = Query(default=20, ge=1, le=MAX_NOTIFICATION_PAGE),
    cursor: str | None = Query(default=None, max_length=1024),
) -> NotificationListResponse:
    rows = await services.notifications.list(user["id"], limit, decode_notification_cursor(cursor))
    has_more = len(rows) > limit
    selected = rows[:limit]
    return NotificationListResponse(
        items=[notification_response(row) for row in selected],
        unread_count=await services.notifications.unread_count(user["id"]),
        next_cursor=(encode_notification_cursor(selected[-1]) if has_more and selected else None),
    )


@router.get("/unread-count", response_model=NotificationUnreadCountResponse)
async def unread_count(user: CurrentUser, services: ServicesDep) -> NotificationUnreadCountResponse:
    return NotificationUnreadCountResponse(
        unread_count=await services.notifications.unread_count(user["id"])
    )


@router.put("/{notification_id}/read", status_code=status.HTTP_204_NO_CONTENT)
async def mark_notification_read(
    notification_id: int, user: CurrentUser, services: ServicesDep
) -> Response:
    if not await services.notifications.mark_read(notification_id, user["id"]):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Notification not found")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/read-all", response_model=NotificationReadAllResponse)
async def mark_all_notifications_read(
    user: CurrentUser, services: ServicesDep
) -> NotificationReadAllResponse:
    updated = await services.notifications.mark_all_read(user["id"])
    return NotificationReadAllResponse(
        updated=updated,
        unread_count=await services.notifications.unread_count(user["id"]),
    )
