import { ScrollView, StyleSheet, Text, View } from 'react-native';

import { TripEntryForm } from '@/components/trip-entry-form';
import { colors, radii, spacing } from '@/constants/colors';

export default function LogFinishedTripScreen() {
  return <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
    <View style={styles.hero}>
      <View style={styles.sun} /><View style={styles.waterOne} /><View style={styles.waterTwo} />
      <Text style={styles.eyebrow}>PAST TRIP</Text>
      <Text style={styles.title}>A good day is worth remembering.</Text>
      <Text style={styles.subtitle}>Add an already-finished trip without starting the live timer.</Text>
    </View>
    <TripEntryForm entryMode="finished" />
  </ScrollView>;
}

const styles = StyleSheet.create({
  content: { padding: spacing.md, paddingBottom: 52 }, hero: { minHeight: 190, borderRadius: radii.lg, overflow: 'hidden',
    backgroundColor: colors.navy, padding: spacing.lg, justifyContent: 'flex-end', marginBottom: spacing.lg },
  sun: { position: 'absolute', width: 126, height: 126, borderRadius: 63, backgroundColor: colors.accent, top: -32, right: -18, opacity: 0.94 },
  waterOne: { position: 'absolute', width: '115%', height: 58, borderRadius: 50, backgroundColor: '#0E6572', right: -40, bottom: -20, transform: [{ rotate: '-4deg' }] },
  waterTwo: { position: 'absolute', width: '95%', height: 42, borderRadius: 40, backgroundColor: colors.primary, left: -20, bottom: -28, transform: [{ rotate: '3deg' }] },
  eyebrow: { color: '#BDEBE4', fontSize: 12, fontWeight: '900', letterSpacing: 1.5 }, title: { color: colors.white, fontSize: 29,
    lineHeight: 33, fontWeight: '900', marginTop: 5, maxWidth: 310, letterSpacing: -0.7 }, subtitle: { color: '#DCEBEA', lineHeight: 20, marginTop: 7 },
});
