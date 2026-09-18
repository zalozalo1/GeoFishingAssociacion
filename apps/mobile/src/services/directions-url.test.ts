import assert from 'node:assert/strict';
import test from 'node:test';

import { directionsUrlFor } from './directions-url';

test('uses Apple Maps for iOS driving directions', () => {
  assert.equal(
    directionsUrlFor('ios', 41.715137, 44.827096),
    'https://maps.apple.com/?daddr=41.715137%2C44.827096&dirflg=d',
  );
});

test('uses Google Maps for Android and web driving directions', () => {
  const expected = 'https://www.google.com/maps/dir/?api=1&destination=41.715137%2C44.827096&travelmode=driving';
  assert.equal(directionsUrlFor('android', 41.715137, 44.827096), expected);
  assert.equal(directionsUrlFor('web', 41.715137, 44.827096), expected);
});

test('refuses invalid destinations', () => {
  assert.throws(() => directionsUrlFor('ios', 91, 44.827096));
  assert.throws(() => directionsUrlFor('android', 41.715137, -181));
});
