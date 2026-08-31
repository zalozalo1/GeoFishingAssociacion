import assert from "node:assert/strict";
import test from "node:test";

import {
  CHAT_MAX_IMAGE_BYTES,
  ChatMediaError,
  normalizeAttachmentFileName,
  resolveFileMimeType,
  validateChatAttachment,
  validateChatAttachmentSet,
  type ChatAttachmentMetadata,
} from "./chat-media-policy";

function image(byteSize = 1024): ChatAttachmentMetadata {
  return {
    kind: "image",
    fileName: "photo.jpg",
    mimeType: "image/jpeg",
    byteSize,
    width: 1200,
    height: 800,
    durationMs: null,
  };
}

function errorCode(action: () => void): string | null {
  try {
    action();
    return null;
  } catch (error) {
    assert.ok(error instanceof ChatMediaError);
    return error.code;
  }
}

test("chat attachment limits accept exact boundaries and reject one byte over", () => {
  validateChatAttachment(image(CHAT_MAX_IMAGE_BYTES));
  assert.equal(
    errorCode(() => validateChatAttachment(image(CHAT_MAX_IMAGE_BYTES + 1))),
    "image_size",
  );
  validateChatAttachmentSet([image(), image(), image(), image()]);
  assert.equal(
    errorCode(() =>
      validateChatAttachmentSet([image(), image(), image(), image(), image()]),
    ),
    "attachment_count",
  );
});

test("heavy media cannot be mixed with another attachment", () => {
  const video: ChatAttachmentMetadata = {
    kind: "video",
    fileName: "clip.mp4",
    mimeType: "video/mp4",
    byteSize: 1024,
    width: 1280,
    height: 720,
    durationMs: 10_000,
  };
  assert.equal(
    errorCode(() => validateChatAttachmentSet([video, image()])),
    "attachment_mix",
  );
});

test("file policy is narrow and display names cannot retain path or bidi controls", () => {
  assert.equal(resolveFileMimeType(null, "notes.csv"), "text/csv");
  assert.equal(resolveFileMimeType("text/html", "page.html"), null);
  const normalized = normalizeAttachmentFileName("../folder\\report.pdf", "attachment.pdf");
  assert.equal(normalized.includes("/"), false);
  assert.equal(normalized.includes("\\"), false);
  assert.ok(normalized.endsWith("report.pdf"));
  assert.equal(
    normalizeAttachmentFileName("invoice\u202Efdp.pdf", "attachment.pdf"),
    "invoicefdp.pdf",
  );
});
