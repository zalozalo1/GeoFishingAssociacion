import assert from "node:assert/strict";
import test from "node:test";

import {
  CHAT_IMAGE_GRID_CELL_SIZE,
  chatImageGridFrameHeight,
  chatMediaFrameSize,
} from "./chat-image-layout";

test("single chat media frames preserve ordinary aspect ratios", () => {
  assert.deepEqual(chatMediaFrameSize(1200, 1200), {
    width: 258,
    height: 258,
  });
  assert.deepEqual(chatMediaFrameSize(1200, 900), {
    width: 258,
    height: 194,
  });
  assert.deepEqual(chatMediaFrameSize(900, 1200), {
    width: 240,
    height: 320,
  });
  assert.deepEqual(chatMediaFrameSize(1080, 1920), {
    width: 180,
    height: 320,
  });
});

test("single chat media frames cap size and clamp extreme dimensions", () => {
  assert.deepEqual(chatMediaFrameSize(4000, 500), {
    width: 258,
    height: 129,
  });
  assert.deepEqual(chatMediaFrameSize(500, 4000), {
    width: 160,
    height: 320,
  });
  assert.deepEqual(chatMediaFrameSize(null, null), {
    width: 258,
    height: 194,
  });
  assert.deepEqual(chatMediaFrameSize(Number.NaN, 100), {
    width: 258,
    height: 194,
  });
});

test("compact chat image grids have an explicit complete-row height", () => {
  assert.equal(CHAT_IMAGE_GRID_CELL_SIZE, 128);
  assert.equal(chatImageGridFrameHeight(2), 128);
  assert.equal(chatImageGridFrameHeight(3), 258);
  assert.equal(chatImageGridFrameHeight(4), 258);
});
