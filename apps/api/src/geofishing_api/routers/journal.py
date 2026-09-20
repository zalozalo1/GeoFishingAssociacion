import base64
import json
from datetime import datetime
from uuid import UUID, uuid4

from fastapi import APIRouter, File, Form, HTTPException, Query, UploadFile, status
from fastapi.responses import RedirectResponse

from geofishing_api.dependencies import CurrentUser, ServicesDep
from geofishing_api.maintenance import delete_or_defer
from geofishing_api.repositories import (
    MAX_MEMBER_PAGE,
    MAX_PHOTOS_PER_TRIP,
    MAX_SPOT_POINTS,
    MAX_TRIP_POINTS,
    MapBounds,
)
from geofishing_api.schemas.auth import MemberProfileResponse
from geofishing_api.schemas.journal import (
    DeleteTripResponse,
    JournalOverviewResponse,
    MemberListResponse,
    NearbySpotListResponse,
    SpotPointListResponse,
    SpotSummaryResponse,
    TripCreateRequest,
    TripDetailResponse,
    TripListResponse,
    TripPointListResponse,
    TripResponse,
    TripUpdateRequest,
)
from geofishing_api.schemas.photos import PhotoResponse
from geofishing_api.time import isoformat, parse_datetime, utc_now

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


@router.get("/members/{member_id}", response_model=MemberProfileResponse)
async def member_profile(
    member_id: UUID, user: CurrentUser, services: ServicesDep
) -> MemberProfileResponse:
    """Read the public profile for an active association member.

    The current user dependency ensures this remains an in-club surface rather than a
    directory endpoint, and the response deliberately excludes email and account role.
    """
    profile = await services.users.public_profile(str(member_id))
    if profile is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Member not found")
    return MemberProfileResponse.model_validate(profile)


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
    spot_id: UUID | None = Query(default=None),
) -> TripListResponse:
    rows = await services.journal.list_trips(
        user["id"],
        resolve_author(author, user),
        limit,
        decode_cursor(cursor),
        str(spot_id) if spot_id else None,
    )
    has_more = len(rows) > limit
    selected = rows[:limit]
    return TripListResponse(
        items=[TripResponse.model_validate(row) for row in selected],
        next_cursor=encode_cursor(selected[-1]) if has_more and selected else None,
    )


def resolve_bounds(
    north: float | None, south: float | None, east: float | None, west: float | None
) -> MapBounds | None:
    """Read the four viewport edges as one window, or as no window at all.

    A partial box is rejected rather than completed with a default: silently widening a
    missing edge to the whole world would answer a small window with a global scan, which
    is exactly the cost the viewport contract exists to avoid.
    """
    edges = (north, south, east, west)
    if all(edge is None for edge in edges):
        return None
    if any(edge is None for edge in edges):
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST,
            "A map viewport needs all four of north, south, east and west",
        )
    if north < south:  # type: ignore[operator]
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST, "north must be at or above south"
        )
    # `west > east` is a viewport dragged across the antimeridian, not an error.
    return MapBounds(south=south, west=west, north=north, east=east)  # type: ignore[arg-type]


@router.get("/trips/points", response_model=TripPointListResponse)
async def trip_points(
    user: CurrentUser,
    services: ServicesDep,
    # The map reports the window it is showing and gets back the spots inside it, so
    # panning fetches the next region rather than the client holding the whole club.
    # Omitting all four keeps the earlier whole-club projection for a caller that has no
    # viewport yet, still bounded by the same cap.
    north: float | None = Query(default=None, ge=-90, le=90),
    south: float | None = Query(default=None, ge=-90, le=90),
    east: float | None = Query(default=None, ge=-180, le=180),
    west: float | None = Query(default=None, ge=-180, le=180),
    limit: int = Query(default=MAX_TRIP_POINTS, ge=1, le=MAX_TRIP_POINTS),
) -> TripPointListResponse:
    items, truncated = await services.journal.points(
        user["id"], resolve_bounds(north, south, east, west), limit
    )
    return TripPointListResponse.model_validate({"items": items, "truncated": truncated})


