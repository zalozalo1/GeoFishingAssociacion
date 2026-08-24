from uuid import UUID

from fastapi import APIRouter, HTTPException, Response, status

from geofishing_api.dependencies import CurrentUser, ServicesDep

router = APIRouter(prefix="/photos", tags=["Photos"])


async def trip_photo_key(services, photo_id: str) -> str | None:
    # Trip photos are visible to every active member now, so the predicate proves the
    # photo belongs to a live, visible trip rather than proving it belongs to the caller.
    # `Cache-Control: private` below still keeps the bytes out of any shared cache.
    row = await services.db.fetch_one(
        "SELECT p.storage_key FROM photos p JOIN trips t ON t.id=p.trip_id "
        "JOIN users u ON u.id=t.user_id "
        "WHERE p.id=? AND p.deleted_at IS NULL AND p.user_id=t.user_id "
        "AND t.deleted_at IS NULL AND u.status='active'",
        (photo_id,),
    )
    return row["storage_key"] if row else None


async def profile_media_key(services, media_id: str) -> str | None:
    """Resolve a profile picture or cover image served through this same route.

    Profile images share the photo route so that one authenticated image component, one
    cache key convention and one Durable Object shard cover every image in the app. They
    are keyed by their own ids and looked up only after the trip-photo query misses, so
    this costs nothing on the far more common trip-media path.
    """
    owner = await services.users.by_media_id(media_id)
    if not owner or owner["status"] != "active":
        return None
    if owner["avatar_media_id"] == media_id:
        return owner["avatar_storage_key"]
    if owner["cover_media_id"] == media_id:
        return owner["cover_storage_key"]
    return None


@router.get("/{photo_id}/content", response_class=Response)
async def download_photo(photo_id: UUID, user: CurrentUser, services: ServicesDep) -> Response:
    photo_id_text = str(photo_id)
    storage_key = await trip_photo_key(services, photo_id_text) or await profile_media_key(
        services, photo_id_text
    )
    if not storage_key:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Photo not found")
    stored = await services.photos.get(storage_key)
    if not stored:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Photo content not found")
    return Response(
        stored.body,
        media_type=stored.content_type,
        headers={
            # Every key is unique to the bytes stored under it -- a replaced profile image
            # is written to a new key under a new id -- so a fetched object is immutable
            # even where the pointer to it is not.
            "Cache-Control": "private, max-age=31536000, immutable",
            "Content-Length": str(len(stored.body)),
            "X-Content-Type-Options": "nosniff",
        },
    )
