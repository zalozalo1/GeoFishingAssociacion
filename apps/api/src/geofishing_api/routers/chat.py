import hashlib
import json
import unicodedata
from pathlib import PurePath
from typing import Literal
from urllib.parse import quote
from uuid import UUID, uuid4

from fastapi import (
    APIRouter,
    File,
    Form,
    HTTPException,
    Query,
    Request,
    Response,
    UploadFile,
    status,
)

from geofishing_api.chat_repository import (
    MAX_CHAT_PAGE,
    MAX_EVENT_PAGE,
    MAX_MESSAGE_PAGE,
    ChatError,
    decode_cursor,
)
from geofishing_api.dependencies import CurrentAdmin, CurrentUser, ServicesDep
from geofishing_api.maintenance import delete_or_defer
from geofishing_api.rate_limit import (
    CHAT_ATTACHMENT_PER_MEMBER,
    CHAT_CREATE_PER_MEMBER,
    CHAT_EVENT_PER_MEMBER,
    CHAT_MESSAGE_PER_MEMBER,
    CHAT_REPORT_PER_MEMBER,
    CHAT_SOCKET_TICKET_PER_MEMBER,
    enforce,
)
from geofishing_api.routers.photos import CACHE_CONTROL, content_etag, etag_matches
from geofishing_api.schemas.chat import (
    AdminChatReportDetailResponse,
    AdminChatReportListResponse,
    ChatAttachmentKind,
    ChatAttachmentResponse,
    ChatDetailsResponse,
    ChatEventListResponse,
    ChatListResponse,
    ChatMemberRoleRequest,
    ChatMembersRequest,
    ChatMessageCreateRequest,
    ChatMessageListResponse,
    ChatMessageResponse,
    ChatMessageUpdateRequest,
    ChatPreferencesRequest,
    ChatPushDeviceRequest,
    ChatPushDeviceResponse,
    ChatReactionRequest,
    ChatReadRequest,
    ChatRealtimeResponse,
    ChatRealtimeUnavailableResponse,
    ChatReportCategory,
    ChatReportCreateRequest,
    ChatReportCreateResponse,
    ChatReportStatus,
    ChatSocketTicketResponse,
    ChatUpdateRequest,
    DirectChatCreateRequest,
    GroupChatCreateRequest,
)

router = APIRouter(tags=["Chat"])

_IMAGE_EXTENSIONS = {
    "image/jpeg": {"jpg", "jpeg"},
    "image/png": {"png"},
    "image/webp": {"webp"},
}
_VIDEO_EXTENSIONS = {"video/mp4": {"mp4", "m4v"}, "video/quicktime": {"mov"}}
_VOICE_EXTENSIONS = {"audio/mp4": {"m4a", "mp4"}, "audio/webm": {"webm"}}
_FILE_EXTENSIONS = {
    "application/pdf": {"pdf"},
    "text/plain": {"txt"},
    "text/csv": {"csv"},
}


def _normalized_mime(value: str | None) -> str:
    return (value or "").split(";", 1)[0].strip().lower()


def _safe_file_name(value: str) -> str:
    # Both slash families are treated as path separators even on Linux so a browser- or
    # Windows-supplied fake path can never reach Content-Disposition or D1 as a path.
    leaf = PurePath(value.replace("\\", "/")).name
    cleaned = "".join(
        character
        for character in unicodedata.normalize("NFKC", leaf)
        if not unicodedata.category(character).startswith("C")
    ).strip()
    if not cleaned:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "File name is required")
    if len(cleaned) > 120:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "File name is too long")
    return cleaned


def _extension(file_name: str) -> str:
    return file_name.rsplit(".", 1)[1].lower() if "." in file_name else ""


