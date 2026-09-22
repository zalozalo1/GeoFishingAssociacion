from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, Field, StringConstraints, model_validator

ChatKind = Literal["direct", "group", "community"]
ChatMemberRole = Literal["owner", "admin", "member"]
ChatReaction = Literal["like", "love", "laugh", "wow", "sad", "angry"]
ChatAttachmentKind = Literal["image", "video", "voice", "file"]
ChatReportCategory = Literal[
    "spam", "harassment", "hate_speech", "threats", "sexual_content", "other"
]
ChatReportStatus = Literal["pending", "dismissed", "redacted", "suspended"]
ChatReportAction = Literal["dismiss", "redact", "suspend"]

TrimmedTitle = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)
]
TrimmedMessage = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)
]


class ChatAuthorResponse(BaseModel):
    id: UUID
    name: str
    avatar_media_id: UUID | None = None
    avatar_updated_at: datetime | None = None


class ChatMemberResponse(ChatAuthorResponse):
    role: ChatMemberRole
    joined_at: datetime


class ChatAttachmentResponse(BaseModel):
    id: UUID
    kind: ChatAttachmentKind
    file_name: str
    content_type: str
    byte_size: int = Field(ge=1)
    preview_byte_size: int = Field(default=0, ge=0, le=262144)
    width: int | None = Field(default=None, ge=1)
    height: int | None = Field(default=None, ge=1)
    duration_ms: int | None = Field(default=None, ge=1)


class ChatMessagePreviewResponse(BaseModel):
    id: UUID
    sender: ChatAuthorResponse
    body: str | None
    unsent_at: datetime | None = None
    attachments: list[ChatAttachmentResponse] = Field(default_factory=list)


class ChatReactionCountResponse(BaseModel):
    reaction: ChatReaction
    count: int = Field(ge=1)


class ChatMessageResponse(BaseModel):
    id: UUID
    chat_id: UUID
    sender: ChatAuthorResponse
    body: str | None
    attachments: list[ChatAttachmentResponse] = Field(default_factory=list)
    reply_to: ChatMessagePreviewResponse | None = None
    message_sequence: int = Field(ge=1)
    version: int = Field(ge=1)
    created_at: datetime
    updated_at: datetime
    unsent_at: datetime | None = None
    reactions: list[ChatReactionCountResponse] = Field(default_factory=list)
    viewer_reaction: ChatReaction | None = None
    seen_by_user_ids: list[UUID] = Field(default_factory=list)


class ChatSummaryResponse(BaseModel):
    id: UUID
    kind: ChatKind
    title: str
    members: list[ChatMemberResponse]
    last_message: ChatMessageResponse | None = None
    unread_count: int = Field(ge=0)
    muted: bool
    latest_message_sequence: int = Field(ge=0)
    latest_event_sequence: int = Field(ge=0)
    updated_at: datetime


class ChatDetailsResponse(ChatSummaryResponse):
    viewer_role: ChatMemberRole
    last_read_message_sequence: int = Field(ge=0)
    typing_user_ids: list[UUID] = Field(default_factory=list)
    viewer_has_blocked_peer: bool = False
    direct_interactions_blocked: bool = False


class ChatListResponse(BaseModel):
    items: list[ChatSummaryResponse]
    total_unread: int = Field(ge=0)
    next_cursor: str | None = None


class ChatMessageListResponse(BaseModel):
    items: list[ChatMessageResponse]
    next_before: int | None = None
    latest_event_sequence: int = Field(ge=0)


class ChatEventResponse(BaseModel):
    event_sequence: int = Field(ge=1)
    type: Literal[
        "message.created",
        "message.updated",
        "message.unsent",
        "message.reaction.updated",
        "chat.updated",
        "chat.members.updated",
        "chat.read.updated",
    ]
    message: ChatMessageResponse | None = None
    chat: ChatDetailsResponse | None = None
    occurred_at: datetime


class ChatEventListResponse(BaseModel):
    items: list[ChatEventResponse]
    latest_event_sequence: int = Field(ge=0)
    next_after: int | None = None
    resync_required: bool = False


class DirectChatCreateRequest(BaseModel):
    member_id: UUID


