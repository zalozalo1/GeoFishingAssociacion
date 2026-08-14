import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { MetricChip } from '@/components/ui';
import { colors, radii, spacing } from '@/constants/colors';
import { addTripEvent, finishTrip, getActiveTrip, savePhoto } from '@/data/database';
import { choosePhoto } from '@/services/media';
import { useAuthStore } from '@/stores/auth-store';
import type { Trip } from '@/types/models';

export default function Active() {
  const user = useAuthStore((state) => state.user);
  const [trip, setTrip] = useState<Trip | null>(null); const [now, setNow] = useState(0);
  const load = useCallback(() => user ? getActiveTrip(user.id).then(setTrip) : Promise.resolve(), [user]);
  useFocusEffect(useCallback(() => { void load(); }, [load]));
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  if (!trip || !user) return <SafeAreaView style={styles.safe}><View style={styles.center}><Text style={styles.empty}>No active trip.</Text></View></SafeAreaView>;
  const minutes = Math.max(0, Math.floor((now - new Date(trip.startedAt).getTime()) / 60000));
  const actions = [
    ['Add catch', 'fish-outline', 'catch', colors.coral], ['Add bite', 'flash-outline', 'bite', colors.accent],
    ['Change bait', 'swap-horizontal-outline', 'bait', colors.primary], ['Add note', 'create-outline', 'note', '#6A7FDB'],
    ['Take photo', 'camera-outline', 'photo', '#9A6A4A'],
  ] as const;
  const act = async (kind: string) => {
    if (kind === 'catch') return router.push('/trip/catch');
    if (kind === 'bait' || kind === 'note') return router.push({ pathname: '/trip/action', params: { kind } });
    if (kind === 'bite') { await addTripEvent(trip.id, user.id, 'bite'); await load(); }
    if (kind === 'photo') { const photo = await choosePhoto(trip.id, 'camera'); if (photo) await savePhoto(user.id, photo); }
  };
  const confirmFinish = () => Alert.alert('Finish this trip?', 'The timer stops now, but everything stays in your journal.', [
    { text: 'Keep fishing', style: 'cancel' }, { text: 'Finish trip', onPress: async () => { await finishTrip(trip.id, user.id); router.replace('/(tabs)/trips'); } },
  ]);
  return <SafeAreaView style={styles.safe}><ScrollView contentContainerStyle={styles.content}>
    <View style={styles.topRow}><Pressable accessibilityRole="button" accessibilityLabel="Back home" onPress={() => router.replace('/(tabs)')} style={styles.iconButton}><Ionicons name="chevron-down" size={24} color={colors.white} /></Pressable><View style={styles.livePill}><View style={styles.dot} /><Text style={styles.live}>LIVE TRIP</Text></View><View style={styles.iconButton} /></View>
    <View style={styles.hero}>
      <View style={styles.rippleOne} /><View style={styles.rippleTwo} />
      <Text style={styles.spot}>{trip.spotName}</Text><Text style={styles.duration}>{Math.floor(minutes / 60)}<Text style={styles.unit}>h</Text> {minutes % 60}<Text style={styles.unit}>m</Text></Text>
      <Text style={styles.since}>On the water since {new Date(trip.startedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</Text>
      <View style={styles.heroMetrics}><MetricChip icon="fish-outline">{trip.catchCount ?? 0} catches</MetricChip><MetricChip icon="flash-outline">{trip.biteCount ?? 0} bites</MetricChip></View>
    </View>
    <View style={styles.current}><View style={styles.baitIcon}><Ionicons name="fish" size={23} color={colors.primaryDark} /></View><View style={styles.currentCopy}><Text style={styles.currentLabel}>CURRENT BAIT</Text><Text style={styles.currentValue}>{trip.currentBait}</Text></View><Text style={styles.setup} numberOfLines={2}>{trip.equipment}</Text></View>
    <Text style={styles.section}>Quick log</Text>
    <View style={styles.grid}>{actions.map(([label, icon, kind, color]) => <Pressable key={kind} accessibilityRole="button" onPress={() => void act(kind)} style={({ pressed }) => [styles.action, pressed && styles.pressed]}><View style={[styles.actionIcon, { backgroundColor: `${color}18` }]}><Ionicons name={icon} size={29} color={color} /></View><Text style={styles.actionText}>{label}</Text></Pressable>)}</View>
    <Pressable accessibilityRole="button" style={styles.finish} onPress={confirmFinish}><Ionicons name="flag-outline" size={20} color={colors.white} /><Text style={styles.finishText}>Finish trip</Text></Pressable>
  </ScrollView></SafeAreaView>;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.navyDeep }, content: { padding: spacing.md, paddingBottom: 38 }, center: { flex: 1, alignItems: 'center', justifyContent: 'center' }, empty: { color: colors.white },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }, iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  livePill: { height: 36, paddingHorizontal: 14, borderRadius: radii.pill, backgroundColor: '#14485C', flexDirection: 'row', gap: 7, alignItems: 'center' }, dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.coral },
  live: { color: '#BDEBE4', fontSize: 11, fontWeight: '900', letterSpacing: 1.3 }, hero: { minHeight: 250, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  rippleOne: { position: 'absolute', width: 270, height: 118, borderRadius: 140, borderWidth: 1, borderColor: '#16566A', transform: [{ rotate: '-8deg' }] }, rippleTwo: { position: 'absolute', width: 340, height: 165, borderRadius: 180, borderWidth: 1, borderColor: '#104B61', transform: [{ rotate: '7deg' }] },
  spot: { color: '#A9D8D4', fontSize: 16, fontWeight: '800' }, duration: { color: colors.white, fontSize: 58, fontWeight: '900', letterSpacing: -2, marginTop: 4 }, unit: { color: '#8FC6C5', fontSize: 27 }, since: { color: '#98B9C0', marginTop: 2 },
  heroMetrics: { flexDirection: 'row', gap: 8, marginTop: 20 }, current: { minHeight: 77, borderRadius: radii.lg, backgroundColor: colors.surface, padding: 13, flexDirection: 'row', alignItems: 'center' }, baitIcon: { width: 46, height: 46, borderRadius: 15, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' }, currentCopy: { flex: 1, marginLeft: 11 },
  currentLabel: { color: colors.muted, fontSize: 9, fontWeight: '900', letterSpacing: 1 }, currentValue: { color: colors.ink, fontSize: 17, fontWeight: '900', marginTop: 2 }, setup: { color: colors.muted, fontSize: 11, textAlign: 'right', maxWidth: 100 },
  section: { color: colors.white, fontSize: 20, fontWeight: '900', marginTop: spacing.lg, marginBottom: spacing.sm }, grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  action: { width: '48%', flexGrow: 1, minHeight: 112, backgroundColor: '#0C3D53', borderRadius: radii.lg, borderWidth: 1, borderColor: '#164E62', padding: spacing.md, justifyContent: 'space-between' },
  actionIcon: { width: 46, height: 46, borderRadius: 15, alignItems: 'center', justifyContent: 'center' }, actionText: { color: colors.white, fontSize: 16, fontWeight: '900', marginTop: 10 }, pressed: { opacity: 0.78 },
  finish: { minHeight: 61, backgroundColor: colors.coral, borderRadius: radii.lg, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 9, marginTop: spacing.lg }, finishText: { color: colors.white, fontSize: 18, fontWeight: '900' },
});
