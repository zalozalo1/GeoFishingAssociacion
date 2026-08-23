import { Ionicons } from '@expo/vector-icons';
import { Image, type ImageLoadEventData } from 'expo-image';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import {
  Alert,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';

import { AuthenticatedImage } from '@/components/authenticated-image';
import { CommentsSheet } from '@/components/comments-sheet';
import { LocationPickerMap } from '@/components/LocationPickerMap';
import {
  clampPhotoAspectRatio,
  DEFAULT_PHOTO_ASPECT_RATIO,
  recallPhotoAspectRatio,
  rememberPhotoAspectRatio,
} from '@/components/photo-aspect';
import { ReactionBar } from '@/components/reaction-bar';
import { ReactionSummarySheet } from '@/components/reaction-summary-sheet';
import {
  Avatar,
  BottomSheet,
  Card,
  Chip,
  ErrorState,
  IconButton,
  InlineError,
  LoadingState,
  SectionHeader,
  SheetAction,
} from '@/components/ui';
import { colors, layout, radii, shadow, spacing, type } from '@/constants/theme';
import { useSetReactionMutation } from '@/hooks/use-social';
import { useDeleteTripMutation, useTripDetailsQuery } from '@/hooks/use-trips';
import { useAuthStore } from '@/stores/auth-store';
import type { PhotoRecord, Reaction } from '@/types/models';
import { clockTime, durationLabel, longDate, plural, shortDate } from '@/utils/format';

/** iOS will not present a second modal while the first is still dismissing. */
const SHEET_HANDOFF_MS = 240;

const fallback = require('../../../assets/images/fisherman-hero.jpg');

export default function Detail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const user = useAuthStore((state) => state.user);
  const detailsQuery = useTripDetailsQuery(id, Boolean(user));
  const deleteMutation = useDeleteTripMutation();
  const reactionMutation = useSetReactionMutation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [breakdownOpen, setBreakdownOpen] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const { width } = useWindowDimensions();
  const mediaWidth = Math.min(width, layout.wideMaxWidth);

  if (!user) return null;
  if (detailsQuery.isPending) return <LoadingState label="Loading trip details" />;
  if (detailsQuery.isError && !detailsQuery.data) return <ErrorState
    title="Trip unavailable"
    body={detailsQuery.error.message}
    onRetry={() => void detailsQuery.refetch()}
  />;

  const details = detailsQuery.data;
  const { trip } = details;
  const isOwn = trip.userId === user.id;
  const duration = durationLabel(trip.startedAt, trip.endedAt);

  const react = async (reaction: Reaction | null) => {
    try {
      await reactionMutation.mutateAsync({ tripId: trip.id, reaction, previous: trip.viewerReaction });
    } catch (error) {
      Alert.alert('Could not save your reaction', error instanceof Error ? error.message : 'Try again');
    }
  };

  const confirmDelete = () => Alert.alert(
    `Delete ${trip.spotName}?`,
    `This removes the trip, ${plural(details.catches.length, 'catch', 'catches')}, ${plural(details.photos.length, 'photo')} and every comment on it.`,
    [{ text: 'Keep trip', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: async () => {
      try {
        await deleteMutation.mutateAsync({ id: trip.id, version: trip.version, photoCount: trip.photoCount });
        router.replace('/(tabs)/trips');
      } catch (error) {
        Alert.alert('Could not delete trip', error instanceof Error ? error.message : 'Try again');
      }
    } }],
  );

  const hasConditions = Boolean(trip.airPressureHpa || trip.waterTemperature != null
    || trip.airTemperatureC != null || trip.windSpeedKph != null || trip.weatherSummary);

  return <>
    <Stack.Screen options={{ title: trip.spotName }} />
    <ScrollView
      contentContainerStyle={styles.content}
      refreshControl={<RefreshControl
        refreshing={detailsQuery.isRefetching}
        onRefresh={() => void detailsQuery.refetch()}
        tintColor={colors.primary}
      />}
    >
      {detailsQuery.isError ? <View style={styles.inlineError}>
        <InlineError body={detailsQuery.error.message} onRetry={() => void detailsQuery.refetch()} />
      </View> : null}

      <Gallery photos={details.photos} ownerId={trip.userId} spotName={trip.spotName} width={mediaWidth} />

      <View style={styles.headline}>
        <View style={styles.authorRow}>
          <Avatar name={trip.author.name} size={44} />
          <View style={styles.authorCopy}>
            <View style={styles.nameRow}>
              <Text numberOfLines={1} style={styles.author}>{trip.author.name}</Text>
              {isOwn ? <View style={styles.youTag}><Text style={styles.youTagText}>You</Text></View> : null}
            </View>
            <Text numberOfLines={1} style={styles.authorMeta}>{longDate(trip.startedAt)}</Text>
          </View>
          <IconButton
            icon="ellipsis-horizontal"
            label="Trip actions"
            onPress={() => setMenuOpen(true)}
          />
        </View>

        <Text style={styles.spot}>{trip.spotName}</Text>
        <View style={styles.headlineChips}>
          <Chip icon="time-outline">{duration} on the water</Chip>
          <Chip icon={trip.fishingMode === 'boat' ? 'boat-outline' : 'walk-outline'}>{trip.fishingMode}</Chip>
          <Chip icon="calendar-outline">{clockTime(trip.startedAt)} – {clockTime(trip.endedAt)}</Chip>
        </View>

        {trip.catchRating ? <View accessibilityLabel={`Rated ${trip.catchRating} out of 5`} style={styles.stars}>
          {[1, 2, 3, 4, 5].map((star) => <Ionicons
            color={star <= trip.catchRating! ? colors.accent : colors.border}
            key={star}
            name="star"
            size={18}
          />)}
          <Text style={styles.ratingText}>{trip.catchRating}/5</Text>
        </View> : null}
      </View>

      <View style={styles.reactionWrap}>
        <ReactionBar
          commentCount={trip.commentCount}
          onOpenBreakdown={() => setBreakdownOpen(true)}
          onOpenComments={() => setCommentsOpen(true)}
          onReact={(reaction) => void react(reaction)}
          reactionCount={trip.reactionCount}
          summary={details.reactionSummary}
          viewerReaction={trip.viewerReaction}
        />
      </View>

      {trip.notes ? <Card style={styles.block} variant="flat">
        <Text style={styles.notes}>{trip.notes}</Text>
      </Card> : null}

      <View style={styles.metrics}>
        <Metric icon="fish-outline" label="catches" value={details.catches.length} />
        <Metric icon="flash-outline" label="bites" value={trip.biteCount ?? 0} />
        <Metric icon="images-outline" label="photos" value={details.photos.length} />
        <Metric icon="chatbubble-outline" label="comments" value={trip.commentCount} />
      </View>

      <SectionHeader style={styles.section} title="Trip setup" />
      <Card style={styles.block}>
        <InfoRow icon="options-outline" label="Rod and setup" value={trip.equipment} />
        <InfoRow
          icon="bug-outline"
          label="Bait"
          value={trip.initialBait === trip.currentBait ? trip.initialBait : `${trip.initialBait} → ${trip.currentBait}`}
        />
        {trip.targetSpecies ? <InfoRow icon="locate-outline" label="Target species" value={trip.targetSpecies} /> : null}
        {trip.participants ? <InfoRow icon="people-outline" label="Fishing with" value={trip.participants} /> : null}
      </Card>

      {hasConditions || trip.weatherDescription ? <>
        <SectionHeader
          hint={trip.weatherSource ? `Suggested by ${trip.weatherSource}` : undefined}
          style={styles.section}
          title="Conditions"
        />
        {hasConditions ? <View style={styles.conditions}>
          {trip.airTemperatureC != null
            ? <Condition icon="thermometer-outline" label="Air" value={`${trip.airTemperatureC}°C`} /> : null}
          {trip.waterTemperature != null
            ? <Condition icon="water-outline" label="Water" value={`${trip.waterTemperature}°C`} /> : null}
          {trip.windSpeedKph != null
            ? <Condition icon="navigate-outline" label="Wind" value={`${trip.windSpeedKph} km/h`} /> : null}
          {trip.airPressureHpa
            ? <Condition icon="speedometer-outline" label="Pressure" value={`${Math.round(trip.airPressureHpa)} hPa`} /> : null}
          {trip.weatherSummary
            ? <Condition icon="partly-sunny-outline" label="Weather" value={trip.weatherSummary} /> : null}
        </View> : null}
        {trip.weatherDescription ? <Card style={styles.block} variant="flat">
          <Text style={styles.blockLabel}>In their words</Text>
          <Text style={styles.notes}>{trip.weatherDescription}</Text>
        </Card> : null}
      </> : null}

      {trip.catchReview ? <>
        <SectionHeader style={styles.section} title="Catch review" />
        <Card style={styles.block} variant="flat">
          <Text style={styles.notes}>{trip.catchReview}</Text>
        </Card>
      </> : null}

      <SectionHeader
        hint={`${trip.latitude.toFixed(5)}, ${trip.longitude.toFixed(5)}`}
        style={styles.section}
        title="Fishing spot"
      />
      <View style={[styles.map, shadow.sm]}>
        <LocationPickerMap
          editable={false}
          height={220}
          latitude={trip.latitude}
          longitude={trip.longitude}
          onLocationChange={() => {}}
        />
      </View>

      <SectionHeader
        hint={details.catches.length ? plural(details.catches.length, 'catch', 'catches') : undefined}
        style={styles.section}
        title="Catches"
      />
      {details.catches.length ? <View style={styles.catches}>
        {details.catches.map((item) => <Card key={item.id} style={styles.catchCard}>
          <View style={styles.catchIcon}><Ionicons color={colors.primaryDark} name="fish" size={20} /></View>
          <View style={styles.catchCopy}>
            <Text style={styles.catchTitle}>{item.species}</Text>
            <Text style={styles.catchMeta}>
              {item.weight ?? '—'} kg · {item.length ?? '—'} cm · {item.bait}
            </Text>
          </View>
          <Text style={styles.catchTime}>{clockTime(item.occurredAt)}</Text>
        </Card>)}
      </View> : <Text style={styles.empty}>No catches recorded on this trip.</Text>}

      {details.events.length ? <>
        <SectionHeader style={styles.section} title="Timeline" />
        <View style={styles.timeline}>
          {details.events.map((event, index) => <View key={event.id} style={styles.event}>
            <View style={styles.eventRail}>
              <View style={styles.eventDot} />
              {index < details.events.length - 1 ? <View style={styles.eventLine} /> : null}
            </View>
            <View style={styles.eventCopy}>
              <Text style={styles.eventTitle}>{event.type.replace('_', ' ')}</Text>
              <Text style={styles.eventMeta}>{event.value || clockTime(event.occurredAt)}</Text>
            </View>
          </View>)}
        </View>
      </> : null}

      <SectionHeader style={styles.section} title="Comments" />
      <Pressable
        accessibilityLabel="Open comments"
        accessibilityRole="button"
        onPress={() => setCommentsOpen(true)}
        style={({ pressed }) => [styles.commentsLink, pressed && styles.pressed]}
      >
        <View style={styles.commentsIcon}>
          <Ionicons color={colors.primaryDark} name="chatbubbles-outline" size={20} />
        </View>
        <View style={styles.commentsCopy}>
          <Text style={styles.commentsTitle}>
            {trip.commentCount ? `Read ${plural(trip.commentCount, 'comment')}` : 'Be the first to comment'}
          </Text>
          <Text style={styles.commentsBody}>Ask about the bait, the water, or say it was a good day.</Text>
        </View>
        <Ionicons color={colors.faint} name="chevron-forward" size={18} />
      </Pressable>

      {trip.weatherSource ? <Text style={styles.sourceNote}>
        Weather suggested by {trip.weatherSource}
        {trip.weatherObservedAt ? ` · observed ${shortDate(trip.weatherObservedAt)}` : ''}
      </Text> : null}
    </ScrollView>

    <BottomSheet
      onClose={() => setMenuOpen(false)}
      subtitle={`${trip.spotName} · ${shortDate(trip.startedAt)}`}
      title={isOwn ? 'Your trip' : `${trip.author.name}'s trip`}
      visible={menuOpen}
    >
      <SheetAction
        icon="chatbubbles-outline"
        label="Comments"
        description={trip.commentCount ? plural(trip.commentCount, 'comment') : 'Start the conversation'}
        onPress={() => {
          setMenuOpen(false);
          setTimeout(() => setCommentsOpen(true), SHEET_HANDOFF_MS);
        }}
      />
      {isOwn ? <>
        <SheetAction
          icon="create-outline"
          label="Edit trip"
          description="Change any detail; photos stay in place"
          onPress={() => {
            setMenuOpen(false);
            router.push({ pathname: '/trip/edit', params: { id: trip.id } });
          }}
        />
        <SheetAction
          icon="trash-outline"
          label="Delete trip"
          description="Removes the trip, its catches, photos and comments"
          tone="danger"
          onPress={() => { setMenuOpen(false); confirmDelete(); }}
        />
      </> : null}
    </BottomSheet>

    {breakdownOpen ? <ReactionSummarySheet
      onClose={() => setBreakdownOpen(false)}
      onReact={(reaction) => void react(reaction)}
      spotName={trip.spotName}
      tripId={trip.id}
      viewerReaction={trip.viewerReaction}
      visible
    /> : null}

    {commentsOpen ? <CommentsSheet
      authorName={trip.author.name}
      commentCount={trip.commentCount}
      onClose={() => setCommentsOpen(false)}
      spotName={trip.spotName}
      tripId={trip.id}
      tripOwnerId={trip.userId}
      visible
    /> : null}
  </>;
}