def _canonical_content_type(kind: str, body: bytes, file_name: str) -> str | None:
    extension = _extension(file_name)
    if kind == "image":
        if body.startswith(b"\xff\xd8\xff"):
            content_type = "image/jpeg"
        elif body.startswith(b"\x89PNG\r\n\x1a\n"):
            content_type = "image/png"
        elif len(body) >= 12 and body[:4] == b"RIFF" and body[8:12] == b"WEBP":
            content_type = "image/webp"
        else:
            return None
        return content_type if extension in _IMAGE_EXTENSIONS[content_type] else None
    if kind == "video":
        if len(body) < 12 or body[4:8] != b"ftyp":
            return None
        content_type = "video/quicktime" if body[8:12] == b"qt  " else "video/mp4"
        return content_type if extension in _VIDEO_EXTENSIONS[content_type] else None
    if kind == "voice":
        if len(body) >= 12 and body[4:8] == b"ftyp":
            content_type = "audio/mp4"
        elif body.startswith(b"\x1aE\xdf\xa3"):
            content_type = "audio/webm"
        else:
            return None
        return content_type if extension in _VOICE_EXTENSIONS[content_type] else None
    if kind == "file":
        if body.startswith(b"%PDF-"):
            content_type = "application/pdf"
        else:
            if b"\x00" in body:
                return None
            try:
                body.decode("utf-8", errors="strict")
            except UnicodeDecodeError:
                return None
            content_type = "text/csv" if extension == "csv" else "text/plain"
        return content_type if extension in _FILE_EXTENSIONS[content_type] else None
    return None


def _resolve_byte_range(value: str, total: int) -> tuple[int, int]:
    """Parse one RFC byte range into an inclusive start and byte count."""
    if not value.startswith("bytes=") or "," in value:
        raise ValueError
    spec = value[6:].strip()
    if "-" not in spec:
        raise ValueError
    start_text, end_text = spec.split("-", 1)
    if not start_text:
        if not end_text.isdigit() or int(end_text) <= 0:
            raise ValueError
        length = min(int(end_text), total)
        return total - length, length
    if not start_text.isdigit():
        raise ValueError
    start = int(start_text)
    if start >= total:
        raise ValueError
    if not end_text:
        return start, total - start
    if not end_text.isdigit():
        raise ValueError
    end = min(int(end_text), total - 1)
    if end < start:
        raise ValueError
    return start, end - start + 1


async def chat_call(awaitable):
    try:
        return await awaitable
    except ChatError as exc:
        raise HTTPException(exc.status_code, exc.detail) from exc


@router.get("/chats", response_model=ChatListResponse)
async def list_chats(
    user: CurrentUser,
    services: ServicesDep,
    limit: int = Query(default=30, ge=1, le=MAX_CHAT_PAGE),
    cursor: str | None = Query(default=None, max_length=1024),
) -> ChatListResponse:
    items, total, next_cursor = await chat_call(
        services.chats.list_chats(user["id"], limit, decode_cursor(cursor))
    )
    return ChatListResponse(items=items, total_unread=total, next_cursor=next_cursor)


@router.post(
    "/chats/direct", response_model=ChatDetailsResponse, status_code=status.HTTP_201_CREATED
)
async def create_direct(
    body: DirectChatCreateRequest, user: CurrentUser, services: ServicesDep
) -> ChatDetailsResponse:
    await enforce(services, CHAT_CREATE_PER_MEMBER, user["id"])
    return ChatDetailsResponse.model_validate(
        await chat_call(services.chats.create_direct(user["id"], str(body.member_id)))
    )


@router.post(
    "/chats/group", response_model=ChatDetailsResponse, status_code=status.HTTP_201_CREATED
)
async def create_group(
    body: GroupChatCreateRequest, user: CurrentUser, services: ServicesDep
) -> ChatDetailsResponse:
    await enforce(services, CHAT_CREATE_PER_MEMBER, user["id"])
    return ChatDetailsResponse.model_validate(
        await chat_call(
            services.chats.create_group(
                str(body.id), user["id"], body.title, [str(item) for item in body.member_ids]
            )
        )
    )


@router.get("/chats/{chat_id}", response_model=ChatDetailsResponse)
async def get_chat(chat_id: UUID, user: CurrentUser, services: ServicesDep) -> ChatDetailsResponse:
    return ChatDetailsResponse.model_validate(
        await chat_call(services.chats.get_chat(str(chat_id), user["id"]))
    )


@router.patch("/chats/{chat_id}", response_model=ChatDetailsResponse)
async def update_chat(
    chat_id: UUID, body: ChatUpdateRequest, user: CurrentUser, services: ServicesDep
) -> ChatDetailsResponse:
    await enforce(services, CHAT_EVENT_PER_MEMBER, user["id"])
    return ChatDetailsResponse.model_validate(
        await chat_call(services.chats.update_title(str(chat_id), user["id"], body.title))
    )


