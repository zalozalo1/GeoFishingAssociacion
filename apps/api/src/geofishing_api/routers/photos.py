from uuid import UUID

from fastapi import APIRouter, HTTPException, Response, status

from geofishing_api.dependencies import CurrentUser, ServicesDep

router = APIRouter(prefix="/photos", tags=["Photos"])


@router.get("/{photo_id}/content", response_class=Response)
async def download_photo(photo_id: UUID, user: CurrentUser, services: ServicesDep) -> Response:
    row = await services.db.fetch_one(
        "SELECT p.storage_key FROM photos p JOIN trips t ON t.id=p.trip_id "
        "WHERE p.id=? AND p.user_id=? AND p.deleted_at IS NULL "
        "AND t.user_id=? AND t.deleted_at IS NULL",
        (str(photo_id), user["id"], user["id"]),
    )
    if not row or not row["storage_key"]:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Photo not found")
    stored = await services.photos.get(row["storage_key"])
    if not stored:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Photo content not found")
    return Response(
        stored.body,
        media_type=stored.content_type,
        headers={
            "Cache-Control": "private, max-age=31536000, immutable",
            "Content-Length": str(len(stored.body)),
            "X-Content-Type-Options": "nosniff",
        },
    )
