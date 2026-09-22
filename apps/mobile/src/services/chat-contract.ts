import type { Author, ProfileImage } from "@/types/models";

export const CHAT_REACTIONS = [
  "like",
  "love",
  "laugh",
  "wow",
  "sad",
  "angry",
] as const;
export type ChatReaction = (typeof CHAT_REACTIONS)[number];
export const CHAT_REPORT_CATEGORIES = [
  "spam",
  "harassment",
  "hate_speech",
  "threats",
  "sexual_content",
  "other",
] as const;
export type ChatReportCategory = (typeof CHAT_REPORT_CATEGORIES)[number];
export type ChatKind = "direct" | "group" | "community";
export type ChatMemberRole = "owner" | "admin" | "member";
export type ChatAttachmentKind = "image" | "video" | "voice" | "file";

export const CHAT_MESSAGE_MAX_LENGTH = 4_000;
export const CHAT_TITLE_MAX_LENGTH = 100;
/** The owner counts toward the server's three-member minimum and fifty-member limit. */
export const CHAT_GROUP_MIN_SELECTED_MEMBERS = 2;
export const CHAT_GROUP_MAX_SELECTED_MEMBERS = 49;

export interface ChatMember extends Author {
  role: ChatMemberRole;
  joinedAt: string;
}

export interface MessageReactionCount {
  reaction: ChatReaction;
  count: number;
}

export interface ChatAttachmentPreview {
  kind: ChatAttachmentKind;
  fileName: string;
}

export interface ChatAttachment extends ChatAttachmentPreview {
  id: string;
  contentType: string;
  byteSize: number;
  previewByteSize?: number;
  width: number | null;
  height: number | null;
  durationMs: number | null;
}

export interface ChatMessagePreview {
  id: string;
  sender: Author;
  body: string | null;
  isUnsent: boolean;
  attachments: ChatAttachmentPreview[];
}

export interface ChatMessage {
  id: string;
  chatId: string;
  sender: Author;
  body: string | null;
  attachments: ChatAttachment[];
  replyTo: ChatMessagePreview | null;
  messageSequence: number;
  version: number;
  createdAt: string;
  updatedAt: string;
  unsentAt: string | null;
  reactions: MessageReactionCount[];
  viewerReaction: ChatReaction | null;
  seenByUserIds: string[];
}

export interface ChatSummary {
  id: string;
  kind: ChatKind;
  title: string;
  members: ChatMember[];
  lastMessage: ChatMessage | null;
  unreadCount: number;
  muted: boolean;
  latestMessageSequence: number;
  latestEventSequence: number;
  updatedAt: string;
}

export interface ChatDetails extends ChatSummary {
  viewerRole: ChatMemberRole;
  lastReadMessageSequence: number;
  typingUserIds: string[];
  viewerHasBlockedPeer: boolean;
  directInteractionsBlocked: boolean;
}

export interface ChatListPage {
  items: ChatSummary[];
  totalUnread: number;
  nextCursor: string | null;
}

export interface ChatMessagePage {
  items: ChatMessage[];
  nextBefore: number | null;
  latestEventSequence: number;
}

export type ChatEventType =
  | "message.created"
  | "message.updated"
  | "message.unsent"
  | "message.reaction.updated"
  | "chat.updated"
  | "chat.members.updated"
  | "chat.read.updated";

export interface ChatEvent {
  eventSequence: number;
  type: ChatEventType;
  message: ChatMessage | null;
  chat: ChatDetails | null;
  occurredAt: string;
}

export interface ChatEventPage {
  items: ChatEvent[];
  latestEventSequence: number;
  nextAfter: number | null;
  resyncRequired: boolean;
}

export type ChatSocketTicket =
  | { realtimeAvailable: false }
  | {
      realtimeAvailable: true;
      socketUrl: string;
      ticket: string;
      expiresAt: string;
    };

export type ChatSocketTicketDto =
  | { realtime_available: false }
  | {
      // Optional during a rolling deployment from the pre-capability API.
      realtime_available?: true;
      socket_url: string;
      ticket: string;
      expires_at: string;
    };

export interface AuthorDto {
  id: string;
  name: string;
  avatar_media_id: string | null;
  avatar_updated_at: string | null;
}

export interface ChatMemberDto extends AuthorDto {
  role: ChatMemberRole;
  joined_at: string;
}

export interface ChatMessagePreviewDto {
  id: string;
  sender: AuthorDto;
  body: string | null;
  unsent_at: string | null;
  attachments?: ChatAttachmentDto[];
}

export interface ChatAttachmentDto {
  id: string;
  kind: ChatAttachmentKind;
  file_name: string;
  content_type: string;
  byte_size: number;
  preview_byte_size?: number;
  width: number | null;
  height: number | null;
  duration_ms: number | null;
}

export interface ChatMessageDto {
  id: string;
  chat_id: string;
  sender: AuthorDto;
  body: string | null;
  attachments?: ChatAttachmentDto[];
  reply_to: ChatMessagePreviewDto | null;
  message_sequence: number;
  version: number;
  created_at: string;
  updated_at: string;
  unsent_at: string | null;
  reactions: { reaction: ChatReaction; count: number }[];
  viewer_reaction: ChatReaction | null;
  seen_by_user_ids: string[];
}

