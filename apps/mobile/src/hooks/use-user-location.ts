import * as Location from 'expo-location';
import { useCallback, useEffect, useRef, useState } from 'react';

const LAST_KNOWN_MAX_AGE_MS = 5 * 60_000;
const WATCH_OPTIONS: Location.LocationOptions = {
  accuracy: Location.Accuracy.High,
  distanceInterval: 5,
  timeInterval: 5_000,
};

export interface UserLocationFix {
  latitude: number;
  longitude: number;
  /** Radius in metres the device is confident about, when it reports one. */
  accuracy: number | null;
}

export type UserLocationStatus = 'idle' | 'locating' | 'tracking' | 'denied' | 'unavailable';

export type UserLocationOutcome =
  | { kind: 'located'; fix: UserLocationFix }
  | { kind: 'denied' }
  | { kind: 'unavailable' };

export interface UserLocationState {
  fix: UserLocationFix | null;
  status: UserLocationStatus;
  /** Asks for permission when needed, starts live updates and resolves with the freshest fix. */
  enable: () => Promise<UserLocationOutcome>;
}

function toFix(location: Location.LocationObject | null): UserLocationFix | null {
  const coords = location?.coords;
  if (!coords) return null;
  const { latitude, longitude, accuracy } = coords;
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) return null;
  if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) return null;
  return {
    latitude,
    longitude,
    accuracy: typeof accuracy === 'number' && Number.isFinite(accuracy) && accuracy > 0 ? accuracy : null,
  };
}

/**
 * Tracks the device position for the Google-Maps-style blue dot. Watching only starts once the
 * permission is already granted, or once the user taps the locate control, and stops as soon as
 * `enabled` goes false so an unfocused screen never keeps the GPS awake.
 */
export function useUserLocation(enabled = true): UserLocationState {
  const [fix, setFix] = useState<UserLocationFix | null>(null);
  const [status, setStatus] = useState<UserLocationStatus>('idle');
  const subscriptionRef = useRef<Location.LocationSubscription | null>(null);
  const startingRef = useRef(false);
  const mountedRef = useRef(true);

  const applyFix = useCallback((next: UserLocationFix | null) => {
    if (!next || !mountedRef.current) return;
    setFix(next);
    setStatus('tracking');
  }, []);

  const startWatching = useCallback(async () => {
    if (subscriptionRef.current || startingRef.current) return;
    startingRef.current = true;
    try {
      const subscription = await Location.watchPositionAsync(
        WATCH_OPTIONS,
        (location) => applyFix(toFix(location)),
        () => { if (mountedRef.current) setStatus((previous) => (previous === 'tracking' ? previous : 'unavailable')); },
      );
      if (!mountedRef.current) subscription.remove();
      else subscriptionRef.current = subscription;
    } finally {
      startingRef.current = false;
    }
  }, [applyFix]);

  const enable = useCallback(async (): Promise<UserLocationOutcome> => {
    if (mountedRef.current) setStatus((previous) => (previous === 'tracking' ? previous : 'locating'));
    try {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (!permission.granted) {
        if (mountedRef.current) setStatus('denied');
        return { kind: 'denied' };
      }
      void startWatching();
      const known = toFix(await Location.getLastKnownPositionAsync({ maxAge: LAST_KNOWN_MAX_AGE_MS }));
      applyFix(known);
      const current = toFix(await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }));
      applyFix(current);
      const resolved = current ?? known;
      return resolved ? { kind: 'located', fix: resolved } : { kind: 'unavailable' };
    } catch {
      if (mountedRef.current) setStatus((previous) => (previous === 'tracking' ? previous : 'unavailable'));
      return { kind: 'unavailable' };
    }
  }, [applyFix, startWatching]);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  useEffect(() => {
    if (!enabled) return;
    void (async () => {
      try {
        const permission = await Location.getForegroundPermissionsAsync();
        if (!permission.granted || !mountedRef.current) return;
        void startWatching();
        applyFix(toFix(await Location.getLastKnownPositionAsync({ maxAge: LAST_KNOWN_MAX_AGE_MS })));
      } catch {
        // The dot stays hidden until the user taps the locate control.
      }
    })();
    return () => {
      subscriptionRef.current?.remove();
      subscriptionRef.current = null;
    };
  }, [applyFix, enabled, startWatching]);

  return { fix, status, enable };
}
