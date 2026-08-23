from datetime import datetime
from uuid import UUID

from pydantic import Field, field_validator

from geofishing_api.enums import Reaction
from geofishing_api.schemas.common import APIModel
from geofishing_api.schemas.journal import AuthorResponse, ReactionCountResponse


class CommentCreateRequest(APIModel):
    """A new comment. `id` is client-generated so a retry addresses the same resource.

    Comments carry no version: they cannot be edited, so there is no lost-update window
    for optimistic concurrency to protect.
    """

    id: UUID
    parent_id: UUID | None = None
    body: str = Field(min_length=1, max_length=2000)

    @field_validator("body", mode="after")
    @classmethod
    def normalize_body(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            raise ValueError("Comment must not be blank")
        return normalized


class CommentResponse(APIModel):
    id: UUID
    trip_id: UUID
    parent_id: UUID | None
    author: AuthorResponse
    body: str
    created_at: datetime
    updated_at: datetime
    reply_count: int


class CommentThreadResponse(APIModel):
    """One top-level comment plus the opening replies written under it."""

    comment: CommentResponse
    replies: list[CommentResponse]


class CommentThreadListResponse(APIModel):
    items: list[CommentThreadResponse]
    next_cursor: str | None


class CommentListResponse(APIModel):
    items: list[CommentResponse]
    next_cursor: str | None


class DeleteCommentResponse(APIModel):
    comment_id: UUID


class ReactionRequest(APIModel):
    reaction: Reaction


class ReactionSummaryResponse(APIModel):
    trip_id: UUID
    counts: list[ReactionCountResponse]
    total: int
    viewer_reaction: Reaction | None
