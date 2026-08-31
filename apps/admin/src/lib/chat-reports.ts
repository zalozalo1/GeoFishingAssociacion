import type {
  AdminChatReportAction,
  AdminChatReportContextMessage,
  ChatReportCategory,
  ChatReportStatus,
} from "@/lib/types";

export const CHAT_REPORT_STATUSES: readonly ChatReportStatus[] = [
  "pending",
  "dismissed",
  "redacted",
  "suspended",
];

export const CHAT_REPORT_CATEGORIES: readonly ChatReportCategory[] = [
  "spam",
  "harassment",
  "hate_speech",
  "threats",
  "sexual_content",
  "other",
];

export const CHAT_REPORT_ACTIONS: readonly AdminChatReportAction[] = [
  "dismiss",
  "redact",
  "suspend",
];

export const MAX_VISIBLE_CONTEXT_MESSAGES = 8;

export function isAdminChatReportAction(
  value: string,
): value is AdminChatReportAction {
  return CHAT_REPORT_ACTIONS.some((action) => action === value);
}

export function chatReportLabel(value: string) {
  return value
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function visibleChatReportContext(
  context: AdminChatReportContextMessage[],
) {
  return context.slice(0, MAX_VISIBLE_CONTEXT_MESSAGES);
}

export function forwardedChatReportParams(searchParams: URLSearchParams) {
  const forwarded = new URLSearchParams();
  for (const key of ["status", "category", "cursor", "limit"]) {
    const value = searchParams.get(key);
    if (value) forwarded.set(key, value);
  }
  return forwarded;
}
