import assert from "node:assert/strict";
import test from "node:test";

import {
  createPushRegistrationController,
  shouldPresentChatNotification,
  supportsRemoteChatNotifications,
  withPushTokenTimeout,
} from "./chat-notification-runtime";

test("Expo Go never initializes remote chat notifications", () => {
  assert.equal(supportsRemoteChatNotifications("android", true), false);
  assert.equal(supportsRemoteChatNotifications("ios", true), false);
});

test("native app builds initialize remote chat notifications", () => {
  assert.equal(supportsRemoteChatNotifications("android", false), true);
  assert.equal(supportsRemoteChatNotifications("ios", false), true);
  assert.equal(supportsRemoteChatNotifications("web", false), false);
});

test("only the focused foreground room suppresses notification presentation", () => {
  assert.equal(shouldPresentChatNotification("room", "room", "active"), false);
  assert.equal(shouldPresentChatNotification("room", null, "active"), true);
  assert.equal(shouldPresentChatNotification("room", "other", "active"), true);
  assert.equal(
    shouldPresentChatNotification("room", "room", "background"),
    true,
  );
  assert.equal(shouldPresentChatNotification(null, null, "active"), true);
});

const flush = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
};

test("push registration retries a transient failure without waiting for navigation", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let calls = 0;
  let errors = 0;
  const controller = createPushRegistrationController(
    async () => {
      calls++;
      if (calls < 3) throw new Error("offline");
    },
    () => {
      errors++;
    },
  );
  t.after(() => controller.stop());
  controller.setEnabled(true);
  await flush();
  assert.equal(calls, 1);
  t.mock.timers.tick(1999);
  assert.equal(calls, 1);
  t.mock.timers.tick(1);
  await flush();
  assert.equal(calls, 2);
  t.mock.timers.tick(4000);
  await flush();
  assert.equal(calls, 3);
  assert.equal(errors, 2);
  t.mock.timers.tick(60_000);
  assert.equal(calls, 3);
});

test("token rotation during registration is coalesced but never lost", async () => {
  let calls = 0;
  let release!: () => void;
  const controller = createPushRegistrationController(
    async () => {
      calls++;
      if (calls === 1)
        await new Promise<void>((resolve) => {
          release = resolve;
        });
    },
    (error) => assert.fail(String(error)),
  );
  controller.setEnabled(true);
  controller.request();
  controller.request();
  assert.equal(calls, 1);
  release();
  await flush();
  assert.equal(calls, 2);
  controller.stop();
});

test("registration pauses offline/in background and stops completely on logout", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let calls = 0;
  const controller = createPushRegistrationController(
    async () => {
      calls++;
      throw new Error("network");
    },
    () => undefined,
  );
  controller.setEnabled(true);
  await flush();
  controller.setEnabled(false);
  t.mock.timers.tick(60_000);
  assert.equal(calls, 1);
  controller.setEnabled(true);
  await flush();
  assert.equal(calls, 2);
  controller.stop();
  t.mock.timers.tick(60_000);
  controller.request();
  assert.equal(calls, 2);
});

test("a hung Expo token request times out and late completion cannot resume registration", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let release!: (token: string) => void;
  let registered = false;
  const registration = withPushTokenTimeout(
    new Promise<string>((resolve) => {
      release = resolve;
    }),
  ).then(() => {
    registered = true;
  });
  const rejected = assert.rejects(registration, /timed out/);
  t.mock.timers.tick(15_000);
  await rejected;
  release("late-token");
  await flush();
  assert.equal(registered, false);
});
