import assert from "node:assert/strict";
import test from "node:test";

import { supportsRemoteChatNotifications } from "./chat-notification-runtime";

test("Expo Go never initializes remote chat notifications", () => {
  assert.equal(supportsRemoteChatNotifications("android", true), false);
  assert.equal(supportsRemoteChatNotifications("ios", true), false);
});

test("native app builds initialize remote chat notifications", () => {
  assert.equal(supportsRemoteChatNotifications("android", false), true);
  assert.equal(supportsRemoteChatNotifications("ios", false), true);
  assert.equal(supportsRemoteChatNotifications("web", false), false);
});
