import assert from "node:assert/strict";
import test from "node:test";
import {
  forwardedChatReportParams,
  isAdminChatReportAction,
  MAX_VISIBLE_CONTEXT_MESSAGES,
  visibleChatReportContext,
} from "./chat-reports.ts";
import type { AdminChatReportContextMessage } from "./types.ts";

test("chat report proxy only forwards supported list filters", () => {
  const source = new URLSearchParams({
    status: "pending",
    category: "harassment",
    cursor: "next page/value",
    limit: "25",
    private_chat_id: "must-not-forward",
  });

  assert.equal(
    forwardedChatReportParams(source).toString(),
    "status=pending&category=harassment&cursor=next+page%2Fvalue&limit=25",
  );
});

test("chat report actions are allowlisted", () => {
  assert.equal(isAdminChatReportAction("redact"), true);
  assert.equal(isAdminChatReportAction("browse"), false);
});

test("surrounding context is defensively capped", () => {
  const context: AdminChatReportContextMessage[] = Array.from(
    { length: MAX_VISIBLE_CONTEXT_MESSAGES + 4 },
    (_, index) => ({
      message_id: `message-${index}`,
      author: { id: "member-1", name: "Member" },
      content: `Context ${index}`,
      created_at: "2026-08-26T10:00:00Z",
      relation: index < 6 ? "before" : "after",
    }),
  );

  assert.equal(
    visibleChatReportContext(context).length,
    MAX_VISIBLE_CONTEXT_MESSAGES,
  );
});
