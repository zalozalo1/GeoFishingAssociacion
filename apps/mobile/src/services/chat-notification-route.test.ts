import assert from "node:assert/strict";
import test from "node:test";

import { parseChatNotificationRoute } from "./chat-notification-route";

test("chat notification data becomes one explicit typed room route", () => {
  assert.deepEqual(
    parseChatNotificationRoute({
      chat_id: "10000000-0000-4000-8000-000000000001",
    }),
    {
      pathname: "/chat/[id]",
      params: { id: "10000000-0000-4000-8000-000000000001" },
    },
  );
});

test("notification text and path-like ids cannot become navigation targets", () => {
  assert.equal(parseChatNotificationRoute(undefined), null);
  assert.equal(parseChatNotificationRoute({ body: "/chat/private" }), null);
  assert.equal(parseChatNotificationRoute({ chat_id: "../settings" }), null);
  assert.equal(parseChatNotificationRoute({ chat_id: "room/other" }), null);
  assert.equal(parseChatNotificationRoute({ chat_id: "room-123" }), null);
});
