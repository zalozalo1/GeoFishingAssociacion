import assert from "node:assert/strict";
import test from "node:test";

import {
  parseChatNotificationRoute,
  parseNotificationRoute,
} from "./chat-notification-route";

test("chat notification data becomes one explicit typed room route", () => {
  assert.deepEqual(
    parseChatNotificationRoute({
      chat_id: "10000000-0000-4000-8000-000000000001",
    }),
    {
      kind: "chat",
      pathname: "/chat/[id]",
      params: { id: "10000000-0000-4000-8000-000000000001" },
      chatId: "10000000-0000-4000-8000-000000000001",
      notificationId: null,
    },
  );
});

test("social notifications route to their trip and comments open the thread", () => {
  assert.deepEqual(
    parseNotificationRoute({
      type: "comment.reply",
      notification_id: "42",
      trip_id: "10000000-0000-4000-8000-000000000001",
      comment_id: "20000000-0000-4000-8000-000000000001",
    }),
    {
      kind: "activity",
      pathname: "/trip/[id]",
      params: {
        id: "10000000-0000-4000-8000-000000000001",
        comments: "1",
      },
      chatId: null,
      notificationId: 42,
    },
  );
  assert.deepEqual(
    parseNotificationRoute({
      type: "trip.reaction",
      notification_id: "7",
      trip_id: "10000000-0000-4000-8000-000000000001",
    })?.params,
    { id: "10000000-0000-4000-8000-000000000001" },
  );
});

test("social routes reject untyped ids and unknown activities", () => {
  assert.equal(parseNotificationRoute({ type: "trip.follow", trip_id: "x" }), null);
  assert.equal(parseNotificationRoute({
    type: "trip.comment",
    notification_id: "../settings",
    trip_id: "10000000-0000-4000-8000-000000000001",
  }), null);
  assert.equal(parseNotificationRoute({
    type: "trip.comment",
    notification_id: "9007199254740992",
    trip_id: "10000000-0000-4000-8000-000000000001",
  }), null);
});

test("notification text and path-like ids cannot become navigation targets", () => {
  assert.equal(parseChatNotificationRoute(undefined), null);
  assert.equal(parseChatNotificationRoute({ body: "/chat/private" }), null);
  assert.equal(parseChatNotificationRoute({ chat_id: "../settings" }), null);
  assert.equal(parseChatNotificationRoute({ chat_id: "room/other" }), null);
  assert.equal(parseChatNotificationRoute({ chat_id: "room-123" }), null);
});
