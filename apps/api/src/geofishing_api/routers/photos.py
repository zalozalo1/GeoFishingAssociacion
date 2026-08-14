from uuid import UUID

from fastapi import APIRouter, File, HTTPException, Response, UploadFile, status

from geofishing_api.dependencies import CurrentUser, ServicesDep
from geofishing_api.schemas import PhotoResponse
from geofishing_api.time import parse_datetime

router = APIRouter(prefix="/photos", tags=["Photos"])
allowed_types = {"image/jpeg", "image/png", "image/webp", "image/heic"}


def photo_response(row: dict) -> PhotoResponse:
    return PhotoResponse(
        id=UUID(row["id"]), trip_id=UUID(row["trip_id"]),
        catch_id=UUID(row["catch_id"]) if row["catch_id"] else None,
        content_type=row["content_type"], byte_size=row["byte_size"],
        captured_at=parse_datetime(row["captured_at"]), version=row["version"],
        updated_at=parse_datetime(row["updated_at"]),
    )


@router.put("/{photo_id}/content", response_model=PhotoResponse)
async def upload_photo(
    photo_id: UUID,
    user: CurrentUser,
    services: ServicesDep,
    file: UploadFile = File(...),
) -> PhotoResponse:
    row = await services.db.fetch_one(
        "SELECT * FROM photos WHERE id=? AND user_id=? AND deleted_at IS NULL",
        (str(photo_id), user["id"]),
    )
    if not row:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND,
            "Sync the photo metadata before uploading its binary content",
        )
    content_type = file.content_type or "application/octet-stream"
    if content_type not in allowed_types:
        raise HTTPException(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, "Unsupported photo format")
    body = await file.read(services.settings.max_photo_bytes + 1)
    if len(body) > services.settings.max_photo_bytes:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "Photo is too large")
    extension = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic"}[content_type]
    key = f"users/{user['id']}/photos/{photo_id}.{extension}"
    await services.photos.put(key, body, content_type)
    await services.db.execute(
        "UPDATE photos SET storage_key=?,content_type=?,byte_size=? WHERE id=? AND user_id=?",
        (key, content_type, len(body), str(photo_id), user["id"]),
    )
    row.update(storage_key=key, content_type=content_type, byte_size=len(body))
    return photo_response(row)


@router.get("/{photo_id}/content", response_class=Response)
async def download_photo(photo_id: UUID, user: CurrentUser, services: ServicesDep) -> Response:
    row = await services.db.fetch_one(
        "SELECT storage_key FROM photos WHERE id=? AND user_id=? AND deleted_at IS NULL",
        (str(photo_id), user["id"]),
    )
    if not row or not row["storage_key"]:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Photo not found")
    stored = await services.photos.get(row["storage_key"])
    if not stored:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Photo content not found")
    return Response(stored.body, media_type=stored.content_type, headers={"Cache-Control": "private, max-age=3600"})
