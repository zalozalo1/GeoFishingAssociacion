import { Image } from 'expo-image';
import type { ComponentProps } from 'react';
import { useMemo, useSyncExternalStore } from 'react';

import { apiUrl } from '@/services/api';
import { getAccessTokenSnapshot, subscribeToAccessToken } from '@/services/token-storage';

type AuthenticatedImageProps = Omit<ComponentProps<typeof Image>, 'source'> & {
  photoId: string;
  ownerId: string;
  version?: number | string;
};

export function AuthenticatedImage({ photoId, ownerId, version = 1, ...props }: AuthenticatedImageProps) {
  const token = useSyncExternalStore(subscribeToAccessToken, getAccessTokenSnapshot, getAccessTokenSnapshot);
  const source = useMemo<ComponentProps<typeof Image>['source']>(() => (
    token ? {
      uri: apiUrl(`/api/v1/photos/${encodeURIComponent(photoId)}/content`),
      headers: { Authorization: `Bearer ${token}` },
      cacheKey: `${ownerId}:${photoId}:${version}`,
    } : null
  ), [ownerId, photoId, token, version]);

  return <Image
    cachePolicy="memory-disk"
    contentFit="cover"
    recyclingKey={`${ownerId}:${photoId}:${version}`}
    transition={160}
    {...props}
    source={source}
  />;
}
