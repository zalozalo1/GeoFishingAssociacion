import assert from "node:assert/strict";
import test from "node:test";

import {
  chatMediaAspectRatio,
  parseChatMediaRouteImages,
  serializeChatMediaRouteImages,
} from "./chat-media-route";

test("chat media route data keeps only the authenticated image lookup contract", () => {
  const encoded = serializeChatMediaRouteImages([
    {
      id: "first",
      fileName: "first.png",
      contentType: "image/png",
      width: 1200,
      height: 800,
    },
    {
      id: "second",
      fileName: "second.webp",
      contentType: "image/webp",
      width: null,
      height: null,
    },
  ]);
  assert.deepEqual(parseChatMediaRouteImages(encoded), [
    {
      id: "first",
      fileName: "first.png",
      contentType: "image/png",
      width: 1200,
      height: 800,
    },
    {
      id: "second",
      fileName: "second.webp",
      contentType: "image/webp",
      width: null,
      height: null,
    },
  ]);
});

test("malformed, duplicate, and excessive media route entries are refused", () => {
  const encoded = JSON.stringify([
    null,
    { id: "", width: 10, height: 10 },
    { id: "one", width: -1, height: "bad" },
    { id: "one", width: 10, height: 10 },
    { id: "two" },
    { id: "three" },
    { id: "four" },
    { id: "five" },
  ]);
  assert.deepEqual(parseChatMediaRouteImages(encoded), [
    {
      id: "one",
      fileName: "one.jpg",
      contentType: "image/jpeg",
      width: null,
      height: null,
    },
    {
      id: "two",
      fileName: "two.jpg",
      contentType: "image/jpeg",
      width: null,
      height: null,
    },
    {
      id: "three",
      fileName: "three.jpg",
      contentType: "image/jpeg",
      width: null,
      height: null,
    },
    {
      id: "four",
      fileName: "four.jpg",
      contentType: "image/jpeg",
      width: null,
      height: null,
    },
  ]);
  assert.deepEqual(parseChatMediaRouteImages("not json"), []);
});

test("chat photos preserve normal ratios and clamp extreme shapes", () => {
  const image = {
    fileName: "photo.jpg",
    contentType: "image/jpeg",
  } as const;
  assert.equal(
    chatMediaAspectRatio({ ...image, id: "normal", width: 1200, height: 800 }),
    1.5,
  );
  assert.equal(
    chatMediaAspectRatio({ ...image, id: "tall", width: 100, height: 1000 }),
    3 / 4,
  );
  assert.equal(
    chatMediaAspectRatio({ ...image, id: "wide", width: 3000, height: 300 }),
    16 / 9,
  );
  assert.equal(
    chatMediaAspectRatio({ ...image, id: "unknown", width: null, height: null }),
    4 / 3,
  );
});
