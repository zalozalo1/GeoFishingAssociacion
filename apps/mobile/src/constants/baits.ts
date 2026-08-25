import type { ImageSourcePropType } from 'react-native';

export interface BaitOption {
  id: string;
  label: BaitLabel;
  image: ImageSourcePropType | null;
}

export type BaitLabel = 'Worm' | 'Sweet corn' | 'Minnow' | 'Spinner' | 'Green worm' | 'Soft plastic' | 'Fly' | 'Other';

export const BAIT_OPTIONS: BaitOption[] = [
  { id: 'worm', label: 'Worm', image: require('../../assets/images/baits/worm.png') },
  { id: 'corn', label: 'Sweet corn', image: require('../../assets/images/baits/corn.png') },
  { id: 'minnow', label: 'Minnow', image: require('../../assets/images/baits/minnow.png') },
  { id: 'spinner', label: 'Spinner', image: require('../../assets/images/baits/spinner.png') },
  { id: 'green-worm', label: 'Green worm', image: require('../../assets/images/baits/soft-plastic.png') },
  { id: 'soft-plastic', label: 'Soft plastic', image: require('../../assets/images/baits/soft-plastic.png') },
  { id: 'fly', label: 'Fly', image: require('../../assets/images/baits/fly.png') },
  { id: 'other', label: 'Other', image: null },
];
