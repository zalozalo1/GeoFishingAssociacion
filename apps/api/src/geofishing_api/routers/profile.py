"""The member's own profile: display name, bio, profile picture and cover image.

Reading a profile stays on `/auth/me`, which every client already calls to prove a
session. This router only owns the writes, so a change here cannot alter how a session
is established.
"""

from typing import Literal
from uuid import UUID

from fastapi import APIRouter, File, HTTPException, UploadFile, status

from geofishing_api.dependencies import CurrentUser, ServicesDep
from geofishing_api.maintenance import delete_or_defer
from geofishing_api.routers.auth import user_response
from geofishing_api.schemas import (
    DeleteAccountRequest,
    MessageResponse,
    UpdateProfileRequest,
    UserResponse,
)
from geofishing_api.time import isoformat, utc_now

router = APIRouter(prefix="/me", tags=["Profile"])

# Stills only. A cover image and a profile picture are drawn on surfaces that hold no
# player, and a clip in either slot would autoplay on every screen that names its owner.
allowed_profile_image_types = {"image/jpeg", "image/png", "image/webp"}

ProfileMediaKind = Literal["avatar", "cover"]


@router.delete("", response_model=MessageResponse)
async def delete_account(
    body: DeleteAccountRequest, user: CurrentUser, services: ServicesDep
) -> MessageResponse:
    """Permanently remove the caller's account and all data they own.

    Password confirmation prevents somebody who briefly has an unlocked phone from
    irreversibly erasing a membership.  Object storage is retired after the canonical
    database transaction; a transient storage failure is kept in the cleanup ledger and
    retried by normal maintenance rather than leaving an account half-deleted.
    """
    if not services.security.verify_password(user["password_hash"], body.current_password):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Password is incorrect")
    storage_keys = await services.users.delete_account(user["id"], isoformat(utc_now()))
    await delete_or_defer(services, storage_keys, "deleted account")
    return MessageResponse(message="Your account and its data have been deleted.")


@router.patch("", response_model=UserResponse)
async def update_profile(
    body: UpdateProfileRequest, user: CurrentUser, services: ServicesDep
) -> UserResponse:
    # An omitted field keeps its stored value, so saving one field from the settings form
    # never has to resend -- and never risks clobbering -- the other.
    name = body.name if body.name is not None else user["name"]
    bio = body.bio if body.bio is not None else user["bio"]
    updated = await services.users.update_profile(
        user["id"], name, bio, isoformat(utc_now())
    )
    if updated is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Account not found")
    return user_response(updated)


@router.put("/media/{kind}/{media_id}", response_model=UserResponse)
async def put_profile_media(
    kind: ProfileMediaKind,
    media_id: UUID,
    user: CurrentUser,
    services: ServicesDep,
    file: UploadFile = File(...),
) -> UserResponse:
    """Replace the caller's profile picture or cover image.

    The id is chosen by the client and named in the path, as trip media is: it is what the
    Worker shards the upload on, so two members changing their picture at the same moment
    do not queue behind one another, and a retried upload lands on the same object rather
    than leaving a second copy behind.

    Unlike a trip photo, the slot is mutable: each upload writes bytes under a new key and
    repoints the member at them. The previous object is deleted afterwards on a best-effort
    basis, because an orphaned object costs storage while a row pointing at deleted bytes
    costs every reader a broken image.
    """
    content_type = (file.content_type or "application/octet-stream").split(";", 1)[0].lower()
    if content_type not in allowed_profile_image_types:
        raise HTTPException(
            status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            "Profile images must be a JPEG, PNG or WebP",
        )
    max_bytes = services.settings.max_profile_image_bytes
    body = await file.read(max_bytes + 1)
    if not body:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "Image must not be empty"
        )
    if len(body) > max_bytes:
        raise HTTPException(
            status.HTTP_413_CONTENT_TOO_LARGE, "Image is too large"
        )

    media_id_text = str(media_id)
    # Derived from the id rather than random, so a retry of the same upload overwrites its
    # own object instead of stranding the bytes the first attempt already stored.
    storage_key = f"users/{user['id']}/{kind}/{media_id_text}"
    await services.photos.put(storage_key, body, content_type)
    try:
        replaced = await services.users.set_profile_media(
            user["id"], kind, media_id_text, storage_key, content_type, isoformat(utc_now())
        )
    except Exception:
        # The pointer never moved, so these bytes are unreachable. Removing them here is
        # safe precisely because nothing can be referencing them yet.
        await delete_orphan(services, storage_key, "failed profile media write")
        raise
    if replaced != storage_key:
        await delete_orphan(services, replaced, "replaced profile media")

    updated = await services.users.get(user["id"])
    if updated is None:  # pragma: no cover - the row was just written by this request
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Account not found")
    return user_response(updated)


@router.delete("/media/{kind}", response_model=UserResponse)
async def delete_profile_media(
    kind: ProfileMediaKind, user: CurrentUser, services: ServicesDep
) -> UserResponse:
    """Remove the caller's profile picture or cover image, restoring the drawn fallback."""
    replaced = await services.users.clear_profile_media(
        user["id"], kind, isoformat(utc_now())
    )
    await delete_orphan(services, replaced, "cleared profile media")
    updated = await services.users.get(user["id"])
    if updated is None:  # pragma: no cover - the caller's own row
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Account not found")
    return user_response(updated)


async def delete_orphan(services, storage_key: str | None, reason: str) -> None:
    """Drop an object nothing points at any more, never failing the request over it.

    A profile image slot is mutable, so every replacement strands the bytes it replaced.
    Failing to remove them is recorded rather than only logged: the sweep retries the key
    until the object is actually gone.
    """
    await delete_or_defer(services, [storage_key] if storage_key else [], reason)
