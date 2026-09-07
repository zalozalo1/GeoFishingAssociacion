import type { ImageSourcePropType } from 'react-native';

export interface BaitOption {
  id: string;
  label: BaitLabel;
  image: ImageSourcePropType | null;
}

export type BaitLabel = 'Worm' | 'Sweet corn' | 'Minnow' | 'Spinner' | 'Green worm' | 'Soft plastic' | 'Fly' | 'Other';

export const BAIT_OPTIONS: BaitOption[] = [
  { id: 'worm', label: 'Worm', image: require('../../assets/images/baits/worm.webp') },
  { id: 'corn', label: 'Sweet corn', image: require('../../assets/images/baits/corn.webp') },
  { id: 'minnow', label: 'Minnow', image: require('../../assets/images/baits/minnow.webp') },
  { id: 'spinner', label: 'Spinner', image: require('../../assets/images/baits/spinner.webp') },
  { id: 'green-worm', label: 'Green worm', image: require('../../assets/images/baits/green-worm.webp') },
  { id: 'soft-plastic', label: 'Soft plastic', image: require('../../assets/images/baits/soft-plastic.webp') },
  { id: 'fly', label: 'Fly', image: require('../../assets/images/baits/fly.webp') },
  { id: 'other', label: 'Other', image: null },
];
