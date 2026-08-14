import { ImageBackground, ScrollView, StyleSheet, Text, View } from 'react-native';

import { TripEntryForm } from '@/components/trip-entry-form';
import { colors, radii, spacing } from '@/constants/colors';

const hero = require('../../../assets/images/fisherman-hero.jpg');

export default function StartTripScreen() {
  return <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
    <ImageBackground source={hero} style={styles.hero} imageStyle={styles.heroImage}>
      <View style={styles.scrim} />
      <View style={styles.heroCopy}>
        <Text style={styles.eyebrow}>LIVE JOURNAL</Text>
        <Text style={styles.title}>Ready when the water is.</Text>
        <Text style={styles.subtitle}>Set the essentials now. Add catches, bites and moments as they happen.</Text>
      </View>
    </ImageBackground>
    <TripEntryForm entryMode="live" />
  </ScrollView>;
}

const styles = StyleSheet.create({
  content: { padding: spacing.md, paddingBottom: 52 },
  hero: { minHeight: 224, borderRadius: radii.lg, overflow: 'hidden', justifyContent: 'flex-end', marginBottom: spacing.lg },
  heroImage: { borderRadius: radii.lg }, scrim: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(5,43,64,0.32)' },
  heroCopy: { padding: spacing.lg, paddingTop: 72 }, eyebrow: { color: '#BDEBE4', fontSize: 12, fontWeight: '900', letterSpacing: 1.5 },
  title: { color: colors.white, fontSize: 29, lineHeight: 33, fontWeight: '900', marginTop: 5, letterSpacing: -0.7 },
  subtitle: { color: '#EEF7F3', fontSize: 14, lineHeight: 20, marginTop: 7, maxWidth: 330 },
});
