import { Platform } from "react-native";

import { apiFetch, uploadApiForm } from "./api";
import {
  mapChatAttachmentDto,
  mapChatDetailsDto,
  mapChatEventDto,
  mapChatMessageDto,
  mapChatSocketTicketDto,
  mapChatSummaryDto,
  type ChatAttachment,
  type ChatAttachmentDto,
  type ChatDetails,
  type ChatDetailsDto,
  type ChatEventDto,
  type ChatEventPage,
  type ChatListPage,
  type ChatMemberRole,
  type ChatMessage,
  type ChatMessageDto,
  type ChatMessagePage,
  type ChatReaction,
  type ChatReportCategory,
  type ChatSocketTicket,
  type ChatSocketTicketDto,
  type ChatSummary,
  type ChatSummaryDto,
} from "./chat-contract";
import type { ChatAttachmentDraft } from "./chat-media";

const CHAT_PAGE_LIMIT = 40;

function chatPath(chatId: string, suffix = ""): string {
  return `/api/v1/chats/${encodeURIComponent(chatId)}${suffix}`;
}

export function chatAttachmentContentPath(
  chatId: string,
  attachmentId: string,
): string {
  return chatPath(
    chatId,
    `/attachments/${encodeURIComponent(attachmentId)}/content`,
  );
}

/**
 * Stage one attachment against the final client-generated message id.
 *
 * Both ids stay stable across retries, so a lost acknowledgement cannot create a second
 * object. The form is rebuilt for the token-refresh retry because multipart bodies are
 * single-use once handed to fetch.
 */
export async function uploadChatAttachment(
  chatId: string,
  messageId: string,
  draft: ChatAttachmentDraft,
): Promise<ChatAttachment> {
  const webFile =
    Platform.OS === "web"
      ? await fetch(draft.uri).then(async (response) => {
          if (!response.ok)
            throw new Error("The selected attachment could not be read");
          const blob = await response.blob();
          return blob.type === draft.mimeType
            ? blob
            : new Blob([blob], { type: draft.mimeType });
        })
      : null;
  const webPreview = Platform.OS === "web" && draft.previewUri
    ? await fetch(draft.previewUri).then((response) => {
      if (!response.ok) throw new Error("The image preview could not be read");
      return response.blob();
    }) : null;
  const buildForm = () => {
    const form = new FormData();
    if (webFile) form.append("file", webFile, draft.fileName);
    else
      form.append("file", {
        uri: draft.uri,
        name: draft.fileName,
        type: draft.mimeType,
      } as unknown as Blob);
    if (webPreview) form.append("preview", webPreview, "preview.jpg");
    else if (draft.previewUri) form.append("preview", {
      uri: draft.previewUri, name: "preview.jpg", type: "image/jpeg",
    } as unknown as Blob);
    form.append("kind", draft.kind);
    form.append("file_name", draft.fileName);
    form.append("content_type", draft.mimeType);
    if (draft.width !== null) form.append("width", String(draft.width));
    if (draft.height !== null) form.append("height", String(draft.height));
    if (draft.durationMs !== null)
      form.append("duration_ms", String(Math.round(draft.durationMs)));
    return form;
  };
  const dto = await uploadApiForm<ChatAttachmentDto>(
    chatPath(
      chatId,
      `/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(draft.id)}`,
    ),
    buildForm,
  );
  return mapChatAttachmentDto(dto);
}

export async function getChats(
  cursor: string | null,
  signal?: AbortSignal,
): Promise<ChatListPage> {
  const params = new URLSearchParams({ limit: "30" });
  if (cursor) params.set("cursor", cursor);
  const dto = await apiFetch<{
    items: ChatSummaryDto[];
    total_unread: number;
    next_cursor: string | null;
  }>(`/api/v1/chats?${params.toString()}`, { signal });
  return {
    items: dto.items.map(mapChatSummaryDto),
    totalUnread: dto.total_unread,
    nextCursor: dto.next_cursor,
  };
}

export async function createDirectChat(memberId: string): Promise<ChatDetails> {
  return mapChatDetailsDto(
    await apiFetch<ChatDetailsDto>("/api/v1/chats/direct", {
      method: "POST",
      body: JSON.stringify({ member_id: memberId }),
    }),
  );
}

