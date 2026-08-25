import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';

import { colors, radii, spacing } from '@/constants/theme';
import { useTranslation } from '@/i18n/use-translation';
import type { MapViewport } from '@/services/map-viewport';

/** The window the camera settled on, as the map itself measured it. */
export interface MapViewportReport extends MapViewport {
  zoom: number;
}

export interface MapCoordinate {
  latitude: number;
  longitude: number;
}

export interface OpenFreeMapMarker extends MapCoordinate {
  id: string;
  label: string;
  color: string;
  draggable?: boolean;
  selected?: boolean;
}

/** A canonical location rendered by MapLibre's clustered GeoJSON source. */
export interface OpenFreeMapClusterPoint extends MapCoordinate {
  id: string;
  label: string;
}

export interface MapUserLocation extends MapCoordinate {
  /** Radius in metres drawn as the translucent halo around the dot. */
  accuracy?: number | null;
}

export interface OpenFreeMapHandle {
  focusCoordinates: (coordinates: MapCoordinate[], singleMarkerZoom?: number) => void;
}

interface OpenFreeMapViewProps {
  accessibilityLabel: string;
  markers: OpenFreeMapMarker[];
  clusterPoints?: OpenFreeMapClusterPoint[];
  userLocation?: MapUserLocation | null;
  onMapPress?: (coordinate: MapCoordinate) => void;
  onMarkerDragEnd?: (id: string, coordinate: MapCoordinate) => void;
  onMarkerPress?: (id: string) => void;
  onClusterPointPress?: (id: string) => void;
  /** Exact/maximum-zoom overlaps that need a native, screen-reader-friendly chooser. */
  onClusterLeaves?: (ids: string[]) => void;
  /**
   * Called once per settled gesture with the window now on screen.
   *
   * A screen that loads its markers by region listens here instead of holding everything
   * at once. It fires for the opening view too, so nothing has to be touched first.
   */
  onViewportChange?: (viewport: MapViewportReport) => void;
}

type MapCommand =
  | { type: 'focus'; coordinates: MapCoordinate[]; singleMarkerZoom: number }
  | { type: 'markers'; markers: OpenFreeMapMarker[] }
  | { type: 'clusterPoints'; points: OpenFreeMapClusterPoint[] }
  | { type: 'resize' }
  | { type: 'userLocation'; location: MapUserLocation | null };

type MapMessage =
  | { type: 'error' }
  | { type: 'mapPress'; latitude: number; longitude: number }
  | { type: 'markerDragEnd'; id: string; latitude: number; longitude: number }
  | { type: 'markerPress'; id: string }
  | { type: 'clusterPointPress'; id: string }
  | { type: 'clusterLeaves'; ids: string[] }
  | { type: 'openAttribution'; url: string }
  | { type: 'ready' }
  | ({ type: 'viewport' } & MapViewportReport);

const ATTRIBUTION_URLS = new Set([
  'https://openfreemap.org/',
  'https://openmaptiles.org/',
  'https://www.openstreetmap.org/copyright',
]);