/**
 * Every photo on the trip, swipeable and whole.
 *
 * The frame takes the shape of the tallest photo in the set and each image is fitted
 * rather than filled, so a portrait shot keeps its head and feet instead of being cropped
 * to a landscape band. Ratios are remembered, so reopening a trip settles immediately.
 */
function Gallery({ photos, ownerId, spotName, width }: {
  photos: PhotoRecord[];
  ownerId: string;
  spotName: string;
  width: number;
}) {
  const [index, setIndex] = useState(0);
  const [ratios, setRatios] = useState<Record<string, number>>(() => {
    const known: Record<string, number> = {};
    for (const photo of photos) {
      const cached = recallPhotoAspectRatio(photoKey(ownerId, photo));
      if (cached != null) known[photo.id] = cached;
    }
    return known;
  });

  const measured = Object.values(ratios);
  // The smallest ratio is the tallest photo, and the one that decides the frame.
  const aspectRatio = measured.length ? Math.min(...measured) : DEFAULT_PHOTO_ASPECT_RATIO;
  const height = Math.round(width / aspectRatio);

  const remember = (photo: PhotoRecord) => (event: ImageLoadEventData) => {
    const resolved = clampPhotoAspectRatio(event.source?.width, event.source?.height);
    if (resolved == null) return;
    rememberPhotoAspectRatio(photoKey(ownerId, photo), resolved);
    setRatios((current) => (current[photo.id] === resolved ? current : { ...current, [photo.id]: resolved }));
  };

  if (!photos.length) return <View style={[styles.gallery, { width, height: Math.round(width * 0.62) }]}>
    <Image accessibilityLabel="" contentFit="cover" source={fallback} style={StyleSheet.absoluteFill} />
    <View style={styles.galleryScrim} />
  </View>;

  return <View style={[styles.gallery, { height }]}>
    <FlatList
      data={photos}
      decelerationRate="fast"
      getItemLayout={(_data, position) => ({ length: width, offset: width * position, index: position })}
      horizontal
      keyExtractor={(photo) => photo.id}
      onMomentumScrollEnd={(event) => setIndex(Math.round(event.nativeEvent.contentOffset.x / width))}
      pagingEnabled
      showsHorizontalScrollIndicator={false}
      snapToInterval={width}
      renderItem={({ item, index: position }) => <AuthenticatedImage
        accessibilityLabel={`Photo ${position + 1} of ${photos.length} from the trip at ${spotName}`}
        contentFit="contain"
        onLoad={remember(item)}
        ownerId={ownerId}
        photoId={item.id}
        style={{ width, height }}
        version={item.version}
      />}
    />
    {photos.length > 1 ? <>
      <View style={styles.galleryCounter}>
        <Text style={styles.galleryCounterText}>{index + 1}/{photos.length}</Text>
      </View>
      <View style={styles.dots}>
        {photos.map((photo, position) => <View
          key={photo.id}
          style={[styles.dot, position === index && styles.dotActive]}
        />)}
      </View>
    </> : null}
  </View>;
}