@router.get("/chats/{chat_id}/messages", response_model=ChatMessageListResponse)
async def messages(
    chat_id: UUID,
    user: CurrentUser,
    services: ServicesDep,
    before: int | None = Query(default=None, ge=1),
    limit: int = Query(default=40, ge=1, le=MAX_MESSAGE_PAGE),
) -> ChatMessageListResponse:
    items, next_before, latest_event_sequence = await chat_call(
        services.chats.messages(str(chat_id), user["id"], before, limit)
    )
    return ChatMessageListResponse(
        items=items, next_before=next_before, latest_event_sequence=latest_event_sequence
    )


@router.put(
    "/chats/{chat_id}/messages/{message_id}/attachments/{attachment_id}",
    response_model=ChatAttachmentResponse,
)
async def upload_attachment(
    chat_id: UUID,
    message_id: UUID,
    attachment_id: UUID,
    user: CurrentUser,
    services: ServicesDep,
    file: UploadFile = File(...),
    preview: UploadFile | None = File(default=None),
    kind: ChatAttachmentKind = Form(...),
    file_name: str = Form(..., min_length=1, max_length=255),
    content_type: str = Form(..., min_length=1, max_length=100),
    width: int | None = Form(default=None, ge=1, le=20_000),
    height: int | None = Form(default=None, ge=1, le=20_000),
    duration_ms: int | None = Form(default=None, ge=1, le=300_000),
) -> ChatAttachmentResponse:
    await enforce(services, CHAT_ATTACHMENT_PER_MEMBER, user["id"])
    chat_id_text = str(chat_id)
    message_id_text = str(message_id)
    attachment_id_text = str(attachment_id)
    # Reject outsiders and blocked direct conversations before spending the media parsing
    # budget. The eventual D1 insert repeats the active-membership guard.
    await chat_call(services.chats.assert_realtime_access(chat_id_text, user["id"]))

    safe_name = _safe_file_name(file_name)
    limits = {
        "image": services.settings.max_chat_image_bytes,
        "video": services.settings.max_chat_video_bytes,
        "voice": services.settings.max_chat_voice_bytes,
        "file": services.settings.max_chat_file_bytes,
    }
    max_bytes = limits[kind]
    uploaded = await file.read(max_bytes + 1)
    if not uploaded:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Attachment must not be empty")
    if len(uploaded) > max_bytes:
        raise HTTPException(status.HTTP_413_CONTENT_TOO_LARGE, "Attachment is too large")

    canonical_type = _canonical_content_type(kind, uploaded, safe_name)
    declared_part_type = _normalized_mime(file.content_type)
    declared_form_type = _normalized_mime(content_type)
    if (
        canonical_type is None
        or canonical_type != declared_part_type
        or canonical_type != declared_form_type
    ):
        raise HTTPException(
            status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            "The file contents, name, and media type do not match a supported format",
        )
    if kind == "video" and duration_ms is not None and duration_ms > 60_000:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "Video is longer than 60 seconds"
        )
    if kind == "voice" and duration_ms is not None and duration_ms > 300_000:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "Voice message is longer than 5 minutes"
        )
    if kind == "image":
        duration_ms = None
    elif kind == "voice":
        width = height = None
    elif kind == "file":
        width = height = duration_ms = None

    preview_bytes = b""
    if preview is not None:
        preview_bytes = await preview.read(262145)
        if kind != "image" or not preview_bytes or len(preview_bytes) > 262144:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Invalid image preview")
        if (
            _normalized_mime(preview.content_type) != "image/jpeg"
            or _canonical_content_type("image", preview_bytes, "preview.jpg") != "image/jpeg"
        ):
            raise HTTPException(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, "Preview must be a JPEG")

    content_digest = hashlib.sha256(uploaded).hexdigest()
    create_payload_hash = hashlib.sha256(
        json.dumps(
            [
                kind,
                safe_name,
                canonical_type,
                len(uploaded),
                content_digest,
                width,
                height,
                duration_ms,
            ]
            + ([hashlib.sha256(preview_bytes).hexdigest()] if preview_bytes else []),
            separators=(",", ":"),
        ).encode()
    ).hexdigest()
    existing = await services.chats.attachment_by_id(attachment_id_text)
    if existing is not None:
        if (
            existing["chat_id"] == chat_id_text
            and existing["uploader_user_id"] == user["id"]
            and existing["draft_message_id"] == message_id_text
            and existing["create_payload_hash"] == create_payload_hash
        ):
            return ChatAttachmentResponse.model_validate(existing)
        raise HTTPException(status.HTTP_409_CONFLICT, "Attachment ID is already in use")

    # Ownership and authorization live in D1. The object name itself is deliberately opaque
    # so bucket listings and storage diagnostics do not disclose member identifiers.
    storage_key = f"chat-attachments/{uuid4()}"
    storage_keys = [storage_key, storage_key + ".preview"] if preview_bytes else [storage_key]
    try:
        await services.photos.put(storage_key, uploaded, canonical_type)
        if preview_bytes:
            await services.photos.put(storage_key + ".preview", preview_bytes, "image/jpeg")
    except Exception:
        await delete_or_defer(
            services, storage_keys, f"failed chat attachment upload {attachment_id_text}"
        )
        raise

    async def cleanup_attempt(reason: str) -> None:
        await delete_or_defer(
            services,
            storage_keys,
            f"{reason} chat attachment attempt {attachment_id_text}",
        )

    try:
        outcome, attachment = await services.chats.save_pending_attachment(
            attachment_id=attachment_id_text,
            chat_id=chat_id_text,
            user_id=user["id"],
            draft_message_id=message_id_text,
            kind=kind,
            file_name=safe_name,
            content_type=canonical_type,
            byte_size=len(uploaded),
            sha256_hex=content_digest,
            storage_key=storage_key,
            width=width,
            height=height,
            duration_ms=duration_ms,
            create_payload_hash=create_payload_hash,
            preview_byte_size=len(preview_bytes),
        )
    except Exception:
        committed = await services.chats.attachment_by_id(attachment_id_text)
        if committed is None or committed.get("storage_key") != storage_key:
            await cleanup_attempt("ambiguous rejected")
        raise
    if outcome == "existing":
        await cleanup_attempt("losing concurrent")
    if outcome == "conflict" or attachment is None:
        await cleanup_attempt("rejected")
        raise HTTPException(status.HTTP_409_CONFLICT, "Attachment ID is already in use")
    return ChatAttachmentResponse.model_validate(attachment)


