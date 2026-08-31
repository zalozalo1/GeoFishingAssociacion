import assert from "node:assert/strict";
import test from "node:test";

import {
  mapChatMessageDto,
  mapChatSocketTicketDto,
  type ChatMessageDto,
} from "./chat-contract";

test("message mapping keeps attachment metadata and supports legacy text responses", () => {
  const base = {
    id: "10000000-0000-4000-8000-000000000001",
    chat_id: "20000000-0000-4000-8000-000000000002",
    sender: {
      id: "30000000-0000-4000-8000-000000000003",
      name: "Member",
      avatar_media_id: null,
      avatar_updated_at: null,
    },
    body: null,
    reply_to: null,
    message_sequence: 1,
    version: 1,
    created_at: "2026-08-30T10:00:00.000Z",
    updated_at: "2026-08-30T10:00:00.000Z",
    unsent_at: null,
    reactions: [],
    viewer_reaction: null,
    seen_by_user_ids: [],
  } satisfies ChatMessageDto;
  assert.deepEqual(mapChatMessageDto(base).attachments, []);
  const mapped = mapChatMessageDto({
    ...base,
    attachments: [
      {
        id: "40000000-0000-4000-8000-000000000004",
        kind: "voice",
        file_name: "voice.m4a",
        content_type: "audio/mp4",
        byte_size: 1234,
        width: null,
        height: null,
        duration_ms: 2500,
      },
    ],
  });
  assert.deepEqual(mapped.attachments[0], {
    id: "40000000-0000-4000-8000-000000000004",
    kind: "voice",
    fileName: "voice.m4a",
    contentType: "audio/mp4",
    byteSize: 1234,
    width: null,
    height: null,
    durationMs: 2500,
  });
});

test("an unavailable realtime capability selects REST polling without a socket", () => {
  assert.deepEqual(mapChatSocketTicketDto({ realtime_available: false }), {
    realtimeAvailable: false,
  });
});

test("current and rolling-deployment socket tickets select WebSocket realtime", () => {
  const fields = {
    socket_url: "wss://api.example.test/api/v1/chat-socket/room",
    ticket: "secret",
    expires_at: "2026-08-27T12:00:00Z",
  };
  const expected = {
    realtimeAvailable: true,
    socketUrl: fields.socket_url,
    ticket: fields.ticket,
    expiresAt: fields.expires_at,
  };
  assert.deepEqual(
    mapChatSocketTicketDto({ realtime_available: true, ...fields }),
    expected,
  );
  assert.deepEqual(mapChatSocketTicketDto(fields), expected);
});
