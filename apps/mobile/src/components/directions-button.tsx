import { Alert } from 'react-native';

import { Button } from '@/components/ui';
import { useTranslation } from '@/i18n/use-translation';
import { openDirections } from '@/services/directions';

interface DirectionsButtonProps {
  latitude: number;
  longitude: number;
}

/** A consistent, accessible route action for every read-only fishing location. */
export function DirectionsButton({ latitude, longitude }: DirectionsButtonProps) {
  const { t } = useTranslation();

  const showDirections = async () => {
    try {
      await openDirections(latitude, longitude);
    } catch {
      Alert.alert(
        t('Could not open directions'),
        t('Please check that a maps app is available and try again.'),
      );
    }
  };

  return <Button
    accessibilityHint={t('Opens directions in your maps app')}
    icon="navigate-outline"
    onPress={() => void showDirections()}
    title={t('Get directions')}
    variant="secondary"
  />;
}
