import assert from 'node:assert/strict';
import test from 'node:test';

import {
  clampPhotoAspectRatio,
  MAX_PHOTO_ASPECT_RATIO,
  MIN_PHOTO_ASPECT_RATIO,
  recallPhotoAspectRatio,
  rememberPhotoAspectRatio,
} from './photo-aspect';

test('a journal photo keeps its own shape instead of a fixed frame', () => {
  assert.equal(clampPhotoAspectRatio(1600, 1200), 4 / 3);
  assert.equal(clampPhotoAspectRatio(1080, 1080), 1);
  assert.equal(clampPhotoAspectRatio(1200, 1500), 0.8);
});

test('extreme panoramas and towers are clamped so one photo cannot swallow the feed', () => {
  assert.equal(clampPhotoAspectRatio(4000, 800), MAX_PHOTO_ASPECT_RATIO);
  assert.equal(clampPhotoAspectRatio(800, 4000), MIN_PHOTO_ASPECT_RATIO);
});

test('unusable dimensions leave the caller on its fallback ratio', () => {
  assert.equal(clampPhotoAspectRatio(0, 1200), null);
  assert.equal(clampPhotoAspectRatio(1600, Number.NaN), null);
  assert.equal(clampPhotoAspectRatio(undefined, undefined), null);
});

test('a resolved ratio is remembered so a recycled row renders at its final height', () => {
  assert.equal(recallPhotoAspectRatio('user:photo:1'), null);
  rememberPhotoAspectRatio('user:photo:1', 0.8);
  assert.equal(recallPhotoAspectRatio('user:photo:1'), 0.8);
});