const MAP_DOCUMENT = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />
  <link
    href="https://unpkg.com/maplibre-gl@5.24.0/dist/maplibre-gl.css"
    rel="stylesheet"
    onerror="this.onerror=null;this.href='https://cdn.jsdelivr.net/npm/maplibre-gl@5.24.0/dist/maplibre-gl.css'"
  />
  <style>
    html, body, #map {
      width: 100%;
      height: 100%;
      margin: 0;
      overflow: hidden;
      background: #dceeea;
    }

    body {
      -webkit-user-select: none;
      user-select: none;
    }

    .maplibregl-map {
      position: relative;
      overflow: hidden;
      -webkit-tap-highlight-color: transparent;
    }

    .maplibregl-canvas-container,
    .maplibregl-canvas {
      position: absolute;
      inset: 0;
    }

    .maplibregl-canvas-container.maplibregl-interactive {
      cursor: grab;
      -webkit-user-select: none;
      user-select: none;
    }

    .map-marker {
      position: absolute;
      top: 0;
      left: 0;
      width: 44px;
      height: 50px;
      margin: 0;
      padding: 0;
      border: 0;
      outline: 0;
      background: transparent;
      cursor: pointer;
    }

    .map-marker.selected {
      z-index: 1;
    }

    .map-marker-pin {
      position: absolute;
      top: 5px;
      left: 8px;
      width: 28px;
      height: 28px;
      box-sizing: border-box;
      border: 3px solid #ffffff;
      border-radius: 50% 50% 50% 7px;
      background: var(--marker-color, #087e79);
      box-shadow: 0 3px 8px rgba(16, 47, 58, 0.35);
      transform: rotate(-45deg);
      transition: width 120ms ease, height 120ms ease, left 120ms ease, top 120ms ease;
    }

    .map-marker-dot {
      position: absolute;
      top: 14px;
      left: 17px;
      width: 10px;
      height: 10px;
      border-radius: 50%;
      background: #ffffff;
      pointer-events: none;
    }

    .map-marker.selected .map-marker-pin {
      top: 2px;
      left: 5px;
      width: 34px;
      height: 34px;
      border-width: 4px;
      box-shadow: 0 4px 11px rgba(16, 47, 58, 0.45);
    }

    .map-marker.selected .map-marker-dot {
      top: 13px;
      left: 16px;
      width: 12px;
      height: 12px;
    }

    .cluster-marker {
      min-width: 44px;
      height: 44px;
      padding: 0 10px;
      border: 3px solid #ffffff;
      border-radius: 22px;
      color: #ffffff;
      background: #087e79;
      box-shadow: 0 3px 9px rgba(16, 47, 58, 0.38);
      font: 800 14px/1 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      cursor: pointer;
    }

    .spot-point-marker {
      --marker-color: #087e79;
    }

    .user-location {
      position: absolute;
      top: 0;
      left: 0;
      width: 28px;
      height: 28px;
      pointer-events: none;
    }

    .user-location-halo {
      position: absolute;
      inset: 0;
      border-radius: 50%;
      background: rgba(26, 115, 232, 0.28);
      transform: scale(0.55);
      animation: user-location-pulse 2.4s ease-out infinite;
    }

    .user-location-core {
      position: absolute;
      inset: 5px;
      box-sizing: border-box;
      border: 3px solid #ffffff;
      border-radius: 50%;
      background: #1a73e8;
      box-shadow: 0 2px 6px rgba(16, 47, 58, 0.45);
    }

    @keyframes user-location-pulse {
      0% { transform: scale(0.55); opacity: 0.85; }
      70% { transform: scale(1.9); opacity: 0; }
      100% { transform: scale(1.9); opacity: 0; }
    }

    @media (prefers-reduced-motion: reduce) {
      .user-location-halo { animation: none; opacity: 0.5; }
    }

    .map-attribution {
      position: absolute;
      z-index: 2;
      right: 4px;
      bottom: 3px;
      max-width: calc(100% - 8px);
      padding: 2px 5px;
      border-radius: 4px;
      background: rgba(255, 255, 255, 0.88);
      color: #244953;
      font: 10px/14px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      text-align: right;
    }

    .map-attribution a {
      color: #075c5a;
      text-decoration: none;
    }
  </style>
</head>
<body>
  <div id="map"></div>
  <div class="map-attribution" aria-label="Map attribution">
    <a href="https://openfreemap.org/" data-attribution-url="https://openfreemap.org/">OpenFreeMap</a>
    &middot; &copy; <a href="https://openmaptiles.org/" data-attribution-url="https://openmaptiles.org/">OpenMapTiles</a>
    &middot; Data &copy; <a href="https://www.openstreetmap.org/copyright" data-attribution-url="https://www.openstreetmap.org/copyright">OpenStreetMap</a>
  </div>

  <script>
    (function () {
      'use strict';

      var GEORGIA_CENTER = [43.52, 42.18];
      var bootStarted = false;
      var loadTimer = null;
      var loaded = false;
      var map = null;
      var resizeObserver = null;
      var mapMarkers = new Map();
      var pendingFocus = null;
      var pendingMarkers = [];
      var pendingClusterPoints = [];
      var clusterMarkers = new Map();
      var CLUSTER_SOURCE = 'canonical-spots';
      var CLUSTER_LAYER = 'canonical-spots-clusters';
      var CLUSTER_POINT_LAYER = 'canonical-spots-points';
      var CLUSTER_MAX_ZOOM = 20;
      var pendingUserLocation = null;
      var userMarker = null;
      var ACCURACY_SOURCE = 'user-accuracy';
      var ACCURACY_MAX_METERS = 4000;
      var EARTH_RADIUS_M = 6378137;
      var viewportTimer = null;
      var clusterMarkerFrame = null;
      var VIEWPORT_SETTLE_MS = 650;

      function post(message) {
        if (window.ReactNativeWebView) {
          window.ReactNativeWebView.postMessage(JSON.stringify(message));
        }
      }

      function isCoordinate(value) {
        return value
          && Number.isFinite(value.latitude)
          && Number.isFinite(value.longitude)
          && value.latitude >= -90
          && value.latitude <= 90
          && value.longitude >= -180
          && value.longitude <= 180;
      }

      function removeMarkers() {
        mapMarkers.forEach(function (marker) { marker.remove(); });
        mapMarkers.clear();
      }

      function replaceMarkers(markers) {
        pendingMarkers = Array.isArray(markers) ? markers : [];
        if (!loaded || !map) return;

        removeMarkers();
        pendingMarkers.forEach(function (item) {
          if (!item || !isCoordinate(item) || typeof item.id !== 'string') return;

          var element = document.createElement('button');
          element.className = 'map-marker' + (item.selected ? ' selected' : '');
          element.type = 'button';
          element.setAttribute('aria-label', item.label || 'Fishing spot');
          element.title = item.label || 'Fishing spot';
          element.style.setProperty('--marker-color', item.color || '#087e79');

          var pin = document.createElement('span');
          pin.className = 'map-marker-pin';
          var dot = document.createElement('span');
          dot.className = 'map-marker-dot';
          element.appendChild(pin);
          element.appendChild(dot);
          element.addEventListener('click', function (event) {
            event.preventDefault();
            event.stopPropagation();
            post({ type: 'markerPress', id: item.id });
          });

          var marker = new window.maplibregl.Marker({
            anchor: 'bottom',
            draggable: Boolean(item.draggable),
            element: element,
          })
            .setLngLat([item.longitude, item.latitude])
            .addTo(map);

          if (item.draggable) {
            marker.on('dragend', function () {
              var position = marker.getLngLat();
              post({
                type: 'markerDragEnd',
                id: item.id,
                latitude: position.lat,
                longitude: position.lng,
              });
            });
          }

          mapMarkers.set(item.id, marker);
        });
      }

      function clusterCollection(points) {
        return {
          type: 'FeatureCollection',
          features: (Array.isArray(points) ? points : []).filter(isCoordinate).map(function (item) {
            return {
              type: 'Feature',
              id: item.id,
              properties: { id: item.id, label: item.label || 'Fishing spot' },
              geometry: { type: 'Point', coordinates: [item.longitude, item.latitude] },
            };
          }),
        };
      }

      function removeClusterMarkers() {
        clusterMarkers.forEach(function (marker) { marker.remove(); });
        clusterMarkers.clear();
      }

      function openCluster(clusterId) {
        var source = map && map.getSource(CLUSTER_SOURCE);
        if (!source) return;
        var feature = map.querySourceFeatures(CLUSTER_SOURCE).find(function (candidate) {
          return candidate.properties && candidate.properties.cluster_id === clusterId;
        });
        Promise.resolve(source.getClusterExpansionZoom(clusterId)).then(function (zoom) {
          if (zoom <= CLUSTER_MAX_ZOOM) {
            if (feature) map.easeTo({ center: feature.geometry.coordinates, zoom: zoom, duration: 350 });
            return;
          }
          var leafCount = feature && feature.properties
            ? Math.max(1, Number(feature.properties.point_count || 1))
            : 20;
          return Promise.resolve(source.getClusterLeaves(clusterId, leafCount, 0)).then(function (leaves) {
            var first = leaves[0] && leaves[0].geometry && leaves[0].geometry.coordinates;
            var exactOverlap = Boolean(first) && leaves.every(function (leaf) {
              var coordinates = leaf.geometry && leaf.geometry.coordinates;
              return coordinates
                && Math.abs(coordinates[0] - first[0]) < 1e-10
                && Math.abs(coordinates[1] - first[1]) < 1e-10;
            });
            // clusterMaxZoom 20 means ordinary close points can still expand at z21. Zoom
            // those apart; only coordinates that genuinely coincide need the native sheet.
            if (!exactOverlap && feature && zoom <= map.getMaxZoom()) {
              map.easeTo({ center: feature.geometry.coordinates, zoom: zoom, duration: 350 });
              return;
            }
            post({
              type: 'clusterLeaves',
              ids: leaves.map(function (leaf) { return String(leaf.properties.id); }),
            });
          });
        }).catch(function () { post({ type: 'error' }); });
      }

      function updateClusterMarkers() {
        if (!loaded || !map || !map.getSource(CLUSTER_SOURCE)) return;
        var features = map.querySourceFeatures(CLUSTER_SOURCE);
        var seen = new Set();
        var next = new Map();
        features.forEach(function (feature) {
          if (!feature.geometry || feature.geometry.type !== 'Point' || !feature.properties) return;
          var clustered = Boolean(feature.properties.cluster);
          var key = clustered
            ? 'cluster:' + String(feature.properties.cluster_id)
            : 'point:' + String(feature.properties.id);
          if (seen.has(key)) return;
          seen.add(key);

          var existing = clusterMarkers.get(key);
          if (existing) {
            existing.setLngLat(feature.geometry.coordinates);
            next.set(key, existing);
            clusterMarkers.delete(key);
            return;
          }
          var element = document.createElement('button');
          element.type = 'button';
          element.className = clustered ? 'cluster-marker' : 'map-marker spot-point-marker';
          if (clustered) {
            var count = Number(feature.properties.point_count || 0);
            element.textContent = String(count);
            element.setAttribute('aria-label', count + ' fishing spots. Zoom in or choose spots here.');
          } else {
            element.setAttribute('aria-label', String(feature.properties.label || 'Fishing spot'));
            element.title = String(feature.properties.label || 'Fishing spot');
            var pin = document.createElement('span');
            pin.className = 'map-marker-pin';
            var dot = document.createElement('span');
            dot.className = 'map-marker-dot';
            element.appendChild(pin);
            element.appendChild(dot);
          }
          element.addEventListener('click', function (event) {
            event.preventDefault();
            event.stopPropagation();
            if (clustered) openCluster(Number(feature.properties.cluster_id));
            else post({ type: 'clusterPointPress', id: String(feature.properties.id) });
          });
          var marker = new window.maplibregl.Marker({
            anchor: clustered ? 'center' : 'bottom',
            element: element,
          })
            .setLngLat(feature.geometry.coordinates)
            .addTo(map);
          next.set(key, marker);
        });
        clusterMarkers.forEach(function (marker) { marker.remove(); });
        clusterMarkers = next;
      }

      function scheduleClusterMarkerUpdate() {
        if (clusterMarkerFrame !== null) return;
        clusterMarkerFrame = window.requestAnimationFrame(function () {
          clusterMarkerFrame = null;
          updateClusterMarkers();
        });
      }

      function replaceClusterPoints(points) {
        pendingClusterPoints = Array.isArray(points) ? points : [];
        if (!loaded || !map) return;
        var collection = clusterCollection(pendingClusterPoints);
        var source = map.getSource(CLUSTER_SOURCE);
        if (source) {
          source.setData(collection);
        } else {
          map.addSource(CLUSTER_SOURCE, {
            type: 'geojson', data: collection, cluster: true, clusterRadius: 56,
            clusterMaxZoom: CLUSTER_MAX_ZOOM,
          });
          // A style layer must consume a source for MapLibre to keep its visible tiles
          // loaded. These circles are also a visual fallback underneath the accessible
          // HTML buttons; the buttons remain the interactive and screen-reader surface.
          map.addLayer({
            id: CLUSTER_LAYER,
            type: 'circle',
            source: CLUSTER_SOURCE,
            filter: ['has', 'point_count'],
            paint: {
              'circle-color': '#087e79',
              'circle-radius': ['step', ['get', 'point_count'], 19, 10, 22, 30, 25],
              'circle-stroke-color': '#ffffff',
              'circle-stroke-width': 3,
            },
          });
          map.addLayer({
            id: CLUSTER_POINT_LAYER,
            type: 'circle',
            source: CLUSTER_SOURCE,
            filter: ['!', ['has', 'point_count']],
            paint: {
              'circle-color': '#087e79',
              'circle-radius': 9,
              'circle-opacity': 0.01,
              'circle-stroke-color': '#ffffff',
              'circle-stroke-opacity': 0.01,
              'circle-stroke-width': 1,
            },
          });
        }
        map.once('idle', scheduleClusterMarkerUpdate);
      }

      function focusCoordinates(coordinates, singleMarkerZoom) {
        pendingFocus = {
          coordinates: Array.isArray(coordinates) ? coordinates.filter(isCoordinate) : [],
          singleMarkerZoom: Number.isFinite(singleMarkerZoom) ? singleMarkerZoom : 13.5,
        };
        if (!loaded || !map) return;

        var points = pendingFocus.coordinates;
        if (points.length === 0) {
          map.easeTo({ center: GEORGIA_CENTER, zoom: 6.2, duration: 350 });
          return;
        }

        if (points.length === 1) {
          map.easeTo({
            center: [points[0].longitude, points[0].latitude],
            zoom: pendingFocus.singleMarkerZoom,
            duration: 350,
          });
          return;
        }

        var bounds = new window.maplibregl.LngLatBounds();
        points.forEach(function (point) { bounds.extend([point.longitude, point.latitude]); });
        map.fitBounds(bounds, {
          padding: { top: 70, right: 55, bottom: 70, left: 55 },
          maxZoom: 13.5,
          duration: 350,
        });
      }

      function wrapLongitude(value) {
        return ((value + 180) % 360 + 360) % 360 - 180;
      }

      function reportViewport() {
        if (!loaded || !map) return;
        var bounds = map.getBounds();
        var west = bounds.getWest();
        var east = bounds.getEast();
        // Zoomed far enough out the camera sees past one full turn of the globe. Reporting
        // the raw edges then would describe a window wider than the world.
        var whole = !(east - west < 360);
        post({
          type: 'viewport',
          north: Math.min(90, bounds.getNorth()),
          south: Math.max(-90, bounds.getSouth()),
          west: whole ? -180 : wrapLongitude(west),
          east: whole ? 180 : wrapLongitude(east),
          zoom: map.getZoom(),
        });
      }

      // A moveend already fires once per gesture rather than per frame, but native pinch
      // inertia can leave a tail of them. Wait past that tail before reporting one window.
      function scheduleViewportReport() {
        if (viewportTimer) window.clearTimeout(viewportTimer);
        viewportTimer = window.setTimeout(function () {
          viewportTimer = null;
          reportViewport();
        }, VIEWPORT_SETTLE_MS);
      }

      function accuracyRing(location) {
        var radius = Math.min(location.accuracy, ACCURACY_MAX_METERS);
        var latitudeSpan = (radius / EARTH_RADIUS_M) * (180 / Math.PI);
        var longitudeSpan = latitudeSpan / Math.max(0.01, Math.cos(location.latitude * Math.PI / 180));
        var ring = [];
        for (var step = 0; step <= 64; step += 1) {
          var angle = (step / 64) * 2 * Math.PI;
          ring.push([
            location.longitude + longitudeSpan * Math.cos(angle),
            location.latitude + latitudeSpan * Math.sin(angle),
          ]);
        }
        return {
          type: 'FeatureCollection',
          features: [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } }],
        };
      }

      function drawAccuracy(collection) {
        var source = map.getSource(ACCURACY_SOURCE);
        if (source) {
          source.setData(collection);
          return;
        }
        map.addSource(ACCURACY_SOURCE, { type: 'geojson', data: collection });
        map.addLayer({
          id: ACCURACY_SOURCE + '-fill',
          type: 'fill',
          source: ACCURACY_SOURCE,
          paint: { 'fill-color': '#1a73e8', 'fill-opacity': 0.12 },
        });
        map.addLayer({
          id: ACCURACY_SOURCE + '-line',
          type: 'line',
          source: ACCURACY_SOURCE,
          paint: { 'line-color': '#1a73e8', 'line-opacity': 0.35, 'line-width': 1 },
        });
      }

      var EMPTY_COLLECTION = { type: 'FeatureCollection', features: [] };

      function setUserLocation(location) {
        pendingUserLocation = location && isCoordinate(location) ? location : null;
        if (!loaded || !map) return;

        if (!pendingUserLocation) {
          if (userMarker) { userMarker.remove(); userMarker = null; }
          if (map.getSource(ACCURACY_SOURCE)) drawAccuracy(EMPTY_COLLECTION);
          return;
        }

        var position = [pendingUserLocation.longitude, pendingUserLocation.latitude];
        if (!userMarker) {
          var element = document.createElement('div');
          element.className = 'user-location';
          element.setAttribute('aria-label', 'Your current location');
          var halo = document.createElement('span');
          halo.className = 'user-location-halo';
          var core = document.createElement('span');
          core.className = 'user-location-core';
          element.appendChild(halo);
          element.appendChild(core);
          userMarker = new window.maplibregl.Marker({ element: element, pitchAlignment: 'map' })
            .setLngLat(position)
            .addTo(map);
        } else {
          userMarker.setLngLat(position);
        }

        var accuracy = pendingUserLocation.accuracy;
        var hasAccuracy = typeof accuracy === 'number' && Number.isFinite(accuracy) && accuracy > 0;
        drawAccuracy(hasAccuracy ? accuracyRing(pendingUserLocation) : EMPTY_COLLECTION);
      }

      window.GeoFishingMap = {
        receive: function (command) {
          if (!command || typeof command.type !== 'string') return;
          if (command.type === 'markers') replaceMarkers(command.markers);
          if (command.type === 'clusterPoints') replaceClusterPoints(command.points);
          if (command.type === 'userLocation') setUserLocation(command.location);
          if (command.type === 'resize' && map) {
            map.resize();
            window.setTimeout(function () { if (map) map.resize(); }, 120);
            window.setTimeout(function () { if (map) map.resize(); }, 360);
          }
          if (command.type === 'focus') {
            focusCoordinates(command.coordinates, command.singleMarkerZoom);
          }
        },
      };

      function reportLoadFailure() {
        post({ type: 'error' });
      }

      window.startGeoFishingMap = function () {
        if (bootStarted || !window.maplibregl) return;
        bootStarted = true;

        try {
          map = new window.maplibregl.Map({
            attributionControl: false,
            center: GEORGIA_CENTER,
            container: 'map',
            dragRotate: false,
            maxPitch: 0,
            pitchWithRotate: false,
            renderWorldCopies: false,
            style: 'https://tiles.openfreemap.org/styles/liberty',
            zoom: 6.2,
          });
          map.touchZoomRotate.disableRotation();
          window.addEventListener('resize', function () { if (map) map.resize(); });
          if (window.ResizeObserver) {
            resizeObserver = new window.ResizeObserver(function () { if (map) map.resize(); });
            resizeObserver.observe(document.getElementById('map'));
          }
          map.on('click', function (event) {
            post({ type: 'mapPress', latitude: event.lngLat.lat, longitude: event.lngLat.lng });
          });
          map.on('moveend', function () {
            scheduleViewportReport();
            scheduleClusterMarkerUpdate();
          });
          map.on('sourcedata', function (event) {
            if (event.sourceId === CLUSTER_SOURCE && event.isSourceLoaded) {
              scheduleClusterMarkerUpdate();
            }
          });
          map.on('load', function () {
            loaded = true;
            if (loadTimer) window.clearTimeout(loadTimer);
            replaceMarkers(pendingMarkers);
            replaceClusterPoints(pendingClusterPoints);
            setUserLocation(pendingUserLocation);
            if (pendingFocus) {
              focusCoordinates(pendingFocus.coordinates, pendingFocus.singleMarkerZoom);
            }
            map.resize();
            window.setTimeout(function () { if (map) map.resize(); }, 120);
            post({ type: 'ready' });
            // The opening window is reported outright: a map that has not been touched
            // still has something under it, and no gesture will announce it.
            reportViewport();
          });
        } catch (_error) {
          reportLoadFailure();
        }
      };

      window.loadMapLibreFallback = function () {
        var fallback = document.createElement('script');
        fallback.src = 'https://cdn.jsdelivr.net/npm/maplibre-gl@5.24.0/dist/maplibre-gl.js';
        fallback.onload = window.startGeoFishingMap;
        fallback.onerror = reportLoadFailure;
        document.head.appendChild(fallback);
      };

      document.querySelectorAll('[data-attribution-url]').forEach(function (link) {
        link.addEventListener('click', function (event) {
          event.preventDefault();
          post({ type: 'openAttribution', url: link.getAttribute('data-attribution-url') });
        });
      });

      loadTimer = window.setTimeout(reportLoadFailure, 20000);
    })();
  </script>
  <script
    src="https://unpkg.com/maplibre-gl@5.24.0/dist/maplibre-gl.js"
    onload="window.startGeoFishingMap()"
    onerror="window.loadMapLibreFallback()"
  ></script>
