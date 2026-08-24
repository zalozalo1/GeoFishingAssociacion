import base64
import json
from uuid import UUID

from fastapi import APIRouter, HTTPException, Query, status

from geofishing_api.dependencies import CurrentUser, ServicesDep
from geofishing_api.enums import UserRole
from geofishing_api.rate_limit import COMMENT_PER_MEMBER, enforce
from geofishing_api.repositories import MAX_COMMENT_PAGE
from geofishing_api.schemas.social import (
    CommentCreateRequest,
    CommentListResponse,
    CommentResponse,
    CommentThreadListResponse,
    CommentThreadResponse,
    DeleteCommentResponse,
    ReactionRequest,
    ReactionSummaryResponse,
)
from geofishing_api.time import isoformat, parse_datetime

router = APIRouter(tags=["Social"])


def encode_comment_cursor(comment: dict) -> str:
    payload = json.dumps([comment["created_at"], comment["id"]], separators=(",", ":"))
    return base64.urlsafe_b64encode(payload.encode()).decode().rstrip("=")


def decode_comment_cursor(value: str | None) -> tuple[str, str] | None:
    if value is None:
        return None
    try:
        padding = "=" * (-len(value) % 4)
        decoded = json.loads(base64.b64decode(value + padding, altchars=b"-_", validate=True))
        if not isinstance(decoded, list) or len(decoded) != 2:
            raise ValueError
        created_at, comment_id = decoded
        if not isinstance(created_at, str) or not isinstance(comment_id, str):
            raise ValueError
        normalized_created_at = isoformat(parse_datetime(created_at))
        normalized_id = str(UUID(comment_id))
    except (ValueError, TypeError, json.JSONDecodeError):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Invalid comment cursor") from None
    return normalized_created_at, normalized_id


@router.get("/trips/{trip_id}/comments", response_model=CommentThreadListResponse)
async def list_comments(
    trip_id: UUID,
    user: CurrentUser,
    services: ServicesDep,
    limit: int = Query(default=20, ge=1, le=MAX_COMMENT_PAGE),
    cursor: str | None = Query(default=None, max_length=1024),
) -> CommentThreadListResponse:
    """Page a trip's top-level comments, each with its opening replies.

    A 404 here means the trip is gone or its author was suspended; an empty page means the
    trip is simply unread, so the two are kept distinct.
    """
    if await services.journal.trip_author(str(trip_id)) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Trip not found")
    rows = await services.social.list_root_comments(
        str(trip_id), limit, decode_comment_cursor(cursor)
    )
    has_more = len(rows) > limit
    selected = rows[:limit]
    previews = await services.social.reply_previews([row["id"] for row in selected])
    return CommentThreadListResponse(
        items=[
            CommentThreadResponse(
                comment=CommentResponse.model_validate(row),
                replies=[
                    CommentResponse.model_validate(reply)
                    for reply in previews.get(row["id"], [])
                ],
            )
            for row in selected
        ],
        next_cursor=encode_comment_cursor(selected[-1]) if has_more and selected else None,
    )


@router.get("/comments/{comment_id}/replies", response_model=CommentListResponse)
async def list_replies(
    comment_id: UUID,
    user: CurrentUser,
    services: ServicesDep,
    limit: int = Query(default=20, ge=1, le=MAX_COMMENT_PAGE),
    cursor: str | None = Query(default=None, max_length=1024),
) -> CommentListResponse:
    if await services.social.comment_by_id(str(comment_id)) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Comment not found")
    rows = await services.social.list_replies(
        str(comment_id), limit, decode_comment_cursor(cursor)
    )
    has_more = len(rows) > limit
    selected = rows[:limit]
    return CommentListResponse(
        items=[CommentResponse.model_validate(row) for row in selected],
        next_cursor=encode_comment_cursor(selected[-1]) if has_more and selected else None,
    )


@router.post(
    "/trips/{trip_id}/comments",
    response_model=CommentResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_comment(
    trip_id: UUID,
    body: CommentCreateRequest,
    user: CurrentUser,
    services: ServicesDep,
) -> CommentResponse:
    # Per member rather than per address: a comment is authenticated, so the account is the
    # honest identity to count. Set high enough that a real conversation never meets it.
    await enforce(services, COMMENT_PER_MEMBER, user["id"])
    outcome, comment = await services.social.create_comment(
        comment_id=str(body.id),
        trip_id=str(trip_id),
        user_id=user["id"],
        parent_id=str(body.parent_id) if body.parent_id else None,
        body=body.body,
    )
    if outcome == "not_found":
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Trip not found")
    if outcome == "invalid_parent":
        # Either the parent is gone, belongs to another trip, or is itself a reply.
        # Threads are one level deep, so a reply can never become a parent.
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "Replies must point at a top-level comment on this trip",
        )
    if outcome == "conflict" or comment is None:
        raise HTTPException(status.HTTP_409_CONFLICT, "Comment ID is already in use")
    return CommentResponse.model_validate(comment)


@router.delete("/comments/{comment_id}", response_model=DeleteCommentResponse)
async def delete_comment(
    comment_id: UUID, user: CurrentUser, services: ServicesDep
) -> DeleteCommentResponse:
    """Remove a comment, and by cascade every reply written under it."""
    permissions = await services.social.comment_permissions(str(comment_id))
    if permissions is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Comment not found")
    allowed = {permissions["author_id"], permissions["trip_owner_id"]}
    if user["id"] not in allowed and user["role"] != UserRole.ADMIN:
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            "Only the comment's author, the trip owner, or an administrator can delete it",
        )
    if not await services.social.delete_comment(str(comment_id)):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Comment not found")
    return DeleteCommentResponse(comment_id=comment_id)


@router.get("/trips/{trip_id}/reactions", response_model=ReactionSummaryResponse)
async def trip_reactions(
    trip_id: UUID, user: CurrentUser, services: ServicesDep
) -> ReactionSummaryResponse:
    if await services.journal.trip_author(str(trip_id)) is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Trip not found")
    return ReactionSummaryResponse.model_validate(
        await services.social.reaction_summary(str(trip_id), user["id"])
    )


@router.put("/trips/{trip_id}/reaction", response_model=ReactionSummaryResponse)
async def set_reaction(
    trip_id: UUID,
    body: ReactionRequest,
    user: CurrentUser,
    services: ServicesDep,
) -> ReactionSummaryResponse:
    """Set the caller's single reaction to a trip. PUT because the end state is the point:
    repeating the request re-asserts the same value instead of stacking another one."""
    if await services.social.set_reaction(str(trip_id), user["id"], body.reaction) == "not_found":
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Trip not found")
    return ReactionSummaryResponse.model_validate(
        await services.social.reaction_summary(str(trip_id), user["id"])
    )


@router.delete("/trips/{trip_id}/reaction", response_model=ReactionSummaryResponse)
async def clear_reaction(
    trip_id: UUID, user: CurrentUser, services: ServicesDep
) -> ReactionSummaryResponse:
    if await services.social.clear_reaction(str(trip_id), user["id"]) == "not_found":
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Trip not found")
    return ReactionSummaryResponse.model_validate(
        await services.social.reaction_summary(str(trip_id), user["id"])
    )
