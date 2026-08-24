import { Image } from 'expo-image';
import type { ComponentProps } from 'react';
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';

import { apiUrl, refreshAccessTokenNow } from '@/services/api';
import { getAccessTokenSnapshot, subscribeToAccessToken } from '@/services/token-storage';

type AuthenticatedImageProps = Omit<ComponentProps<typeof Image>, 'source'> & {
  photoId: string;
  ownerId: string;
  version?: number | string;
};

/**
 * A stored image, fetched with the member's bearer token.
 *
 * The token is handed to the image loader rather than the request going through
 * `apiFetch`, which means it misses the refresh-on-401 that every other request gets. That
 * gap is visible: let the app sit until the access token expires, open a screen, and its
 * pictures fail and stay failed until some unrelated request happens to refresh. So a
 * failed load asks for a fresh token once. The ask is single-flighted inside `api.ts`, so
 * a screenful of stale images produces one refresh, and the new token arrives here through
 * the store subscription below, which rebuilds the source and reloads on its own.
 */
export function AuthenticatedImage({
  photoId, ownerId, version = 1, onError, ...props
}: AuthenticatedImageProps) {
  const token = useSyncExternalStore(subscribeToAccessToken, getAccessTokenSnapshot, getAccessTokenSnapshot);
  const cacheKey = `${ownerId}:${photoId}:${version}`;
  const source = useMemo<ComponentProps<typeof Image>['source']>(() => (
    token ? {
      uri: apiUrl(`/api/v1/photos/${encodeURIComponent(photoId)}/content`),
      headers: { Authorization: `Bearer ${token}` },
      cacheKey,
    } : null
  ), [cacheKey, photoId, token]);

  // One attempt per image, reset when the image itself changes. A load can fail because
  // the network is gone or the photo is missing, and neither of those is fixed by a new
  // token; retrying them forever would be a refresh loop instead of a recovery.
  const recoveredRef = useRef(false);
  useEffect(() => { recoveredRef.current = false; }, [cacheKey]);

  const handleError = useCallback<NonNullable<ComponentProps<typeof Image>['onError']>>((event) => {
    if (!recoveredRef.current) {
      recoveredRef.current = true;
      void refreshAccessTokenNow();
    }
    onError?.(event);
  }, [onError]);

  return <Image
    cachePolicy="memory-disk"
    contentFit="cover"
    recyclingKey={cacheKey}
    transition={160}
    {...props}
    onError={handleError}
    source={source}
  />;
}
