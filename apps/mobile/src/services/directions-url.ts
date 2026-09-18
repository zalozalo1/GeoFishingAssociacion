export type DirectionsPlatform = 'ios' | 'android' | 'web' | (string & {});

function assertCoordinate(latitude: number, longitude: number): void {
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90
    || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    throw new Error('Directions require valid coordinates.');
  }
}

/**
 * Builds a directions link that the operating system can hand to its native maps app.
 * Apple Maps is the platform default on iOS; Google Maps handles Android and web.
 */
export function directionsUrlFor(
  platform: DirectionsPlatform,
  latitude: number,
  longitude: number,
): string {
  assertCoordinate(latitude, longitude);
  const destination = encodeURIComponent(`${latitude},${longitude}`);

  if (platform === 'ios') {
    return `https://maps.apple.com/?daddr=${destination}&dirflg=d`;
  }

  return `https://www.google.com/maps/dir/?api=1&destination=${destination}&travelmode=driving`;
}
