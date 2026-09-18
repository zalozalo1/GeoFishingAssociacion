import * as Linking from 'expo-linking';
import { Platform } from 'react-native';

import { directionsUrlFor } from '@/services/directions-url';

/** Opens turn-by-turn directions in Apple Maps on iOS or Google Maps on other platforms. */
export async function openDirections(latitude: number, longitude: number): Promise<void> {
  await Linking.openURL(directionsUrlFor(Platform.OS, latitude, longitude));
}