function photoKey(ownerId: string, photo: PhotoRecord): string {
  return `${ownerId}:${photo.id}:${photo.version}`;
}

function Metric({ icon, value, label }: { icon: keyof typeof Ionicons.glyphMap; value: number; label: string }) {
  return <View accessibilityLabel={`${value} ${label}`} style={styles.metric}>
    <Ionicons color={colors.primaryDark} name={icon} size={17} />
    <Text style={styles.metricValue}>{value}</Text>
    <Text style={styles.metricLabel}>{label}</Text>
  </View>;
}

function InfoRow({ icon, label, value }: { icon: keyof typeof Ionicons.glyphMap; label: string; value: string }) {
  return <View style={styles.infoRow}>
    <Ionicons color={colors.primary} name={icon} size={18} style={styles.infoIcon} />
    <View style={styles.infoCopy}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Text style={styles.infoValue}>{value}</Text>
    </View>
  </View>;
}

function Condition({ icon, value, label }: { icon: keyof typeof Ionicons.glyphMap; value: string; label: string }) {
  return <View style={styles.condition}>
    <Ionicons color={colors.primaryDark} name={icon} size={20} />
    <Text numberOfLines={2} style={styles.conditionValue}>{value}</Text>
    <Text style={styles.conditionLabel}>{label}</Text>
  </View>;
}

