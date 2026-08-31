export type UserStatus = "pending" | "active" | "suspended" | "rejected";

export type AdminAction = "approve" | "reject" | "suspend" | "reactivate";

export interface AdminUser {
  id: string;
  name: string;
  email: string;
  status: UserStatus;
  role: "user" | "admin";
  email_verified?: boolean;
  created_at: string;
  updated_at?: string | null;
}

export interface UserListResponse {
  items: AdminUser[];
  total: number;
}

export interface DashboardStats {
  pending_users: number;
  active_users: number;
  suspended_users: number;
  rejected_users: number;
  total_users: number;
}

export interface AdminSpot {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  version: number;
  created_by_user_id: string | null;
  merged_into_id: string | null;
  created_at: string;
  updated_at: string;
  trip_count: number;
}

export interface AdminSpotListResponse {
  items: AdminSpot[];
  total: number;
  limit: number;
  offset: number;
}

export type ChatReportStatus =
  "pending" | "dismissed" | "redacted" | "suspended";

export type ChatReportCategory =
  | "spam"
  | "harassment"
  | "hate_speech"
  | "threats"
  | "sexual_content"
  | "other";

export type AdminChatReportAction = "dismiss" | "redact" | "suspend";

export type AdminChatKind = "direct" | "group" | "community";

export interface AdminChatReportMember {
  id: string;
  name: string;
}

export interface AdminChatReportChat {
  id: string;
  kind: AdminChatKind;
  name: string | null;
}

export interface AdminChatReportSummary {
  id: string;
  status: ChatReportStatus;
  category: ChatReportCategory;
  details: string | null;
  reporter: AdminChatReportMember;
  reported_member: AdminChatReportMember;
  chat: AdminChatReportChat;
  created_at: string;
  updated_at: string | null;
  resolution: AdminChatReportResolution | null;
}

export interface AdminChatReportMessageEvidence {
  message_id: string;
  author: AdminChatReportMember;
  content: string | null;
  attachments?: AdminChatReportAttachmentEvidence[];
  created_at: string;
  edited_at: string | null;
  captured_at: string;
}

export interface AdminChatReportAttachmentEvidence {
  id: string;
  kind: "image" | "video" | "voice" | "file";
  file_name: string;
  content_type: string;
  byte_size: number;
  duration_ms: number | null;
}

export interface AdminChatReportContextMessage {
  message_id: string;
  author: AdminChatReportMember;
  content: string | null;
  attachments?: AdminChatReportAttachmentEvidence[];
  created_at: string;
  relation: "before" | "after";
}

export interface AdminChatReportResolution {
  action: AdminChatReportAction;
  resolved_at: string;
  moderator: AdminChatReportMember | null;
}

export interface AdminChatReportDetail extends AdminChatReportSummary {
  reported_message: AdminChatReportMessageEvidence;
  surrounding_context: AdminChatReportContextMessage[];
}

export interface AdminChatReportListResponse {
  items: AdminChatReportSummary[];
  next_cursor: string | null;
}

export interface ApiErrorBody {
  detail?: string;
  message?: string;
}
