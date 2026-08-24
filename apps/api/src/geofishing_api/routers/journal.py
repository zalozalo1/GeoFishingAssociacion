import base64
import json
import logging
from datetime import datetime
from uuid import UUID, uuid4

from fastapi import APIRouter, File, Form, HTTPException, Query, UploadFile, status

from geofishing_api.dependencies import CurrentUser, ServicesDep
from geofishing_api.repositories import MAX_MEMBER_PAGE, MAX_PHOTOS_PER_TRIP
from geofishing_api.schemas.journal import (
    DeleteTripResponse,
    JournalOverviewResponse,
    MemberListResponse,
    TripCreateRequest,
    TripDetailResponse,
    TripListResponse,
    TripPointListResponse,
    TripResponse,
    TripUpdateRequest,
)
from geofishing_api.schemas.photos import PhotoResponse
from geofishing_api.time import isoformat, parse_datetime, utc_now

logger = logging.getLogger(__name__)
router = APIRouter(tags=["Journal"])
allowed_photo_types = {"image/jpeg", "image/png", "image/webp", "image/heic"}
# A trip's media can be a clip as well as a still. The two formats below are what a phone
# camera roll actually yields; anything else is re-encoded by the client before upload.
# `photos` stores both kinds -- `content_type` already tells them apart -- so a clip needs
# no new table, only its own byte ceiling, because one is worth many stills.
allowed_video_types = {"video/mp4", "video/quicktime"}
allowed_media_types = allowed_photo_types | allowed_video_types


def encode_cursor(trip: dict) -> str:
    payload = json.dumps([trip["started_at"], trip["id"]], separators=(",", ":"))
    return base64.urlsafe_b64encode(payload.encode()).decode().rstrip("=")


def decode_cursor(value: str | None) -> tuple[str, str] | None:
    if value is None:
        return None
    try:
        padding = "=" * (-len(value) % 4)
        decoded = json.loads(base64.b64decode(value + padding, altchars=b"-_", validate=True))
        if not isinstance(decoded, list) or len(decoded) != 2:
            raise ValueError
        started_at, trip_id = decoded
        if not isinstance(started_at, str) or not isinstance(trip_id, str):
            raise ValueError
        normalized_started_at = isoformat(parse_datetime(started_at))
        normalized_id = str(UUID(trip_id))
    except (ValueError, TypeError, json.JSONDecodeError):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Invalid trip cursor") from None
    return normalized_started_at, normalized_id


@router.get("/journal/overview", response_model=JournalOverviewResponse)
async def overview(user: CurrentUser, services: ServicesDep) -> JournalOverviewResponse:
    return JournalOverviewResponse.model_validate(await services.journal.overview(user["id"]))


@router.get("/members", response_model=MemberListResponse)
async def list_members(
    user: CurrentUser,
    services: ServicesDep,
    q: str = Query(default="", max_length=100),
    limit: int = Query(default=10, ge=1, le=MAX_MEMBER_PAGE),
) -> MemberListResponse:
    """Search active members so a trip can name the people it was fished with.

    Only the id and display name leave this endpoint: it exists to label a companion, not
    to expose the member list. The caller is filtered out because a trip's author is
    already recorded as its author.
    """
    return MemberListResponse.model_validate(
        {"items": await services.journal.search_members(user["id"], q, limit)}
    )


def resolve_author(author: str | None, user: dict) -> str | None:
    """Translate the feed's `author` filter into a user id, or None for everyone."""
    if author is None:
        return None
    if author == "me":
        return user["id"]
    try:
        return str(UUID(author))
    except ValueError:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST, "author must be 'me' or a member id"
        ) from None


@router.get("/trips", response_model=TripListResponse)
async def list_trips(
    user: CurrentUser,
    services: ServicesDep,
    limit: int = Query(default=20, ge=1, le=50),
    cursor: str | None = Query(default=None, max_length=1024),
    # The feed is shared by every active member. `author=me` narrows it back to the
    # caller's own trips, which is what the journal screen's "Mine" view requests.
    author: str | None = Query(default=None, max_length=64),
) -> TripListResponse:
    rows = await services.journal.list_trips(
        user["id"], resolve_author(author, user), limit, decode_cursor(cursor)
    )
    has_more = len(rows) > limit
    selected = rows[:limit]
    return TripListResponse(
        items=[TripResponse.model_validate(row) for row in selected],
        next_cursor=encode_cursor(selected[-1]) if has_more and selected else None,
    )


@router.get("/trips/points", response_model=TripPointListResponse)
async def trip_points(user: CurrentUser, services: ServicesDep) -> TripPointListResponse:
    return TripPointListResponse.model_validate(
        {"items": await services.journal.points(user["id"])}
    )


@router.get("/trips/{trip_id}", response_model=TripDetailResponse)
async def trip_details(
    trip_id: UUID, user: CurrentUser, services: ServicesDep
) -> TripDetailResponse:
    details = await services.journal.details(str(trip_id), user["id"])
    if details is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Trip not found")
    return TripDetailResponse.model_validate(details)


@router.post("/trips", response_model=TripResponse, status_code=status.HTTP_201_CREATED)
async def create_trip(
    body: TripCreateRequest, user: CurrentUser, services: ServicesDep
) -> TripResponse:
    outcome, trip = await services.journal.create_trip(body, user["id"])
    if outcome == "conflict" or trip is None:
        raise HTTPException(status.HTTP_409_CONFLICT, "Trip ID is already in use")
    if outcome == "mismatch":
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "Trip ID already exists with different data; reload it before editing",
        )
    return TripResponse.model_validate(trip)


