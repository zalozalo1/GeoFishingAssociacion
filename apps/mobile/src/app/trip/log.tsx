import Ionicons from '@expo/vector-icons/Ionicons';
import { StyleSheet, Text, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';

import { TripEntryForm } from '@/components/trip-entry-form';
import { colors, layout, radii, spacing, type } from '@/constants/theme';
import { useTranslation } from '@/i18n/use-translation';

export default function LogFinishedTripScreen() {
  const { t } = useTranslation();
  return <KeyboardAwareScrollView
    bottomOffset={spacing.xl}
    contentContainerStyle={styles.content}
    keyboardDismissMode="interactive"
    keyboardShouldPersistTaps="handled"
  >
    <View style={styles.hero}>
      <View style={styles.sun} />
      <View style={styles.waterOne} />
      <View style={styles.waterTwo} />
      <View style={styles.badge}><Ionicons color={colors.navyDeep} name="journal" size={22} /></View>
      <Text style={styles.eyebrow}>{t('Fishing trip')}</Text>
      <Text style={styles.title}>{t('A good day is worth remembering.')}</Text>
      <Text style={styles.subtitle}>{t('Keep the place, conditions, setup and story together in your journal.')}</Text>
    </View>
    <TripEntryForm />
  </KeyboardAwareScrollView>;
}

const styles = StyleSheet.create({
  content: {
    width: '100%', maxWidth: layout.maxWidth, alignSelf: 'center',
    padding: spacing.lg, paddingBottom: spacing.huge,
  },
  hero: {
    minHeight: 176, borderRadius: radii.xl, overflow: 'hidden', backgroundColor: colors.navy,
    padding: spacing.xl, justifyContent: 'flex-end', marginBottom: spacing.xl, gap: 3,
  },
  sun: {
    position: 'absolute', width: 128, height: 128, borderRadius: 64,
    backgroundColor: colors.accent, top: -38, right: -22, opacity: 0.9,
  },
  waterOne: {
    position: 'absolute', width: '118%', height: 58, borderRadius: 50,
    backgroundColor: colors.primaryDark, right: -40, bottom: -22, transform: [{ rotate: '-4deg' }],
  },
  waterTwo: {
    position: 'absolute', width: '96%', height: 44, borderRadius: 40,
    backgroundColor: colors.primary, left: -20, bottom: -30, transform: [{ rotate: '3deg' }],
  },
  badge: {
    position: 'absolute', left: spacing.xl, top: spacing.xl, width: 44, height: 44, borderRadius: 22,
    backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center',
  },
  eyebrow: { ...type.overline, color: '#A9DED6' },
  title: { ...type.title, color: colors.white, maxWidth: 320 },
  subtitle: { ...type.callout, color: '#DCEDEA', maxWidth: 340 },
});
