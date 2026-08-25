import assert from 'node:assert/strict';
import test from 'node:test';

import {
  longitudeSpan,
  normalizeViewport,
  viewportCovers,
  viewportContains,
  viewportKey,
  wrapLongitude,
} from './map-viewport';

test('a normalized window covers more than the screen reported', () => {
  const reported = { south: 41.6, north: 41.8, west: 44.7, east: 44.9 };
  const window = normalizeViewport(reported);

  assert.ok(window);
  assert.ok(window.south < reported.south);
  assert.ok(window.north > reported.north);
  assert.ok(window.west < reported.west);
  assert.ok(window.east > reported.east);
});

test('panning within one grid cell keeps asking for the same window', () => {
  const first = normalizeViewport({ south: 41.6, north: 41.8, west: 44.7, east: 44.9 });
  const nudged = normalizeViewport({ south: 41.601, north: 41.801, west: 44.701, east: 44.901 });

  assert.equal(viewportKey(first), viewportKey(nudged));
});

test('panning far enough asks for a different window', () => {
  const first = normalizeViewport({ south: 41.6, north: 41.8, west: 44.7, east: 44.9 });
  const moved = normalizeViewport({ south: 43.6, north: 43.8, west: 46.7, east: 46.9 });

  assert.notEqual(viewportKey(first), viewportKey(moved));
});

test('a padded request is reused until the visible camera leaves it', () => {
  const requested = normalizeViewport({ south: 41.6, north: 41.8, west: 44.7, east: 44.9 });

  assert.ok(requested);
  assert.ok(viewportCovers(
    requested,
    { south: 41.61, north: 41.81, west: 44.71, east: 44.91 },
  ));
  assert.equal(viewportCovers(
    requested,
    { south: 41.9, north: 42.1, west: 45, east: 45.2 },
  ), false);
});

test('coverage understands windows crossing the antimeridian', () => {
  const requested = { south: 5, north: 15, west: 170, east: -170 };

  assert.ok(viewportCovers(requested, { south: 6, north: 14, west: 175, east: -175 }));
  assert.equal(
    viewportCovers(requested, { south: 6, north: 14, west: -160, east: 160 }),
    false,
  );
});

test('a window straddling the antimeridian keeps its wrap', () => {
  const window = normalizeViewport({ south: 5, north: 15, west: 179, east: -179 });

  assert.ok(window);
  // The west edge stays numerically east of the east edge: that is the wrap, not an error.
  assert.ok(window.west > window.east);
  assert.ok(viewportContains(window, { latitude: 10, longitude: 179.5 }));
  assert.ok(viewportContains(window, { latitude: 10, longitude: -179.5 }));
  assert.equal(viewportContains(window, { latitude: 10, longitude: 0 }), false);
});

test('a viewport wide enough to cover the planet asks for the whole planet', () => {
  const window = normalizeViewport({ south: -80, north: 80, west: -170, east: 170 });

  assert.deepEqual(window, { south: -90, north: 90, west: -180, east: 180 });
});

test('latitude never leaves the poles behind', () => {
  const window = normalizeViewport({ south: -89, north: 89, west: -10, east: 10 });

  assert.ok(window);
  assert.ok(window.south >= -90);
  assert.ok(window.north <= 90);
});

test('an unmeasurable viewport is refused rather than guessed at', () => {
  assert.equal(normalizeViewport({ south: NaN, north: 1, west: 0, east: 1 }), null);
  assert.equal(normalizeViewport({ south: 10, north: 5, west: 0, east: 1 }), null);
  assert.equal(viewportKey(null), 'all');
});

test('longitude arithmetic folds back onto the globe', () => {
  assert.equal(wrapLongitude(190), -170);
  assert.equal(wrapLongitude(-190), 170);
  assert.equal(longitudeSpan({ south: 0, north: 1, west: 179, east: -179 }), 2);
  assert.equal(longitudeSpan({ south: 0, north: 1, west: -10, east: 10 }), 20);
});

test('containment respects the ordinary, unwrapped case', () => {
  const window = { south: 41, north: 42, west: 44, east: 45 };

  assert.ok(viewportContains(window, { latitude: 41.5, longitude: 44.5 }));
  assert.equal(viewportContains(window, { latitude: 41.5, longitude: 46 }), false);
  assert.equal(viewportContains(window, { latitude: 40, longitude: 44.5 }), false);
});