export async function createGroupChat(input: {
  id: string;
  title: string;
  memberIds: string[];
}): Promise<ChatDetails> {
  return mapChatDetailsDto(
    await apiFetch<ChatDetailsDto>("/api/v1/chats/group", {
      method: "POST",
      body: JSON.stringify({
        id: input.id,
        title: input.title.trim(),
        member_ids: input.memberIds,
      }),
    }),
  );
}

export async function getChat(
  chatId: string,
  signal?: AbortSignal,
): Promise<ChatDetails> {
  return mapChatDetailsDto(
    await apiFetch<ChatDetailsDto>(chatPath(chatId), { signal }),
  );
}

export async function updateChat(
  chatId: string,
  title: string,
): Promise<ChatDetails> {
  return mapChatDetailsDto(
    await apiFetch<ChatDetailsDto>(chatPath(chatId), {
      method: "PATCH",
      body: JSON.stringify({ title: title.trim() }),
    }),
  );
}

export async function getChatMessages(
  chatId: string,
  before: number | null,
  limit = CHAT_PAGE_LIMIT,
  signal?: AbortSignal,
): Promise<ChatMessagePage> {
  const params = new URLSearchParams({ limit: String(limit) });
  if (before !== null) params.set("before", String(before));
  const dto = await apiFetch<{
    items: ChatMessageDto[];
    next_before: number | null;
    latest_event_sequence?: number;
  }>(`${chatPath(chatId, "/messages")}?${params.toString()}`, { signal });
  return {
    items: dto.items.map(mapChatMessageDto),
    nextBefore: dto.next_before,
    // Older API deployments safely replay history rather than skip concurrent writes.
    latestEventSequence: dto.latest_event_sequence ?? 0,
  };
}

export async function getChatEvents(
  chatId: string,
  afterEventSequence: number,
  signal?: AbortSignal,
): Promise<ChatEventPage> {
  const params = new URLSearchParams({
    after_event_sequence: String(afterEventSequence),
  });
  const dto = await apiFetch<{
    items: ChatEventDto[];
    latest_event_sequence: number;
    next_after: number | null;
    resync_required?: boolean;
  }>(`${chatPath(chatId, "/events")}?${params.toString()}`, { signal });
  return {
    items: dto.items.map(mapChatEventDto),
    latestEventSequence: dto.latest_event_sequence,
    nextAfter: dto.next_after,
    resyncRequired: dto.resync_required ?? false,
  };
}

export async function sendChatMessage(
  chatId: string,
  input: {
    id: string;
    body: string | null;
    replyToMessageId: string | null;
    attachmentIds: string[];
  },
): Promise<ChatMessage> {
  const body = input.body?.trim() || null;
  if (!body && input.attachmentIds.length === 0)
    throw new Error("Write a message or add an attachment before sending");
  if (body && body.length > 4_000)
    throw new Error("A message must be at most 4,000 characters");
  return mapChatMessageDto(
    await apiFetch<ChatMessageDto>(chatPath(chatId, "/messages"), {
      method: "POST",
      body: JSON.stringify({
        id: input.id,
        body,
        reply_to_message_id: input.replyToMessageId,
        attachment_ids: input.attachmentIds,
      }),
    }),
  );
}

export async function editChatMessage(
  chatId: string,
  messageId: string,
  input: {
    body: string;
    expectedVersion: number;
  },
): Promise<ChatMessage> {
  return mapChatMessageDto(
    await apiFetch<ChatMessageDto>(
      chatPath(chatId, `/messages/${encodeURIComponent(messageId)}`),
      {
        method: "PATCH",
        body: JSON.stringify({
          body: input.body.trim(),
          expected_version: input.expectedVersion,
        }),
      },
    ),
  );
}

export async function unsendChatMessage(
  chatId: string,
  messageId: string,
  expectedVersion: number,
): Promise<ChatMessage> {
  const params = new URLSearchParams({
    expected_version: String(expectedVersion),
  });
  return mapChatMessageDto(
    await apiFetch<ChatMessageDto>(
      `${chatPath(chatId, `/messages/${encodeURIComponent(messageId)}`)}?${params.toString()}`,
      { method: "DELETE" },
    ),
  );
}

export async function setMessageReaction(
  chatId: string,
  messageId: string,
  reaction: ChatReaction,
): Promise<ChatMessage> {
  return mapChatMessageDto(
    await apiFetch<ChatMessageDto>(
      chatPath(chatId, `/messages/${encodeURIComponent(messageId)}/reaction`),
      { method: "PUT", body: JSON.stringify({ reaction }) },
    ),
  );
}

