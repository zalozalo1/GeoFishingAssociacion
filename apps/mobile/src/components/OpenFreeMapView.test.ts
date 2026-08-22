import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('./OpenFreeMapView.tsx', import.meta.url), 'utf8');

test('map canvas resizes after its native full-screen container changes size', () => {
  assert.match(source, /\{ type: 'resize' \}/);
  assert.match(source, /ResizeObserver/);
  assert.match(source, /map\.resize\(\)/);
  assert.match(source, /onLayout=.*sendCommand\(\{ type: 'resize' \}\)/);
});

test('the current-location dot and its accuracy halo survive a map reload', () => {
  assert.match(source, /\{ type: 'userLocation', location: userLocationRef\.current \}/);
  assert.match(source, /setUserLocation\(pendingUserLocation\)/);
  assert.match(source, /user-location-core/);
  assert.match(source, /'fill-color': '#1a73e8'/);
});

test('map WebView blocks arbitrary top-level navigation', () => {
  assert.doesNotMatch(source, /originWhitelist=\{\['\*'\]\}/);
  assert.match(source, /onShouldStartLoadWithRequest=.*isMapDocumentNavigation/);
  assert.match(source, /originWhitelist=\{\['about:blank', 'https:\/\/openfreemap\.org'\]\}/);
});
