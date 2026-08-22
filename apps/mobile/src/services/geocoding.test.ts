import assert from 'node:assert/strict';
import test from 'node:test';

import { buildNominatimUrl, buildPhotonUrl, mapNominatimResults, mapPhotonResults } from './geocoding';

test('a nearby coordinate biases Photon ranking and is left out when it is unknown', () => {
  assert.equal(
    buildPhotonUrl('turtle lake', { latitude: 41.7, longitude: 44.75, limit: 4 }),
    'https://photon.komoot.io/api/?q=turtle+lake&limit=4&lang=en&lat=41.7&lon=44.75',
  );
  assert.equal(
    buildPhotonUrl('turtle lake', { latitude: null, longitude: 44.75 }),
    'https://photon.komoot.io/api/?q=turtle+lake&limit=6&lang=en',
  );
});

test('the Nominatim fallback asks for English names in the documented JSON shape', () => {
  assert.equal(
    buildNominatimUrl('turtle lake', { limit: 3 }),
    'https://nominatim.openstreetmap.org/search?q=turtle+lake&format=jsonv2&limit=3&accept-language=en',
  );
});

test('a Photon feature becomes a place with its area bounds read as west, north, east, south', () => {
  const [place] = mapPhotonResults({
    type: 'FeatureCollection',
    features: [{
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [44.7544551, 41.7003914] },
      properties: {
        osm_type: 'W',
        osm_id: 28043570,
        name: 'Turtle Lake',
        locality: 'Vake',
        district: 'Vake District',
        city: 'Tbilisi',
        country: 'Georgia',
        extent: [44.7522308, 41.7011819, 44.7566405, 41.6995294],
      },
    }],
  });

  assert.ok(place);
  assert.equal(place.name, 'Turtle Lake');
  assert.equal(place.description, 'Vake, Vake District, Tbilisi, Georgia');
  assert.equal(place.latitude, 41.7003914);
  assert.equal(place.longitude, 44.7544551);
  assert.deepEqual(place.bounds, { north: 41.7011819, south: 41.6995294, east: 44.7566405, west: 44.7522308 });
});

test('Photon features without usable coordinates are dropped instead of pinning the map at zero', () => {
  assert.deepEqual(mapPhotonResults({
    features: [
      { geometry: { coordinates: ['x', 'y'] }, properties: { name: 'Broken' } },
      { geometry: { coordinates: [200, 12] }, properties: { name: 'Out of range' } },
      { properties: { name: 'No geometry' } },
      'not a feature',
    ],
  }), []);
  assert.deepEqual(mapPhotonResults(null), []);
});

test('a Nominatim entry keeps its string coordinates and bounds ordered south, north, west, east', () => {
  const [place] = mapNominatimResults([{
    osm_type: 'relation',
    osm_id: 14141290,
    lat: '41.7018696',
    lon: '44.7435808',
    name: 'Lisi Lake',
    display_name: 'Lisi Lake, Saburtalo, Tbilisi, Georgia',
    boundingbox: ['41.6978571', '41.7057910', '44.7386347', '44.7487503'],
  }]);

  assert.ok(place);
  assert.equal(place.name, 'Lisi Lake');
  assert.equal(place.description, 'Saburtalo, Tbilisi, Georgia');
  assert.equal(place.latitude, 41.7018696);
  assert.equal(place.longitude, 44.7435808);
  assert.deepEqual(place.bounds, { north: 41.705791, south: 41.6978571, east: 44.7487503, west: 44.7386347 });
});

test('a place that is a single point reports no bounds so the map falls back to a fixed zoom', () => {
  const [place] = mapNominatimResults([{
    lat: '41.7',
    lon: '44.7',
    display_name: 'Some jetty, Tbilisi',
    boundingbox: ['41.7', '41.7', '44.7', '44.7'],
  }]);

  assert.ok(place);
  assert.equal(place.name, 'Some jetty');
  assert.equal(place.bounds, null);
});