@router.get(
    "/chats/{chat_id}/attachments/{attachment_id}/content",
    response_class=Response,
    operation_id="download_chat_attachment",
)
@router.head(
    "/chats/{chat_id}/attachments/{attachment_id}/content",
    response_class=Response,
    operation_id="head_chat_attachment",
)
async def download_attachment(
    chat_id: UUID,
    attachment_id: UUID,
    request: Request,
    user: CurrentUser,
    services: ServicesDep,
    variant: Literal["full", "preview"] = Query(default="full"),
) -> Response:
    attachment = await chat_call(
        services.chats.attachment_content(str(chat_id), str(attachment_id), user["id"])
    )
    if variant == "preview" and attachment.get("preview_byte_size"):
        attachment = {
            **attachment,
            "storage_key": attachment["storage_key"] + ".preview",
            "byte_size": attachment["preview_byte_size"],
            "content_type": "image/jpeg",
        }
    etag = content_etag(attachment["storage_key"])
    common_headers = {
        "Accept-Ranges": "bytes",
        "Cache-Control": CACHE_CONTROL,
        "ETag": etag,
        "X-Content-Type-Options": "nosniff",
    }
    if etag_matches(request.headers.get("if-none-match"), etag):
        return Response(status_code=status.HTTP_304_NOT_MODIFIED, headers=common_headers)

    total = int(attachment["byte_size"])
    range_header = request.headers.get("range")
    if range_header:
        try:
            start, length = _resolve_byte_range(range_header, total)
        except ValueError:
            return Response(
                status_code=status.HTTP_416_RANGE_NOT_SATISFIABLE,
                headers={**common_headers, "Content-Range": f"bytes */{total}"},
            )
        response_status = status.HTTP_206_PARTIAL_CONTENT
        body_headers = {
            "Content-Range": f"bytes {start}-{start + length - 1}/{total}",
            "Content-Length": str(length),
        }
    else:
        start, length = 0, total
        response_status = status.HTTP_200_OK
        body_headers = {"Content-Length": str(total)}

    disposition = "attachment" if attachment["kind"] == "file" else "inline"
    fallback = {
        "image": "image",
        "video": "video",
        "voice": "voice-message",
        "file": "attachment",
    }[attachment["kind"]]
    headers = {
        **common_headers,
        **body_headers,
        "Content-Disposition": (
            f'{disposition}; filename="{fallback}"; '
            f"filename*=UTF-8''{quote(attachment['file_name'], safe='')}"
        ),
    }
    if attachment["kind"] == "file":
        headers["Content-Security-Policy"] = "sandbox; default-src 'none'"
    if request.method == "HEAD":
        return Response(
            status_code=response_status,
            media_type=attachment["content_type"],
            headers=headers,
        )
    stored = await services.photos.get_range(attachment["storage_key"], start, length)
    if stored is None or len(stored.body) != length:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Attachment content not found")
    return Response(
        stored.body,
        status_code=response_status,
        media_type=attachment["content_type"],
        headers=headers,
    )