const styles = StyleSheet.create({
  content: {
    width: '100%', maxWidth: layout.wideMaxWidth, alignSelf: 'center',
    paddingBottom: spacing.huge, backgroundColor: colors.background,
  },
  inlineError: { paddingHorizontal: spacing.lg, paddingTop: spacing.md },
  gallery: { width: '100%', alignSelf: 'center', backgroundColor: colors.surfaceInverse },
  galleryScrim: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(5, 36, 48, 0.18)' },
  galleryCounter: {
    position: 'absolute', top: spacing.md, right: spacing.md, paddingHorizontal: 10, height: 26,
    borderRadius: 13, backgroundColor: 'rgba(5, 36, 48, 0.66)', alignItems: 'center', justifyContent: 'center',
  },
  galleryCounterText: { ...type.caption, fontWeight: '700', color: colors.white },
  dots: {
    position: 'absolute', bottom: spacing.md, left: 0, right: 0,
    flexDirection: 'row', justifyContent: 'center', gap: 5,
  },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: 'rgba(255, 255, 255, 0.55)' },
  dotActive: { width: 18, backgroundColor: colors.white },
  headline: { backgroundColor: colors.surface, padding: spacing.lg, gap: spacing.md },
  authorRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  authorCopy: { flex: 1, gap: 2 },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  author: { ...type.bodyStrong, fontWeight: '700', color: colors.ink, flexShrink: 1 },
  youTag: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: radii.xs, backgroundColor: colors.primaryFaint },
  youTagText: { ...type.caption, fontSize: 10, fontWeight: '800', color: colors.primaryDark },
  authorMeta: { ...type.caption, color: colors.muted },
  spot: { ...type.display, color: colors.ink },
  headlineChips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  stars: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  ratingText: { ...type.caption, color: colors.muted, marginLeft: spacing.xs },
  reactionWrap: {
    backgroundColor: colors.surface, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border,
    paddingVertical: spacing.sm, marginBottom: spacing.md,
  },
  block: { marginHorizontal: spacing.lg, gap: spacing.sm },
  blockLabel: { ...type.overline, color: colors.muted },
  notes: { ...type.body, color: colors.inkSoft },
  metrics: {
    flexDirection: 'row', gap: spacing.sm, paddingHorizontal: spacing.lg, marginTop: spacing.md,
  },
  metric: {
    flex: 1, minHeight: 76, borderRadius: radii.md, backgroundColor: colors.surface,
    borderWidth: 1, borderColor: colors.borderSoft, alignItems: 'center', justifyContent: 'center', gap: 2,
  },
  metricValue: { ...type.subhead, color: colors.ink },
  metricLabel: { ...type.caption, fontSize: 10, color: colors.muted },
  section: { marginTop: spacing.xl, marginBottom: spacing.sm, paddingHorizontal: spacing.lg },
  infoRow: { flexDirection: 'row', gap: spacing.md, alignItems: 'flex-start' },
  infoIcon: { marginTop: 2 },
  infoCopy: { flex: 1, gap: 2 },
  infoLabel: { ...type.overline, color: colors.muted },
  infoValue: { ...type.body, color: colors.ink },
  conditions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, paddingHorizontal: spacing.lg },
  condition: {
    flexGrow: 1, flexBasis: '30%', minHeight: 96, borderRadius: radii.md, backgroundColor: colors.primaryFaint,
    alignItems: 'center', justifyContent: 'center', padding: spacing.sm, gap: 4,
  },
  conditionValue: { ...type.bodyStrong, fontWeight: '700', color: colors.ink, textAlign: 'center' },
  conditionLabel: { ...type.caption, fontSize: 10, color: colors.muted },
  map: { marginHorizontal: spacing.lg, borderRadius: radii.lg, overflow: 'hidden' },
  catches: { paddingHorizontal: spacing.lg, gap: spacing.sm },
  catchCard: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md },
  catchIcon: {
    width: 42, height: 42, borderRadius: radii.sm, backgroundColor: colors.primaryFaint,
    alignItems: 'center', justifyContent: 'center',
  },
  catchCopy: { flex: 1, gap: 2 },
  catchTitle: { ...type.bodyStrong, fontWeight: '700', color: colors.ink },
  catchMeta: { ...type.caption, color: colors.muted },
  catchTime: { ...type.caption, color: colors.faint },
  empty: { ...type.callout, color: colors.muted, paddingHorizontal: spacing.lg },
  timeline: { paddingHorizontal: spacing.lg },
  event: { flexDirection: 'row', gap: spacing.md },
  eventRail: { width: 12, alignItems: 'center' },
  eventDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.primary, marginTop: 5 },
  eventLine: { flex: 1, width: 2, backgroundColor: colors.border, marginVertical: 3 },
  eventCopy: { flex: 1, paddingBottom: spacing.lg, gap: 2 },
  eventTitle: { ...type.bodyStrong, fontWeight: '700', color: colors.ink, textTransform: 'capitalize' },
  eventMeta: { ...type.caption, color: colors.muted },
  commentsLink: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginHorizontal: spacing.lg,
    minHeight: 68, paddingHorizontal: spacing.md, borderRadius: radii.lg,
    borderWidth: 1, borderColor: colors.borderSoft, backgroundColor: colors.surface,
  },
  commentsIcon: {
    width: 40, height: 40, borderRadius: radii.sm, backgroundColor: colors.primaryFaint,
    alignItems: 'center', justifyContent: 'center',
  },
  commentsCopy: { flex: 1, gap: 1 },
  commentsTitle: { ...type.bodyStrong, fontWeight: '700', color: colors.ink },
  commentsBody: { ...type.caption, color: colors.muted },
  pressed: { opacity: 0.85 },
  sourceNote: { ...type.caption, color: colors.faint, textAlign: 'center', padding: spacing.xl },
});