export interface ChatSummaryDto {
  id: string;
  kind: ChatKind;
  title: string;
  members: ChatMemberDto[];
  last_message: ChatMessageDto | null;
  unread_count: number;
  muted: boolean;
  latest_message_sequence: number;
  latest_event_sequence: number;
  updated_at: string;
}

export interface ChatDetailsDto extends ChatSummaryDto {
  viewer_role: ChatMemberRole;
  last_read_message_sequence: number;
  typing_user_ids?: string[];
  viewer_has_blocked_peer?: boolean;
  direct_interactions_blocked?: boolean;
}

export interface ChatEventDto {
  event_sequence: number;
  type: ChatEventType;
  message: ChatMessageDto | null;
  chat: ChatDetailsDto | null;
  occurred_at: string;
}

function mapProfileImage(
  mediaId: string | null,
  updatedAt: string | null,
): ProfileImage | null {
  return mediaId && updatedAt ? { mediaId, version: updatedAt } : null;
}

export function mapChatAuthorDto(dto: AuthorDto): Author {
  return {
    id: dto.id,
    name: dto.name,
    avatar: mapProfileImage(dto.avatar_media_id, dto.avatar_updated_at),
  };
}

export function mapChatMemberDto(dto: ChatMemberDto): ChatMember {
  return { ...mapChatAuthorDto(dto), role: dto.role, joinedAt: dto.joined_at };
}

export function mapChatAttachmentDto(dto: ChatAttachmentDto): ChatAttachment {
  return {
    id: dto.id,
    kind: dto.kind,
    fileName: dto.file_name,
    contentType: dto.content_type,
    byteSize: dto.byte_size,
    ...(dto.preview_byte_size ? { previewByteSize: dto.preview_byte_size } : {}),
    width: dto.width,
    height: dto.height,
    durationMs: dto.duration_ms,
  };
}

export function mapChatMessageDto(dto: ChatMessageDto): ChatMessage {
  return {
    id: dto.id,
    chatId: dto.chat_id,
    sender: mapChatAuthorDto(dto.sender),
    body: dto.body,
    attachments: (dto.attachments ?? []).map(mapChatAttachmentDto),
    replyTo: dto.reply_to
      ? {
          id: dto.reply_to.id,
          sender: mapChatAuthorDto(dto.reply_to.sender),
          body: dto.reply_to.body,
          isUnsent: dto.reply_to.unsent_at !== null,
          attachments: (dto.reply_to.attachments ?? []).map((attachment) => ({
            kind: attachment.kind,
            fileName: attachment.file_name,
          })),
        }
      : null,
    messageSequence: dto.message_sequence,
    version: dto.version,
    createdAt: dto.created_at,
    updatedAt: dto.updated_at,
    unsentAt: dto.unsent_at,
    reactions: dto.reactions,
    viewerReaction: dto.viewer_reaction,
    seenByUserIds: dto.seen_by_user_ids,
  };
}

export function mapChatSummaryDto(dto: ChatSummaryDto): ChatSummary {
  return {
    id: dto.id,
    kind: dto.kind,
    title: dto.title,
    members: dto.members.map(mapChatMemberDto),
    lastMessage: dto.last_message ? mapChatMessageDto(dto.last_message) : null,
    unreadCount: dto.unread_count,
    muted: dto.muted,
    latestMessageSequence: dto.latest_message_sequence,
    latestEventSequence: dto.latest_event_sequence,
    updatedAt: dto.updated_at,
  };
}

export function mapChatDetailsDto(dto: ChatDetailsDto): ChatDetails {
  return {
    ...mapChatSummaryDto(dto),
    viewerRole: dto.viewer_role,
    lastReadMessageSequence: dto.last_read_message_sequence,
    typingUserIds: dto.typing_user_ids ?? [],
    viewerHasBlockedPeer: dto.viewer_has_blocked_peer ?? false,
    directInteractionsBlocked: dto.direct_interactions_blocked ?? false,
  };
}

export function mapChatEventDto(dto: ChatEventDto): ChatEvent {
  return {
    eventSequence: dto.event_sequence,
    type: dto.type,
    message: dto.message ? mapChatMessageDto(dto.message) : null,
    chat: dto.chat ? mapChatDetailsDto(dto.chat) : null,
    occurredAt: dto.occurred_at,
  };
}

export function mapChatSocketTicketDto(
  dto: ChatSocketTicketDto,
): ChatSocketTicket {
  if (dto.realtime_available === false) return { realtimeAvailable: false };
  if (
    typeof dto.socket_url !== "string" ||
    !dto.socket_url ||
    typeof dto.ticket !== "string" ||
    !dto.ticket ||
    typeof dto.expires_at !== "string" ||
    !dto.expires_at
  ) {
    throw new Error("Chat realtime response was incomplete");
  }
  return {
    realtimeAvailable: true,
    socketUrl: dto.socket_url,
    ticket: dto.ticket,
    expiresAt: dto.expires_at,
  };
}