@router.post(
    "/chats/{chat_id}/messages",
    response_model=ChatMessageResponse,
    status_code=status.HTTP_201_CREATED,
)
async def send_message(
    chat_id: UUID,
    body: ChatMessageCreateRequest,
    user: CurrentUser,
    services: ServicesDep,
) -> ChatMessageResponse:
    await enforce(services, CHAT_MESSAGE_PER_MEMBER, user["id"])
    return ChatMessageResponse.model_validate(
        await chat_call(
            services.chats.send_message(
                str(chat_id),
                user["id"],
                str(body.id),
                body.body,
                str(body.reply_to_message_id) if body.reply_to_message_id else None,
                [str(item) for item in body.attachment_ids],
                services.settings.max_chat_attachment_total_bytes,
            )
        )
    )


@router.patch("/chats/{chat_id}/messages/{message_id}", response_model=ChatMessageResponse)
async def edit_message(
    chat_id: UUID,
    message_id: UUID,
    body: ChatMessageUpdateRequest,
    user: CurrentUser,
    services: ServicesDep,
) -> ChatMessageResponse:
    await enforce(services, CHAT_EVENT_PER_MEMBER, user["id"])
    return ChatMessageResponse.model_validate(
        await chat_call(
            services.chats.edit_message(
                str(chat_id), str(message_id), user["id"], body.body, body.expected_version
            )
        )
    )


@router.delete("/chats/{chat_id}/messages/{message_id}", response_model=ChatMessageResponse)
async def unsend_message(
    chat_id: UUID,
    message_id: UUID,
    user: CurrentUser,
    services: ServicesDep,
    expected_version: int = Query(ge=1),
) -> ChatMessageResponse:
    await enforce(services, CHAT_EVENT_PER_MEMBER, user["id"])
    return ChatMessageResponse.model_validate(
        await chat_call(
            services.chats.unsend_message(
                str(chat_id), str(message_id), user["id"], expected_version
            )
        )
    )


@router.put("/chats/{chat_id}/messages/{message_id}/reaction", response_model=ChatMessageResponse)
async def set_reaction(
    chat_id: UUID,
    message_id: UUID,
    body: ChatReactionRequest,
    user: CurrentUser,
    services: ServicesDep,
) -> ChatMessageResponse:
    await enforce(services, CHAT_EVENT_PER_MEMBER, user["id"])
    return ChatMessageResponse.model_validate(
        await chat_call(
            services.chats.set_reaction(str(chat_id), str(message_id), user["id"], body.reaction)
        )
    )


@router.delete(
    "/chats/{chat_id}/messages/{message_id}/reaction", response_model=ChatMessageResponse
)
async def clear_reaction(
    chat_id: UUID, message_id: UUID, user: CurrentUser, services: ServicesDep
) -> ChatMessageResponse:
    await enforce(services, CHAT_EVENT_PER_MEMBER, user["id"])
    return ChatMessageResponse.model_validate(
        await chat_call(
            services.chats.set_reaction(str(chat_id), str(message_id), user["id"], None)
        )
    )


