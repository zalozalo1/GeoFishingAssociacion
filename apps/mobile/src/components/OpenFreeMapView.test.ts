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

test('the map reports the window it settles on so a screen can load by region', () => {
  // The opening view is announced outright: a map nobody has touched still has spots
  // under it, and no gesture will ever report that first window.
  assert.match(source, /post\(\{ type: 'ready' \}\);[\s\S]{0,240}?reportViewport\(\);/);
  assert.match(source, /map\.on\('moveend',[\s\S]{0,180}?scheduleViewportReport\(\)/);
  assert.match(source, /VIEWPORT_SETTLE_MS = 650/);
  // A camera zoomed past one full turn of the globe describes the whole world instead of
  // edges that would ask for a window wider than the planet.
  assert.match(source, /var whole = !\(east - west < 360\)/);
  assert.match(source, /onViewportChange\?\.\(message\)/);
});

test('map WebView blocks arbitrary top-level navigation', () => {
  assert.doesNotMatch(source, /originWhitelist=\{\['\*'\]\}/);
  assert.match(source, /onShouldStartLoadWithRequest=.*isMapDocumentNavigation/);
  assert.match(source, /originWhitelist=\{\['about:blank', 'https:\/\/openfreemap\.org'\]\}/);
});

test('canonical points use MapLibre clustering and update through setData', () => {
  assert.match(source, /clusterRadius: 56/);
  assert.match(source, /clusterMaxZoom: CLUSTER_MAX_ZOOM/);
  assert.match(source, /source\.setData\(collection\)/);
  assert.match(source, /id: CLUSTER_LAYER/);
  assert.match(source, /id: CLUSTER_POINT_LAYER/);
  assert.match(source, /event\.sourceId === CLUSTER_SOURCE && event\.isSourceLoaded/);
  assert.match(source, /getClusterExpansionZoom\(clusterId\)/);
  assert.match(source, /getClusterLeaves\(clusterId, leafCount, 0\)/);
  assert.match(source, /exactOverlap/);
  assert.match(source, /zoom <= map\.getMaxZoom\(\)/);
  assert.match(source, /className = clustered \? 'cluster-marker'/);
  assert.match(source, /'map-marker spot-point-marker'/);
  assert.match(source, /anchor: clustered \? 'center' : 'bottom'/);
  assert.match(source, /pin\.className = 'map-marker-pin'/);
});

test('HTML cluster markers update on settled/source events rather than every render frame', () => {
  assert.doesNotMatch(source, /map\.on\('render', updateClusterMarkers\)/);
  assert.match(source, /requestAnimationFrame/);
  assert.match(source, /scheduleClusterMarkerUpdate\(\)/);
});

test('maximum-zoom overlaps cross the WebView boundary as stable spot ids', () => {
  assert.match(source, /type: 'clusterLeaves'/);
  assert.match(source, /ids: leaves\.map/);
  assert.match(source, /onClusterLeaves\?\.\(message\.ids\)/);
});
