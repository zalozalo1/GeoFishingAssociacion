import type { ImageLoadEventData } from 'expo-image';
import type { ReactNode } from 'react';
import { useCallback, useState } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { AuthenticatedImage } from '@/components/authenticated-image';
import {
  clampPhotoAspectRatio,
  DEFAULT_PHOTO_ASPECT_RATIO,
  recallPhotoAspectRatio,
  rememberPhotoAspectRatio,
} from '@/components/photo-aspect';

interface AdaptivePhotoProps {
  accessibilityLabel: string;
  ownerId: string;
  photoId: string;
  version?: number | string;
  /** Overlays drawn on top of the photo, such as a badge. */
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
}

/**
 * Renders a trip photo at its own shape: the frame starts at a neutral ratio and settles on the
 * image's real proportions as soon as it loads, so portrait and landscape shots both stay uncropped.
 */
export function AdaptivePhoto({ ownerId, photoId, version = 1, ...props }: AdaptivePhotoProps) {
  const cacheKey = `${ownerId}:${photoId}:${version}`;
  // Keying on the photo restarts the measurement whenever the card swaps to a different image.
  return <MeasuredPhoto {...props} cacheKey={cacheKey} key={cacheKey} ownerId={ownerId} photoId={photoId} version={version} />;
}

function MeasuredPhoto({ accessibilityLabel, cacheKey, ownerId, photoId, version, children, style }:
  Omit<AdaptivePhotoProps, 'version'> & { cacheKey: string; version: number | string }) {
  const [aspectRatio, setAspectRatio] = useState(
    () => recallPhotoAspectRatio(cacheKey) ?? DEFAULT_PHOTO_ASPECT_RATIO,
  );

  const handleLoad = useCallback((event: ImageLoadEventData) => {
    const resolved = clampPhotoAspectRatio(event.source?.width, event.source?.height);
    if (resolved == null) return;
    rememberPhotoAspectRatio(cacheKey, resolved);
    setAspectRatio(resolved);
  }, [cacheKey]);

  return <View style={[style, { aspectRatio }]}>
    <AuthenticatedImage
      accessibilityLabel={accessibilityLabel}
      contentFit="cover"
      onLoad={handleLoad}
      ownerId={ownerId}
      photoId={photoId}
      style={styles.image}
      version={version}
    />
    {children}
  </View>;
}

const styles = StyleSheet.create({
  image: { ...StyleSheet.absoluteFill },
});