@router.get("/spots/nearby", response_model=NearbySpotListResponse)
async def nearby_spots(
    _: CurrentUser,
    services: ServicesDep,
    latitude: float = Query(ge=-90, le=90),
    longitude: float = Query(ge=-180, le=180),
    radius_m: int = Query(default=250, ge=1, le=1000),
    limit: int = Query(default=8, ge=1, le=20),
) -> NearbySpotListResponse:
    return NearbySpotListResponse.model_validate(
        {"items": await services.spots.nearby(latitude, longitude, radius_m, limit)}
    )


@router.get("/spots/points", response_model=SpotPointListResponse)
async def spot_points(
    user: CurrentUser,
    services: ServicesDep,
    north: float | None = Query(default=None, ge=-90, le=90),
    south: float | None = Query(default=None, ge=-90, le=90),
    east: float | None = Query(default=None, ge=-180, le=180),
    west: float | None = Query(default=None, ge=-180, le=180),
    limit: int = Query(default=MAX_SPOT_POINTS, ge=1, le=MAX_SPOT_POINTS),
) -> SpotPointListResponse:
    services.map_reads.enforce(user["id"])
    items, truncated = await services.spots.points(
        resolve_bounds(north, south, east, west), limit
    )
    return SpotPointListResponse.model_validate({"items": items, "truncated": truncated})


@router.get("/spots/{spot_id}", response_model=SpotSummaryResponse)
async def spot_details(
    spot_id: UUID, _: CurrentUser, services: ServicesDep
) -> SpotSummaryResponse | RedirectResponse:
    spot, redirect_id = await services.spots.resolve_public(str(spot_id))
    if spot is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Fishing spot not found")
    if redirect_id is not None:
        return RedirectResponse(f"/api/v1/spots/{redirect_id}", status_code=308)
    return SpotSummaryResponse.model_validate(spot)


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
    if outcome == "spot_conflict":
        raise HTTPException(
            status.HTTP_409_CONFLICT, "Fishing spot changed; choose the spot again"
        )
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
    if outcome == "spot_conflict":
        raise HTTPException(
            status.HTTP_409_CONFLICT, "Fishing spot changed; choose the spot again"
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
    # The authoritative database delete must not become ambiguous because optional object
    # cleanup failed, so a failure here is written to the orphan ledger and retried by the
    # housekeeping sweep rather than left for an operator to find in a log.
    await delete_or_defer(services, storage_keys, f"deleted trip {trip_id}")
    return DeleteTripResponse.model_validate(result)


@router.put("/trips/{trip_id}/photos/{photo_id}", response_model=PhotoResponse)
async def put_photo(
    trip_id: UUID,
    photo_id: UUID,
    user: CurrentUser,
    services: ServicesDep,
    file: UploadFile = File(...),
    captured_at: datetime | None = Form(default=None),
    purpose: str = Form(default="gallery"),
) -> PhotoResponse:
    trip_id_text = str(trip_id)
    photo_id_text = str(photo_id)
    if not await services.journal.get_trip(trip_id_text, user["id"]):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Trip not found")

    if purpose not in {"gallery", "setup"}:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Unknown media purpose")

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
                    "purpose": existing.get("purpose", "gallery"),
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
    if purpose == "setup" and content_type not in allowed_photo_types:
        raise HTTPException(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, "Setup media must be a photo")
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
            status.HTTP_413_CONTENT_TOO_LARGE,
            "Video is too large" if is_video else "Photo is too large",
        )

    # Every first-write attempt gets a private object. If two attempts overlap, the D1 loser
    # can delete its own object without risking the immutable winner's bytes.
    storage_key = f"users/{user['id']}/photos/{uuid4()}"
    await services.photos.put(storage_key, body, content_type)

    async def cleanup_attempt(reason: str) -> None:
        await delete_or_defer(services, [storage_key], f"{reason} media attempt {photo_id}")

    # An exception is an ambiguous persistence result: D1 may have committed before the adapter
    # failed. Keep the attempt object so a committed row can never point at deleted content.
    outcome, photo = await services.journal.save_photo(
        photo_id=photo_id_text,
        trip_id=trip_id_text,
        user_id=user["id"],
        storage_key=storage_key,
        content_type=content_type,
        byte_size=len(body),
        purpose=purpose,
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
