import Ionicons from '@expo/vector-icons/Ionicons';
import { useLocalSearchParams } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';

import { TripEntryForm } from '@/components/trip-entry-form';
import { ErrorState, InlineError, LoadingState } from '@/components/ui';
import { colors, layout, radii, spacing, type } from '@/constants/theme';
import { useTripDetailsQuery } from '@/hooks/use-trips';
import { useTranslation } from '@/i18n/use-translation';
import { useAuthStore } from '@/stores/auth-store';
import { shortDate } from '@/utils/format';

export default function EditFishingTripScreen() {
  const { language, t } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const user = useAuthStore((state) => state.user);
  const tripQuery = useTripDetailsQuery(id, Boolean(user));
  if (!user) return null;
  if (tripQuery.isPending) return <View style={styles.gate}><LoadingState label={t('Loading fishing trip')} /></View>;
  if (tripQuery.isError && !tripQuery.data) return <View style={styles.gate}>
    <ErrorState title={t('Trip unavailable')} body={tripQuery.error.message} onRetry={() => void tripQuery.refetch()} />
  </View>;
  const trip = tripQuery.data.trip;

  return <KeyboardAwareScrollView
    bottomOffset={spacing.xl}
    contentContainerStyle={styles.content}
    keyboardDismissMode="interactive"
    keyboardShouldPersistTaps="handled"
  >
    {tripQuery.isError ? <InlineError body={tripQuery.error.message} onRetry={() => void tripQuery.refetch()} /> : null}
    <View style={styles.hero}>
      <View style={styles.icon}><Ionicons color={colors.navyDeep} name="create" size={24} /></View>
      <Text style={styles.eyebrow}>{t('Editing · %{date}', { date: shortDate(trip.startedAt, language) })}</Text>
      <Text numberOfLines={2} style={styles.title}>{trip.spotName}</Text>
      <Text style={styles.subtitle}>{t('Update any detail below. Existing photos and trip history stay in place.')}</Text>
    </View>
    <TripEntryForm trip={trip} />
  </KeyboardAwareScrollView>;
}

const styles = StyleSheet.create({
  gate: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.background },
  content: {
    width: '100%', maxWidth: layout.maxWidth, alignSelf: 'center',
    padding: spacing.lg, paddingBottom: spacing.huge,
  },
  hero: {
    minHeight: 156, borderRadius: radii.xl, overflow: 'hidden', backgroundColor: colors.navy,
    padding: spacing.xl, justifyContent: 'flex-end', marginBottom: spacing.xl, gap: 3,
  },
  icon: {
    position: 'absolute', right: spacing.xl, top: spacing.xl, width: 52, height: 52, borderRadius: 26,
    backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center',
  },
  eyebrow: { ...type.overline, color: '#A9DED6' },
  title: { ...type.title, color: colors.white, paddingRight: 72 },
  subtitle: { ...type.callout, color: '#DCEDEA', maxWidth: 340 },
});