@router.put("/chats/{chat_id}/read", status_code=status.HTTP_204_NO_CONTENT)
async def mark_read(
    chat_id: UUID,
    body: ChatReadRequest,
    user: CurrentUser,
    services: ServicesDep,
) -> Response:
    await enforce(services, CHAT_EVENT_PER_MEMBER, user["id"])
    await chat_call(
        services.chats.mark_read(str(chat_id), user["id"], body.last_read_message_sequence)
    )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.patch("/chats/{chat_id}/preferences", response_model=ChatDetailsResponse)
async def preferences(
    chat_id: UUID,
    body: ChatPreferencesRequest,
    user: CurrentUser,
    services: ServicesDep,
) -> ChatDetailsResponse:
    await enforce(services, CHAT_EVENT_PER_MEMBER, user["id"])
    return ChatDetailsResponse.model_validate(
        await chat_call(services.chats.set_muted(str(chat_id), user["id"], body.muted))
    )


@router.post("/chats/{chat_id}/members", response_model=ChatDetailsResponse)
async def add_members(
    chat_id: UUID,
    body: ChatMembersRequest,
    user: CurrentUser,
    services: ServicesDep,
) -> ChatDetailsResponse:
    await enforce(services, CHAT_EVENT_PER_MEMBER, user["id"])
    return ChatDetailsResponse.model_validate(
        await chat_call(
            services.chats.add_members(
                str(chat_id), user["id"], [str(item) for item in body.member_ids]
            )
        )
    )


@router.delete("/chats/{chat_id}/members/{member_id}", response_model=ChatDetailsResponse)
async def remove_member(
    chat_id: UUID, member_id: UUID, user: CurrentUser, services: ServicesDep
) -> ChatDetailsResponse:
    await enforce(services, CHAT_EVENT_PER_MEMBER, user["id"])
    return ChatDetailsResponse.model_validate(
        await chat_call(services.chats.remove_member(str(chat_id), user["id"], str(member_id)))
    )


@router.patch("/chats/{chat_id}/members/{member_id}/role", response_model=ChatDetailsResponse)
async def member_role(
    chat_id: UUID,
    member_id: UUID,
    body: ChatMemberRoleRequest,
    user: CurrentUser,
    services: ServicesDep,
) -> ChatDetailsResponse:
    await enforce(services, CHAT_EVENT_PER_MEMBER, user["id"])
    return ChatDetailsResponse.model_validate(
        await chat_call(
            services.chats.set_member_role(str(chat_id), user["id"], str(member_id), body.role)
        )
    )


@router.post("/chats/{chat_id}/leave", status_code=status.HTTP_204_NO_CONTENT)
async def leave_chat(chat_id: UUID, user: CurrentUser, services: ServicesDep) -> Response:
    await enforce(services, CHAT_EVENT_PER_MEMBER, user["id"])
    await chat_call(services.chats.leave(str(chat_id), user["id"]))
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.put("/chat-blocks/{member_id}", status_code=status.HTTP_204_NO_CONTENT)
async def block_member(member_id: UUID, user: CurrentUser, services: ServicesDep) -> Response:
    await enforce(services, CHAT_EVENT_PER_MEMBER, user["id"])
    await chat_call(services.chats.set_block(user["id"], str(member_id), True))
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete("/chat-blocks/{member_id}", status_code=status.HTTP_204_NO_CONTENT)
async def unblock_member(member_id: UUID, user: CurrentUser, services: ServicesDep) -> Response:
    await enforce(services, CHAT_EVENT_PER_MEMBER, user["id"])
    await chat_call(services.chats.set_block(user["id"], str(member_id), False))
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/chats/{chat_id}/events", response_model=ChatEventListResponse)
async def events(
    chat_id: UUID,
    user: CurrentUser,
    services: ServicesDep,
    after_event_sequence: int = Query(default=0, ge=0),
) -> ChatEventListResponse:
    return ChatEventListResponse.model_validate(
        await chat_call(
            services.chats.events(str(chat_id), user["id"], after_event_sequence, MAX_EVENT_PAGE)
        )
    )