</body>
</html>`;

const MAP_SOURCE = { baseUrl: 'https://openfreemap.org/', html: MAP_DOCUMENT } as const;

function isMapDocumentNavigation(url: string): boolean {
  return url === 'about:blank' || url === MAP_SOURCE.baseUrl || url === 'https://openfreemap.org';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isMapCoordinate(value: Record<string, unknown>): value is Record<string, unknown> & MapCoordinate {
  return typeof value.latitude === 'number'
    && Number.isFinite(value.latitude)
    && value.latitude >= -90
    && value.latitude <= 90
    && typeof value.longitude === 'number'
    && Number.isFinite(value.longitude)
    && value.longitude >= -180
    && value.longitude <= 180;
}

function isMapViewport(
  value: Record<string, unknown>,
): value is Record<string, unknown> & MapViewportReport {
  return (['north', 'south', 'east', 'west', 'zoom'] as const).every(
    (edge) => typeof value[edge] === 'number' && Number.isFinite(value[edge]),
  );
}

function parseMapMessage(data: string): MapMessage | null {
  try {
    const value: unknown = JSON.parse(data);
    if (!isRecord(value) || typeof value.type !== 'string') return null;
    if (value.type === 'ready' || value.type === 'error') return { type: value.type };
    if (value.type === 'openAttribution' && typeof value.url === 'string') {
      return { type: value.type, url: value.url };
    }
    if (value.type === 'markerPress' && typeof value.id === 'string') {
      return { type: value.type, id: value.id };
    }
    if (value.type === 'clusterPointPress' && typeof value.id === 'string') {
      return { type: value.type, id: value.id };
    }
    if (value.type === 'clusterLeaves' && Array.isArray(value.ids)
      && value.ids.every((id) => typeof id === 'string')) {
      return { type: value.type, ids: value.ids };
    }
    if (value.type === 'mapPress' && isMapCoordinate(value)) {
      return { type: value.type, latitude: value.latitude, longitude: value.longitude };
    }
    if (value.type === 'viewport' && isMapViewport(value)) {
      return {
        type: value.type,
        north: value.north,
        south: value.south,
        east: value.east,
        west: value.west,
        zoom: value.zoom,
      };
    }
    if (value.type === 'markerDragEnd' && typeof value.id === 'string' && isMapCoordinate(value)) {
      return {
        type: value.type,
        id: value.id,
        latitude: value.latitude,
        longitude: value.longitude,
      };
    }
  } catch {
    return null;
  }
  return null;
}

function commandScript(command: MapCommand): string {
  const payload = JSON.stringify(command)
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  return `window.GeoFishingMap && window.GeoFishingMap.receive(${payload}); true;`;
}

export const OpenFreeMapView = forwardRef<OpenFreeMapHandle, OpenFreeMapViewProps>(function OpenFreeMapView({
  accessibilityLabel,
  markers,
  clusterPoints = [],
  userLocation = null,
  onMapPress,
  onMarkerDragEnd,
  onMarkerPress,
  onClusterPointPress,
  onClusterLeaves,
  onViewportChange,
}, forwardedRef) {
  const { t } = useTranslation();
  const webViewRef = useRef<WebView>(null);
  const readyRef = useRef(false);
  const markersRef = useRef(markers);
  const clusterPointsRef = useRef(clusterPoints);
  const userLocationRef = useRef(userLocation);
  const lastFocusRef = useRef<MapCommand & { type: 'focus' } | null>(null);
  const [phase, setPhase] = useState<'error' | 'loading' | 'ready'>('loading');

  const sendCommand = useCallback((command: MapCommand) => {
    webViewRef.current?.injectJavaScript(commandScript(command));
  }, []);

  useImperativeHandle(forwardedRef, () => ({
    focusCoordinates(coordinates, singleMarkerZoom = 13.5) {
      const command: MapCommand & { type: 'focus' } = {
        type: 'focus',
        coordinates,
        singleMarkerZoom,
      };
      lastFocusRef.current = command;
      if (readyRef.current) sendCommand(command);
    },
  }), [sendCommand]);

  useEffect(() => {
    markersRef.current = markers;
    if (readyRef.current) sendCommand({ type: 'markers', markers });
  }, [markers, sendCommand]);

  useEffect(() => {
    clusterPointsRef.current = clusterPoints;
    if (readyRef.current) sendCommand({ type: 'clusterPoints', points: clusterPoints });
  }, [clusterPoints, sendCommand]);

  useEffect(() => {
    userLocationRef.current = userLocation;
    if (readyRef.current) sendCommand({ type: 'userLocation', location: userLocation });
  }, [sendCommand, userLocation]);

  const handleMessage = useCallback((event: WebViewMessageEvent) => {
    const message = parseMapMessage(event.nativeEvent.data);
    if (!message) return;

    if (message.type === 'ready') {
      readyRef.current = true;
      setPhase('ready');
      sendCommand({ type: 'markers', markers: markersRef.current });
      sendCommand({ type: 'clusterPoints', points: clusterPointsRef.current });
      sendCommand({ type: 'userLocation', location: userLocationRef.current });
      if (lastFocusRef.current) sendCommand(lastFocusRef.current);
      sendCommand({ type: 'resize' });
      return;
    }
    if (message.type === 'error') {
      readyRef.current = false;
      setPhase('error');
      return;
    }
    if (message.type === 'openAttribution') {
      if (ATTRIBUTION_URLS.has(message.url)) {
        void Linking.openURL(message.url).catch(() => undefined);
      }
      return;
    }
    if (message.type === 'markerPress') {
      onMarkerPress?.(message.id);
      return;
    }
    if (message.type === 'clusterPointPress') {
      onClusterPointPress?.(message.id);
      return;
    }
    if (message.type === 'clusterLeaves') {
      onClusterLeaves?.(message.ids);
      return;
    }
    if (message.type === 'viewport') {
      onViewportChange?.(message);
      return;
    }

    const coordinate = { latitude: message.latitude, longitude: message.longitude };
    if (message.type === 'mapPress') onMapPress?.(coordinate);
    else onMarkerDragEnd?.(message.id, coordinate);
  }, [
    onClusterLeaves, onClusterPointPress, onMapPress, onMarkerDragEnd,
    onMarkerPress, onViewportChange, sendCommand,
  ]);

  const retry = useCallback(() => {
    readyRef.current = false;
    setPhase('loading');
    webViewRef.current?.reload();
  }, []);

  return <View onLayout={() => { if (readyRef.current) sendCommand({ type: 'resize' }); }} style={StyleSheet.absoluteFill}>
    <WebView
      ref={webViewRef}
      accessibilityLabel={accessibilityLabel}
      allowsLinkPreview={false}
      androidLayerType="hardware"
      bounces={false}
      cacheEnabled
      domStorageEnabled
      javaScriptEnabled
      mixedContentMode="never"
      onError={() => {
        readyRef.current = false;
        setPhase('error');
      }}
      onLoadStart={() => {
        readyRef.current = false;
        setPhase('loading');
      }}
      onMessage={handleMessage}
      onShouldStartLoadWithRequest={(request) => isMapDocumentNavigation(request.url)}
      originWhitelist={['about:blank', 'https://openfreemap.org']}
      overScrollMode="never"
      renderError={() => <View style={styles.webView} />}
      scrollEnabled={false}
      setSupportMultipleWindows={false}
      showsHorizontalScrollIndicator={false}
      showsVerticalScrollIndicator={false}
      source={MAP_SOURCE}
      style={styles.webView}
    />
    {phase === 'loading' ? <View pointerEvents="none" style={styles.statusOverlay}>
      <ActivityIndicator color={colors.primary} size="small" />
      <Text style={styles.statusText}>{t('Loading map…')}</Text>
    </View> : null}
    {phase === 'error' ? <View style={styles.statusOverlay}>
      <Text style={styles.errorTitle}>{t('Map unavailable')}</Text>
      <Text style={styles.statusText}>{t('Check your internet connection and try again.')}</Text>
      <Pressable
        accessibilityLabel={t('Retry loading map')}
        accessibilityRole="button"
        onPress={retry}
        style={({ pressed }) => [styles.retryButton, pressed && styles.retryPressed]}
      >
        <Text style={styles.retryText}>{t('Try again')}</Text>
      </Pressable>
    </View> : null}
  </View>;
});

const styles = StyleSheet.create({
  webView: { flex: 1, backgroundColor: '#DCEEEA' },
  statusOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    padding: spacing.lg,
    backgroundColor: 'rgba(220, 238, 234, 0.94)',
  },
  errorTitle: { color: colors.ink, fontSize: 16, fontWeight: '900' },
  statusText: { color: colors.muted, fontSize: 13, fontWeight: '600', textAlign: 'center' },
  retryButton: {
    minHeight: 40,
    marginTop: spacing.xs,
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.primary,
  },
  retryText: { color: colors.white, fontWeight: '800' },
  retryPressed: { opacity: 0.78, transform: [{ scale: 0.97 }] },
});
