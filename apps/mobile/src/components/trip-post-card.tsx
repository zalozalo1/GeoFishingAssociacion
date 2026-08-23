import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { AdaptivePhoto } from '@/components/adaptive-photo';
import { ReactionBar } from '@/components/reaction-bar';
import { Avatar, IconButton, MetricChip } from '@/components/ui';
import { colors, radii, spacing } from '@/constants/colors';
import type { Reaction, TripFeedItem } from '@/types/models';

interface TripPostCardProps {
  item: TripFeedItem;
  /** The signed-in member. Authorship, not the session, decides what the card offers. */
  viewerId: string;
  onOpen: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onReact: (reaction: Reaction | null) => void;
  onOpenComments: () => void;
}

export function TripPostCard({
  item, viewerId, onOpen, onEdit, onDelete, onReact, onOpenComments,
}: TripPostCardProps) {
  const date = new Date(item.startedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  const isOwn = item.userId === viewerId;
  return <View style={styles.card}>
    <View style={styles.authorRow}>
      <Avatar name={item.author.name} />
      <View style={styles.authorCopy}>
        <Text style={styles.author}>{item.author.name}{isOwn ? <Text style={styles.youTag}>  ·  You</Text> : null}</Text>
        <Text style={styles.location} numberOfLines={1}>{item.spotName} · {date}</Text>
      </View>
      {isOwn ? <>
        <IconButton icon="create-outline" label={`Edit trip at ${item.spotName}`} color={colors.primaryDark} onPress={onEdit} />
        <IconButton icon="trash-outline" label={`Delete trip at ${item.spotName}`} color={colors.muted} onPress={onDelete} />
      </> : null}
    </View>
    {item.coverPhotoId ? <Pressable accessibilityRole="button" accessibilityLabel={`Open trip at ${item.spotName}`} onPress={onOpen}>
      <AdaptivePhoto accessibilityLabel={`Fishing trip at ${item.spotName} by ${item.author.name}`} ownerId={item.userId}
        photoId={item.coverPhotoId} style={styles.media} version={item.updatedAt}>
        <View style={styles.catchBadge}><Ionicons name="fish" size={16} color={colors.white} /><Text style={styles.catchBadgeText}>{item.catchCount ?? 0}</Text></View>
      </AdaptivePhoto>
    </Pressable> : null}
    <ReactionBar
      commentCount={item.commentCount}
      onOpenComments={onOpenComments}
      onReact={onReact}
      reactionCount={item.reactionCount}
      viewerReaction={item.viewerReaction}
    />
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
  author: { color: colors.ink, fontSize: 15, fontWeight: '900' }, youTag: { color: colors.muted, fontSize: 12, fontWeight: '700' },
  location: { color: colors.muted, fontSize: 12, marginTop: 2 },
  media: { width: '100%', justifyContent: 'flex-start', alignItems: 'flex-end', padding: 12,
    overflow: 'hidden', backgroundColor: colors.water },
  catchBadge: { minHeight: 36, paddingHorizontal: 12, borderRadius: radii.pill,
    flexDirection: 'row', gap: 6, alignItems: 'center', backgroundColor: 'rgba(5,43,64,0.85)' }, catchBadgeText: { color: colors.white, fontWeight: '900' },
  caption: { paddingHorizontal: spacing.md, paddingBottom: spacing.md, paddingTop: spacing.sm }, spot: { color: colors.ink, fontSize: 18, fontWeight: '900' }, notes: { color: colors.inkSoft, lineHeight: 20, marginTop: 4 },
  rating: { flexDirection: 'row', gap: 2, marginTop: 10 }, review: { color: colors.inkSoft, lineHeight: 20, marginTop: 5 },
  metrics: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginTop: 12 }, view: { color: colors.muted, fontSize: 13, fontWeight: '700', marginTop: 12 },
});