export async function clearMessageReaction(
  chatId: string,
  messageId: string,
): Promise<ChatMessage> {
  return mapChatMessageDto(
    await apiFetch<ChatMessageDto>(
      chatPath(chatId, `/messages/${encodeURIComponent(messageId)}/reaction`),
      { method: "DELETE" },
    ),
  );
}

export async function markChatRead(
  chatId: string,
  lastReadMessageSequence: number,
): Promise<void> {
  await apiFetch(chatPath(chatId, "/read"), {
    method: "PUT",
    body: JSON.stringify({
      last_read_message_sequence: lastReadMessageSequence,
    }),
  });
}

export async function setChatMuted(
  chatId: string,
  muted: boolean,
): Promise<ChatDetails> {
  return mapChatDetailsDto(
    await apiFetch<ChatDetailsDto>(chatPath(chatId, "/preferences"), {
      method: "PATCH",
      body: JSON.stringify({ muted }),
    }),
  );
}

export async function addChatMembers(
  chatId: string,
  memberIds: string[],
): Promise<ChatDetails> {
  return mapChatDetailsDto(
    await apiFetch<ChatDetailsDto>(chatPath(chatId, "/members"), {
      method: "POST",
      body: JSON.stringify({ member_ids: memberIds }),
    }),
  );
}

export async function removeChatMember(
  chatId: string,
  memberId: string,
): Promise<ChatDetails> {
  return mapChatDetailsDto(
    await apiFetch<ChatDetailsDto>(
      chatPath(chatId, `/members/${encodeURIComponent(memberId)}`),
      { method: "DELETE" },
    ),
  );
}

export async function setChatMemberRole(
  chatId: string,
  memberId: string,
  role: Exclude<ChatMemberRole, "owner">,
): Promise<ChatDetails> {
  return mapChatDetailsDto(
    await apiFetch<ChatDetailsDto>(
      chatPath(chatId, `/members/${encodeURIComponent(memberId)}/role`),
      { method: "PATCH", body: JSON.stringify({ role }) },
    ),
  );
}

export async function leaveChat(chatId: string): Promise<void> {
  await apiFetch(chatPath(chatId, "/leave"), { method: "POST" });
}

export async function setChatBlock(
  userId: string,
  blocked: boolean,
): Promise<void> {
  await apiFetch(`/api/v1/chat-blocks/${encodeURIComponent(userId)}`, {
    method: blocked ? "PUT" : "DELETE",
  });
}

export async function reportChatMessage(
  chatId: string,
  messageId: string,
  input: {
    category: ChatReportCategory;
    details: string;
  },
): Promise<void> {
  await apiFetch(
    chatPath(chatId, `/messages/${encodeURIComponent(messageId)}/reports`),
    {
      method: "POST",
      body: JSON.stringify({
        category: input.category,
        details: input.details.trim() || null,
      }),
    },
  );
}

export async function registerChatPushDevice(
  input: {
    deviceId: string;
    platform: "android" | "ios" | "web";
    providerToken: string;
  },
  generation?: number,
): Promise<void> {
  await apiFetch(
    `/api/v1/chat-push-devices/${encodeURIComponent(input.deviceId)}`,
    {
      method: "PUT",
      body: JSON.stringify({
        platform: input.platform,
        provider_token: input.providerToken,
      }),
    },
    true,
    undefined,
    generation,
  );
}

export async function unregisterChatPushDevice(
  deviceId: string,
  timeoutMs = 3_000,
): Promise<void> {
  await apiFetch(
    `/api/v1/chat-push-devices/${encodeURIComponent(deviceId)}`,
    { method: "DELETE" },
    false,
    timeoutMs,
  );
}

export async function createChatSocketTicket(
  chatId: string,
): Promise<ChatSocketTicket> {
  const dto = await apiFetch<ChatSocketTicketDto>(
    chatPath(chatId, "/socket-ticket"),
    { method: "POST" },
  );
  return mapChatSocketTicketDto(dto);
}

export function replaceSummary(
  items: ChatSummary[],
  details: ChatDetails,
): ChatSummary[] {
  const summary: ChatSummary = details;
  const existing = items.some((item) => item.id === details.id);
  return (
    existing
      ? items.map((item) => (item.id === details.id ? summary : item))
      : [summary, ...items]
  ).sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}
