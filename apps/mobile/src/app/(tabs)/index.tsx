import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ImageBackground, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Avatar, Card, MetricChip } from '@/components/ui';
import { colors, radii, spacing } from '@/constants/colors';
import { getActiveTrip, getSummary, listTrips } from '@/data/database';
import { useAuthStore } from '@/stores/auth-store';
import type { Trip } from '@/types/models';

const hero = require('../../../assets/images/fisherman-hero.jpg');

function ActionCard({ icon, title, body, onPress, primary = false }: { icon: keyof typeof Ionicons.glyphMap; title: string; body: string; onPress: () => void; primary?: boolean }) {
  return <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [styles.actionCard, primary && styles.actionPrimary, pressed && styles.pressed]}>
    <View style={[styles.actionIcon, primary && styles.actionIconPrimary]}><Ionicons name={icon} size={26} color={primary ? colors.navyDeep : colors.primaryDark} /></View>
    <Text style={[styles.actionTitle, primary && styles.actionTitlePrimary]}>{title}</Text>
    <Text style={[styles.actionBody, primary && styles.actionBodyPrimary]}>{body}</Text>
    <Ionicons name="arrow-forward" size={21} color={primary ? colors.white : colors.primaryDark} style={styles.arrow} />
  </Pressable>;
}

export default function Home() {
  const user = useAuthStore((state) => state.user);
  const [recent, setRecent] = useState<Trip | null>(null);
  const [active, setActive] = useState<Trip | null>(null);
  const [summary, setSummary] = useState({ totalTrips: 0, totalCatches: 0, pendingChanges: 0 });
  const load = useCallback(async () => {
    if (!user) return;
    const [trips, activeTrip, nextSummary] = await Promise.all([listTrips(user.id), getActiveTrip(user.id), getSummary(user.id)]);
    setRecent(trips[0] ?? null); setActive(activeTrip); setSummary(nextSummary);
  }, [user]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  if (!user) return null;
  return <SafeAreaView style={styles.safe}><ScrollView contentContainerStyle={styles.content}>
    <View style={styles.topbar}>
      <View><Text style={styles.eyebrow}>GOOD TO SEE YOU</Text><Text style={styles.greeting}>{user.name.split(' ')[0]}, let&apos;s fish.</Text></View>
      <Avatar name={user.name} size={46} />
    </View>

    <ImageBackground source={hero} style={styles.hero} imageStyle={styles.heroImage}>
      <View style={styles.scrim} />
      <View style={styles.heroCopy}><Text style={styles.heroTag}>YOUR NEXT STORY</Text><Text style={styles.heroTitle}>Follow the water.</Text><Text style={styles.heroBody}>Every cast, catch and quiet moment—kept in one place.</Text></View>
    </ImageBackground>

    {active ? <Pressable onPress={() => router.push('/trip/active')} style={styles.liveCard}>
      <View style={styles.liveDot} /><View style={styles.liveCopy}><Text style={styles.liveLabel}>FISHING NOW</Text><Text style={styles.liveSpot}>{active.spotName}</Text></View>
      <Text style={styles.resume}>Resume</Text><Ionicons name="chevron-forward" size={20} color={colors.white} />
    </Pressable> : <View style={styles.actions}>
      <ActionCard primary icon="fish-outline" title="Start live" body="Track it as it happens" onPress={() => router.push('/trip/start')} />
      <ActionCard icon="journal-outline" title="Log past trip" body="Add one from memory" onPress={() => router.push('/trip/log')} />
    </View>}

    <View style={styles.sectionRow}><Text style={styles.section}>Your season</Text><Text style={styles.sectionHint}>Offline-first journal</Text></View>
    <View style={styles.stats}>
      <Card style={styles.stat}><View style={styles.statIcon}><Ionicons name="map-outline" size={21} color={colors.primaryDark} /></View><Text style={styles.number}>{summary.totalTrips}</Text><Text style={styles.muted}>trips saved</Text></Card>
      <Card style={styles.stat}><View style={[styles.statIcon, styles.coralIcon]}><Ionicons name="fish-outline" size={21} color={colors.coral} /></View><Text style={styles.number}>{summary.totalCatches}</Text><Text style={styles.muted}>catches logged</Text></Card>
    </View>

    {recent ? <Pressable accessibilityRole="button" onPress={() => router.push(`/trip/${recent.id}`)}>
      <Card style={styles.recent}>
        <View style={styles.recentTop}><View><Text style={styles.kicker}>LATEST TRIP</Text><Text style={styles.recentTitle}>{recent.spotName}</Text></View><Ionicons name="arrow-up-circle" size={31} color={colors.primary} /></View>
        <Text style={styles.date}>{new Date(recent.startedAt).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })}</Text>
        <View style={styles.chips}><MetricChip icon="fish-outline">{recent.catchCount ?? 0} catches</MetricChip><MetricChip icon={recent.fishingMode === 'boat' ? 'boat-outline' : 'walk-outline'}>{recent.fishingMode}</MetricChip>{recent.airPressureHpa ? <MetricChip icon="speedometer-outline">{Math.round(recent.airPressureHpa)} hPa</MetricChip> : null}</View>
      </Card>
    </Pressable> : null}
    {summary.pendingChanges > 0 ? <View style={styles.sync}><Ionicons name="cloud-upload-outline" size={16} color={colors.primaryDark} /><Text style={styles.syncText}>{summary.pendingChanges} changes waiting to sync</Text></View> : null}
  </ScrollView></SafeAreaView>;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background }, content: { padding: spacing.md, paddingBottom: 36, gap: spacing.md },
  topbar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 2, marginBottom: 2 },
  eyebrow: { color: colors.primary, fontSize: 11, fontWeight: '900', letterSpacing: 1.3 }, greeting: { color: colors.ink, fontSize: 25, fontWeight: '900', letterSpacing: -0.6, marginTop: 3 },
  hero: { minHeight: 230, borderRadius: radii.lg, overflow: 'hidden', justifyContent: 'flex-end' }, heroImage: { borderRadius: radii.lg },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(5,43,64,0.28)' }, heroCopy: { padding: spacing.lg, paddingTop: 92 },
  heroTag: { color: '#BDEBE4', fontSize: 11, fontWeight: '900', letterSpacing: 1.4 }, heroTitle: { color: colors.white, fontSize: 31, fontWeight: '900', letterSpacing: -0.8, marginTop: 3 },
  heroBody: { color: '#EDF6F3', lineHeight: 20, marginTop: 4, maxWidth: 285 }, actions: { flexDirection: 'row', gap: spacing.sm },
  actionCard: { flex: 1, minHeight: 166, borderRadius: radii.lg, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, padding: spacing.md, position: 'relative' },
  actionPrimary: { backgroundColor: colors.primary, borderColor: colors.primary }, actionIcon: { width: 44, height: 44, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primarySoft },
  actionIconPrimary: { backgroundColor: colors.accent }, actionTitle: { color: colors.ink, fontSize: 18, fontWeight: '900', marginTop: 14 }, actionTitlePrimary: { color: colors.white },
  actionBody: { color: colors.muted, fontSize: 13, lineHeight: 18, marginTop: 3, paddingRight: 12 }, actionBodyPrimary: { color: '#DDF3EA' }, arrow: { position: 'absolute', right: 13, bottom: 13 },
  pressed: { opacity: 0.85, transform: [{ scale: 0.99 }] }, liveCard: { minHeight: 76, borderRadius: radii.lg, backgroundColor: colors.navy, flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.md },
  liveDot: { width: 11, height: 11, borderRadius: 6, backgroundColor: colors.coral, marginRight: 12 }, liveCopy: { flex: 1 }, liveLabel: { color: '#9DDDD3', fontSize: 10, fontWeight: '900', letterSpacing: 1.2 },
  liveSpot: { color: colors.white, fontSize: 18, fontWeight: '900', marginTop: 2 }, resume: { color: colors.white, fontWeight: '800' },
  sectionRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginTop: 5 }, section: { color: colors.ink, fontSize: 20, fontWeight: '900' }, sectionHint: { color: colors.muted, fontSize: 12 },
  stats: { flexDirection: 'row', gap: spacing.sm }, stat: { flex: 1 }, statIcon: { width: 38, height: 38, borderRadius: 13, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center', marginBottom: 12 },
  coralIcon: { backgroundColor: '#FFF0E7' }, number: { fontSize: 29, fontWeight: '900', color: colors.ink }, muted: { color: colors.muted, marginTop: 1 },
  recent: { gap: 8 }, recentTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }, kicker: { color: colors.primary, fontSize: 10, fontWeight: '900', letterSpacing: 1.2 },
  recentTitle: { color: colors.ink, fontSize: 20, fontWeight: '900', marginTop: 2 }, date: { color: colors.muted }, chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginTop: 3 },
  sync: { flexDirection: 'row', gap: 7, alignItems: 'center', justifyContent: 'center' }, syncText: { color: colors.primaryDark, fontSize: 12, fontWeight: '700' },
});