@router.put("/trips/{trip_id}", response_model=TripResponse)
async def update_trip(
    trip_id: UUID,
    body: TripUpdateRequest,
    user: CurrentUser,
    services: ServicesDep,
) -> TripResponse:
    outcome, trip = await services.journal.update_trip(str(trip_id), body, user["id"])
    if outcome == "forbidden":
        raise HTTPException(
            status.HTTP_403_FORBIDDEN, "Only the trip owner can edit this trip"
        )
    if outcome == "not_found" or trip is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Trip not found")
    if outcome == "conflict":
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            f"Trip version conflict; current version is {trip['version']}",
        )
    return TripResponse.model_validate(trip)


@router.delete("/trips/{trip_id}", response_model=DeleteTripResponse)
async def delete_trip(
    trip_id: UUID,
    user: CurrentUser,
    services: ServicesDep,
    version: int = Query(ge=1),
    # Legacy data can legitimately exceed the new-upload cap; deletion must still be possible
    # when the client has observed that exact aggregate.
    photo_count: int = Query(ge=0),
) -> DeleteTripResponse:
    outcome, result, storage_keys = await services.journal.delete_trip(
        str(trip_id), user["id"], version, photo_count
    )
    if outcome == "forbidden":
        raise HTTPException(
            status.HTTP_403_FORBIDDEN, "Only the trip owner can delete this trip"
        )
    if outcome == "not_found" or result is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Trip not found")
    if outcome == "conflict":
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "Trip changed; reload before deleting "
            f"(current version {result['version']}, photo count {result['photo_count']})",
        )
    if storage_keys:
        try:
            await services.photos.delete_many(storage_keys)
        except Exception:
            # The authoritative database delete must not become ambiguous because optional
            # object cleanup failed. Operators can remove the resulting orphan later.
            logger.exception("Best-effort photo cleanup failed for trip %s", trip_id)
    return DeleteTripResponse.model_validate(result)


@router.put("/trips/{trip_id}/photos/{photo_id}", response_model=PhotoResponse)
async def put_photo(
    trip_id: UUID,
    photo_id: UUID,
    user: CurrentUser,
    services: ServicesDep,
    file: UploadFile = File(...),
    captured_at: datetime | None = Form(default=None),
) -> PhotoResponse:
    trip_id_text = str(trip_id)
    photo_id_text = str(photo_id)
    if not await services.journal.get_trip(trip_id_text, user["id"]):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Trip not found")

    existing = await services.journal.photo_by_id(photo_id_text)
    if existing:
        if (
            existing["user_id"] != user["id"]
            or existing["trip_id"] != trip_id_text
            or existing["deleted_at"] is not None
        ):
            raise HTTPException(status.HTTP_409_CONFLICT, "Photo ID is already in use")
        if (
            existing["storage_key"]
            and existing["content_type"] is not None
            and existing["byte_size"] is not None
        ):
            return PhotoResponse.model_validate(
                {
                    "id": existing["id"],
                    "trip_id": existing["trip_id"],
                    "content_type": existing["content_type"],
                    "byte_size": existing["byte_size"],
                    "captured_at": existing["captured_at"],
                    "version": existing["version"],
                    "updated_at": existing["updated_at"],
                }
            )
        if existing["storage_key"]:
            # Never overwrite an object whose metadata is incomplete. This should only be
            # reachable for manually modified legacy data and needs operator repair.
            raise HTTPException(status.HTTP_409_CONFLICT, "Photo content is already immutable")

    if captured_at is not None and captured_at.utcoffset() is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "captured_at needs a timezone")
    if not await services.journal.photo_capacity_available(trip_id_text, user["id"]):
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            f"Trip already has the maximum of {MAX_PHOTOS_PER_TRIP} photos",
        )

    content_type = (file.content_type or "application/octet-stream").split(";", 1)[0].lower()
    if content_type not in allowed_media_types:
        raise HTTPException(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, "Unsupported media format")
    # A clip gets its own ceiling. Reading the whole body is what the storage adapters take,
    # so the ceiling is also the memory this request costs the Worker: keep it deliberate.
    is_video = content_type in allowed_video_types
    max_bytes = (
        services.settings.max_video_bytes if is_video else services.settings.max_photo_bytes
    )
    body = await file.read(max_bytes + 1)
    if not body:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "Video must not be empty" if is_video else "Photo must not be empty",
        )
    if len(body) > max_bytes:
        raise HTTPException(
            status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            "Video is too large" if is_video else "Photo is too large",
        )

    # Every first-write attempt gets a private object. If two attempts overlap, the D1 loser
    # can delete its own object without risking the immutable winner's bytes.
    storage_key = f"users/{user['id']}/photos/{uuid4()}"
    await services.photos.put(storage_key, body, content_type)

    async def cleanup_attempt(reason: str) -> None:
        try:
            await services.photos.delete(storage_key)
        except Exception:
            logger.exception(
                "Best-effort cleanup failed for %s photo attempt %s", reason, photo_id
            )

    # An exception is an ambiguous persistence result: D1 may have committed before the adapter
    # failed. Keep the attempt object so a committed row can never point at deleted content.
    outcome, photo = await services.journal.save_photo(
        photo_id=photo_id_text,
        trip_id=trip_id_text,
        user_id=user["id"],
        storage_key=storage_key,
        content_type=content_type,
        byte_size=len(body),
        captured_at=isoformat(captured_at or utc_now()),
    )
    if outcome == "existing":
        await cleanup_attempt("losing concurrent")
    if outcome == "limit":
        await cleanup_attempt("over-limit")
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            f"Trip already has the maximum of {MAX_PHOTOS_PER_TRIP} photos",
        )
    if outcome == "conflict" or photo is None:
        await cleanup_attempt("rejected")
        raise HTTPException(status.HTTP_409_CONFLICT, "Photo ID is already in use")
    return PhotoResponse.model_validate(photo)
