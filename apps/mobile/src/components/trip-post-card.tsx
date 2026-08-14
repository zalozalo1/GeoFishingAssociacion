import { Ionicons } from '@expo/vector-icons';
import { ImageBackground, Pressable, StyleSheet, Text, View } from 'react-native';

import { Avatar, IconButton, MetricChip } from '@/components/ui';
import { colors, radii, spacing } from '@/constants/colors';
import type { TripFeedItem } from '@/types/models';

export function TripPostCard({ item, userName, onOpen, onDelete }: { item: TripFeedItem; userName: string; onOpen: () => void; onDelete: () => void }) {
  const date = new Date(item.startedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  return <View style={styles.card}>
    <View style={styles.authorRow}>
      <Avatar name={userName} />
      <View style={styles.authorCopy}><Text style={styles.author}>{userName}</Text><Text style={styles.location} numberOfLines={1}>{item.spotName} · {date}</Text></View>
      <IconButton icon="trash-outline" label={`Delete trip at ${item.spotName}`} color={colors.muted} onPress={onDelete} />
    </View>
    {item.coverPhotoUri ? <Pressable accessibilityRole="button" accessibilityLabel={`Open trip at ${item.spotName}`} onPress={onOpen}>
      <ImageBackground source={{ uri: item.coverPhotoUri }} style={styles.media} imageStyle={styles.mediaImage}>
        <View style={styles.catchBadge}><Ionicons name="fish" size={16} color={colors.white} /><Text style={styles.catchBadgeText}>{item.catchCount ?? 0}</Text></View>
        {item.status === 'active' ? <View style={styles.liveBadge}><View style={styles.dot} /><Text style={styles.liveText}>LIVE</Text></View> : null}
      </ImageBackground>
    </Pressable> : null}
    {item.coverPhotoUri ? <View style={styles.actions}>
      <View style={styles.socialActions}>
        <IconButton icon="heart-outline" label="Like coming soon" disabled accessibilityState={{ disabled: true }} />
        <IconButton icon="chatbubble-outline" label="Comments coming soon" disabled accessibilityState={{ disabled: true }} />
        <IconButton icon="paper-plane-outline" label="Share coming soon" disabled accessibilityState={{ disabled: true }} />
      </View>
      <IconButton icon="bookmark-outline" label="Save post coming soon" disabled accessibilityState={{ disabled: true }} />
    </View> : null}
    <Pressable accessibilityRole="button" onPress={onOpen} style={styles.caption}>
      <Text style={styles.spot}>{item.spotName}</Text>
      {item.notes ? <Text numberOfLines={3} style={styles.notes}>{item.notes}</Text> : null}
      {item.catchRating ? <View accessibilityLabel={`${item.catchRating} out of 5 stars`} style={styles.rating}>
        {[1, 2, 3, 4, 5].map((star) => <Ionicons key={star} name={star <= item.catchRating! ? 'star' : 'star-outline'} size={17} color={colors.accent} />)}
      </View> : null}
      {item.catchReview ? <Text numberOfLines={3} style={styles.review}>{item.catchReview}</Text> : null}
      <View style={styles.metrics}>
        <MetricChip icon={item.fishingMode === 'boat' ? 'boat-outline' : 'walk-outline'}>{item.fishingMode}</MetricChip>
        <MetricChip icon="fish-outline">{item.catchCount ?? 0} catches</MetricChip>
        {item.airPressureHpa ? <MetricChip icon="speedometer-outline">{Math.round(item.airPressureHpa)} hPa</MetricChip> : null}
      </View>
      <Text style={styles.view}>{item.catchCount ? `View ${item.catchCount} catches and trip details` : 'View trip details'}</Text>
    </Pressable>
  </View>;
}

const styles = StyleSheet.create({
  card: { width: '100%', backgroundColor: colors.surface },
  authorRow: { minHeight: 68, paddingHorizontal: 13, flexDirection: 'row', alignItems: 'center' }, authorCopy: { flex: 1, marginLeft: 10 },
  author: { color: colors.ink, fontSize: 15, fontWeight: '900' }, location: { color: colors.muted, fontSize: 12, marginTop: 2 },
  media: { width: '100%', aspectRatio: 4 / 3, justifyContent: 'flex-start', alignItems: 'flex-end', padding: 12 }, mediaImage: { backgroundColor: colors.water },
  catchBadge: { minHeight: 36, paddingHorizontal: 12, borderRadius: radii.pill,
    flexDirection: 'row', gap: 6, alignItems: 'center', backgroundColor: 'rgba(5,43,64,0.85)' }, catchBadgeText: { color: colors.white, fontWeight: '900' },
  liveBadge: { position: 'absolute', left: 12, top: 12, minHeight: 34, paddingHorizontal: 11, borderRadius: radii.pill, flexDirection: 'row', gap: 6,
    alignItems: 'center', backgroundColor: colors.white }, dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.coral }, liveText: { color: colors.navy, fontSize: 11, fontWeight: '900' },
  actions: { minHeight: 53, paddingHorizontal: 5, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }, socialActions: { flexDirection: 'row' },
  caption: { paddingHorizontal: spacing.md, paddingBottom: spacing.md, paddingTop: spacing.sm }, spot: { color: colors.ink, fontSize: 18, fontWeight: '900' }, notes: { color: colors.inkSoft, lineHeight: 20, marginTop: 4 },
  rating: { flexDirection: 'row', gap: 2, marginTop: 10 }, review: { color: colors.inkSoft, lineHeight: 20, marginTop: 5 },
  metrics: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginTop: 12 }, view: { color: colors.muted, fontSize: 13, fontWeight: '700', marginTop: 12 },
});