@router.post(
    "/chats/{chat_id}/messages/{message_id}/reports",
    response_model=ChatReportCreateResponse,
    status_code=status.HTTP_201_CREATED,
)
async def report_message(
    chat_id: UUID,
    message_id: UUID,
    body: ChatReportCreateRequest,
    user: CurrentUser,
    services: ServicesDep,
) -> ChatReportCreateResponse:
    await enforce(services, CHAT_REPORT_PER_MEMBER, user["id"])
    report_id = await chat_call(
        services.chats.create_report(
            str(chat_id), str(message_id), user["id"], body.category, body.details
        )
    )
    return ChatReportCreateResponse(id=report_id)


@router.post("/chats/{chat_id}/socket-ticket", response_model=ChatRealtimeResponse)
async def socket_ticket(
    chat_id: UUID, request: Request, user: CurrentUser, services: ServicesDep
) -> ChatRealtimeResponse:
    await enforce(services, CHAT_SOCKET_TICKET_PER_MEMBER, user["id"])
    if not services.chat_realtime_available:
        # Local Uvicorn/Docker intentionally has no Durable Object WebSocket endpoint.
        # Authorize the room without minting an unusable ticket, then let the client
        # enter its canonical REST polling mode without a reconnect loop.
        await chat_call(services.chats.assert_realtime_access(str(chat_id), user["id"]))
        return ChatRealtimeUnavailableResponse()
    scheme = "wss" if request.url.scheme == "https" else "ws"
    host = request.headers.get("host") or request.url.netloc
    socket_url = f"{scheme}://{host}/api/v1/chat-socket/{quote(str(chat_id))}"
    return ChatSocketTicketResponse.model_validate(
        await chat_call(services.chats.socket_ticket(str(chat_id), user["id"], socket_url))
    )


@router.put("/chat-push-devices/{device_id}", response_model=ChatPushDeviceResponse)
async def register_push_device(
    device_id: str,
    body: ChatPushDeviceRequest,
    user: CurrentUser,
    services: ServicesDep,
) -> ChatPushDeviceResponse:
    if not device_id or len(device_id) > 200:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Invalid device ID")
    await enforce(services, CHAT_EVENT_PER_MEMBER, user["id"])
    return ChatPushDeviceResponse.model_validate(
        await chat_call(
            services.chats.register_device(
                user["id"], device_id, body.platform, body.provider_token
            )
        )
    )


@router.delete("/chat-push-devices/{device_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_push_device(device_id: str, user: CurrentUser, services: ServicesDep) -> Response:
    await enforce(services, CHAT_EVENT_PER_MEMBER, user["id"])
    await services.chats.delete_device(user["id"], device_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/admin/chat-reports", response_model=AdminChatReportListResponse, tags=["Admin"])
async def admin_reports(
    _: CurrentAdmin,
    services: ServicesDep,
    report_status: ChatReportStatus | None = Query(default=None, alias="status"),
    category: ChatReportCategory | None = None,
    limit: int = Query(default=25, ge=1, le=50),
    cursor: str | None = Query(default=None, max_length=1024),
) -> AdminChatReportListResponse:
    items, next_cursor = await chat_call(
        services.chats.admin_reports(
            status=report_status,
            category=category,
            limit=limit,
            cursor=decode_cursor(cursor),
        )
    )
    return AdminChatReportListResponse(items=items, next_cursor=next_cursor)


@router.get(
    "/admin/chat-reports/{report_id}", response_model=AdminChatReportDetailResponse, tags=["Admin"]
)
async def admin_report(
    report_id: UUID, _: CurrentAdmin, services: ServicesDep
) -> AdminChatReportDetailResponse:
    return AdminChatReportDetailResponse.model_validate(
        await chat_call(services.chats.admin_report(str(report_id)))
    )


@router.post(
    "/admin/chat-reports/{report_id}/{action}",
    response_model=AdminChatReportDetailResponse,
    tags=["Admin"],
)
async def resolve_report(
    report_id: UUID,
    action: Literal["dismiss", "redact", "suspend"],
    admin: CurrentAdmin,
    services: ServicesDep,
) -> AdminChatReportDetailResponse:
    return AdminChatReportDetailResponse.model_validate(
        await chat_call(services.chats.resolve_report(str(report_id), admin["id"], action))
    )