class GroupChatCreateRequest(BaseModel):
    id: UUID
    title: TrimmedTitle
    member_ids: list[UUID] = Field(min_length=2, max_length=49)


class ChatUpdateRequest(BaseModel):
    title: TrimmedTitle


class ChatMessageCreateRequest(BaseModel):
    id: UUID
    body: TrimmedMessage | None = None
    reply_to_message_id: UUID | None = None
    attachment_ids: list[UUID] = Field(default_factory=list, max_length=4)

    @model_validator(mode="after")
    def validate_content(self) -> "ChatMessageCreateRequest":
        if self.body is None and not self.attachment_ids:
            raise ValueError("A message needs text or an attachment")
        if len(set(self.attachment_ids)) != len(self.attachment_ids):
            raise ValueError("Attachment IDs must be unique")
        return self


class ChatMessageUpdateRequest(BaseModel):
    body: TrimmedMessage
    expected_version: int = Field(ge=1)


class ChatReactionRequest(BaseModel):
    reaction: ChatReaction


class ChatReadRequest(BaseModel):
    last_read_message_sequence: int = Field(ge=0)


class ChatPreferencesRequest(BaseModel):
    muted: bool


class ChatMembersRequest(BaseModel):
    member_ids: list[UUID] = Field(min_length=1, max_length=49)


class ChatMemberRoleRequest(BaseModel):
    role: Literal["admin", "member"]


class ChatReportCreateRequest(BaseModel):
    category: ChatReportCategory
    details: Annotated[str | None, StringConstraints(strip_whitespace=True, max_length=2000)] = None


class ChatReportCreateResponse(BaseModel):
    id: UUID
    status: Literal["pending"] = "pending"


class ChatSocketTicketResponse(BaseModel):
    realtime_available: Literal[True] = True
    socket_url: str
    ticket: str
    expires_at: datetime


class ChatRealtimeUnavailableResponse(BaseModel):
    realtime_available: Literal[False] = False


ChatRealtimeResponse = Annotated[
    ChatSocketTicketResponse | ChatRealtimeUnavailableResponse,
    Field(discriminator="realtime_available"),
]


class ChatPushDeviceRequest(BaseModel):
    platform: Literal["android", "ios", "web"]
    provider_token: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4096)
    ]


class ChatPushDeviceResponse(BaseModel):
    device_id: str
    platform: Literal["android", "ios", "web"]
    enabled: bool
    updated_at: datetime


class AdminChatReportMemberResponse(BaseModel):
    id: UUID
    name: str


class AdminChatReportChatResponse(BaseModel):
    id: UUID
    kind: ChatKind
    name: str | None = None


class AdminChatReportResolutionResponse(BaseModel):
    action: ChatReportAction
    resolved_at: datetime
    moderator: AdminChatReportMemberResponse | None = None


class AdminChatReportSummaryResponse(BaseModel):
    id: UUID
    status: ChatReportStatus
    category: ChatReportCategory
    details: str | None = None
    reporter: AdminChatReportMemberResponse
    reported_member: AdminChatReportMemberResponse
    chat: AdminChatReportChatResponse
    created_at: datetime
    updated_at: datetime | None = None
    resolution: AdminChatReportResolutionResponse | None = None


class AdminChatReportMessageEvidenceResponse(BaseModel):
    message_id: UUID
    author: AdminChatReportMemberResponse
    content: str | None
    created_at: datetime
    edited_at: datetime | None = None
    captured_at: datetime
    attachments: list[ChatAttachmentResponse] = Field(default_factory=list)


class AdminChatReportContextMessageResponse(BaseModel):
    message_id: UUID
    author: AdminChatReportMemberResponse
    content: str | None
    created_at: datetime
    relation: Literal["before", "after"]
    attachments: list[ChatAttachmentResponse] = Field(default_factory=list)


class AdminChatReportDetailResponse(AdminChatReportSummaryResponse):
    reported_message: AdminChatReportMessageEvidenceResponse
    surrounding_context: list[AdminChatReportContextMessageResponse] = Field(default_factory=list)


class AdminChatReportListResponse(BaseModel):
    items: list[AdminChatReportSummaryResponse]
    next_cursor: str | None = None
