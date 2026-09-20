import Ionicons from '@expo/vector-icons/Ionicons';
import { Image, type ImageLoadEventData } from 'expo-image';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import {
  Alert,
  FlatList,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AuthorAvatar } from '@/components/authenticated-avatar';
import { MemberProfileLink } from '@/components/member-profile-link';
import { AuthenticatedImage } from '@/components/authenticated-image';
import { AuthenticatedVideo } from '@/components/authenticated-video';
import { CommentsSheet } from '@/components/comments-sheet';
import { DirectionsButton } from '@/components/directions-button';
import { LocationPickerMap } from '@/components/LocationPickerMap';
import {
  clampPhotoAspectRatio,
  DEFAULT_PHOTO_ASPECT_RATIO,
  recallPhotoAspectRatio,
  rememberPhotoAspectRatio,
} from '@/components/photo-aspect';
import { ReactionBar } from '@/components/reaction-bar';
import { ReactionSummarySheet } from '@/components/reaction-summary-sheet';
import { BAIT_OPTIONS } from '@/constants/baits';
import {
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
import { countLabel } from '@/i18n';
import { useTranslation } from '@/i18n/use-translation';
import { useAuthStore } from '@/stores/auth-store';
import { usePreference } from '@/stores/preferences-store';
import { pressureLabel, temperatureLabel, windLabel } from '@/utils/units';
import type { Author, PhotoRecord, Reaction } from '@/types/models';
import { mediaKindOf } from '@/types/models';
import { clockTime, durationLabel, longDate, shortDate } from '@/utils/format';

/** iOS will not present a second modal while the first is still dismissing. */
const SHEET_HANDOFF_MS = 240;

const fallback = require('../../../assets/images/fisherman-hero.jpg');

export default function Detail() {
  const { language, t } = useTranslation();
  const { id, comments } = useLocalSearchParams<{ id: string; comments?: string }>();
  const units = usePreference('units');
  const user = useAuthStore((state) => state.user);
  const detailsQuery = useTripDetailsQuery(id, Boolean(user));
  const deleteMutation = useDeleteTripMutation();
  const reactionMutation = useSetReactionMutation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [breakdownOpen, setBreakdownOpen] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(comments === '1');
  const { width } = useWindowDimensions();
  const mediaWidth = Math.min(width, layout.wideMaxWidth);

  if (!user) return null;
  if (detailsQuery.isPending) return <LoadingState label={t('Loading trip details')} />;
  if (detailsQuery.isError && !detailsQuery.data) return <ErrorState
    title={t('Trip unavailable')}
    body={detailsQuery.error.message}
    onRetry={() => void detailsQuery.refetch()}
  />;

  const details = detailsQuery.data;
  const { trip } = details;
  const setupPhoto = details.photos.find((photo) => photo.purpose === 'setup');
  const galleryPhotos = details.photos.filter((photo) => photo.purpose === 'gallery');
  const isOwn = trip.userId === user.id;
  const duration = durationLabel(trip.startedAt, trip.endedAt, language);

  const react = async (reaction: Reaction | null) => {
    try {
      await reactionMutation.mutateAsync({ tripId: trip.id, reaction, previous: trip.viewerReaction });
    } catch (error) {
      Alert.alert(t('Could not save your reaction'), error instanceof Error ? error.message : t('Try again'));
    }
  };

  const confirmDelete = () => Alert.alert(
    t('Delete %{spot}?', { spot: trip.spotName }),
    t('This removes the trip, %{media} and every comment on it.', {
      media: countLabel(details.photos.length, 'mediaItem', language),
    }),
    [{ text: t('Keep trip'), style: 'cancel' }, { text: t('Delete'), style: 'destructive', onPress: async () => {
      try {
        await deleteMutation.mutateAsync({ id: trip.id, version: trip.version, photoCount: trip.photoCount });
        router.replace('/(tabs)/trips');
      } catch (error) {
        Alert.alert(t('Could not delete trip'), error instanceof Error ? error.message : t('Try again'));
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

      <Gallery photos={galleryPhotos} ownerId={trip.userId} spotName={trip.spotName} width={mediaWidth} />

      <View style={styles.headline}>
        <View style={styles.authorRow}>
          <MemberProfileLink member={trip.author} style={styles.authorLink}>
            <AuthorAvatar author={trip.author} size={44} />
            <View style={styles.authorCopy}>
            <View style={styles.nameRow}>
              <Text numberOfLines={1} style={styles.author}>{trip.author.name}</Text>
              {isOwn ? <View style={styles.youTag}><Text style={styles.youTagText}>{t('You')}</Text></View> : null}
            </View>
            <Text numberOfLines={1} style={styles.authorMeta}>{longDate(trip.startedAt, language)}</Text>
            </View>
          </MemberProfileLink>
          <IconButton
            icon="ellipsis-horizontal"
            label={t('Trip actions')}
            onPress={() => setMenuOpen(true)}
          />
        </View>

        <Text style={styles.spot}>{trip.spotName}</Text>
        <View style={styles.headlineChips}>
          <Chip icon="time-outline">{duration} {t('on the water')}</Chip>
          <Chip icon={trip.fishingMode === 'boat' ? 'boat-outline' : 'walk-outline'}>{t(trip.fishingMode === 'boat' ? 'Boat' : 'Shore')}</Chip>
          <Chip icon="calendar-outline">{clockTime(trip.startedAt, language)} – {clockTime(trip.endedAt, language)}</Chip>
        </View>

        {trip.catchRating ? <View accessibilityLabel={t('Rated %{rating} out of 5', { rating: trip.catchRating })} style={styles.stars}>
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

      <SectionHeader style={styles.section} title={t('Trip setup')} />
      <View style={styles.setupSection}>
        <InfoRow icon="options-outline" label={t('Rod and setup')} value={trip.equipment} />
        {setupPhoto ? <SetupPhoto ownerId={trip.userId} photo={setupPhoto} /> : null}
        {trip.baits.length ? <BaitsRow baits={trip.baits} /> : null}
        {trip.targetSpecies ? <InfoRow icon="locate-outline" label={t('Target species')} value={trip.targetSpecies} /> : null}
        {trip.participantMembers.length || trip.participants ? <CompanionsRow
          guests={trip.participants}
          members={trip.participantMembers}
        /> : null}
      </View>

      {hasConditions || trip.weatherDescription ? <>
        <SectionHeader
          hint={trip.weatherSource ? t('Suggested by %{source}', { source: trip.weatherSource }) : undefined}
          style={styles.section}
          title={t('Conditions')}
        />
        {hasConditions ? <View style={styles.conditions}>
          {trip.airTemperatureC != null
            ? <Condition icon="thermometer-outline" label={t('Air')} value={temperatureLabel(trip.airTemperatureC, units)} /> : null}
          {trip.waterTemperature != null
            ? <Condition icon="water-outline" label={t('Water')} value={temperatureLabel(trip.waterTemperature, units)} /> : null}
          {trip.windSpeedKph != null
            ? <Condition icon="navigate-outline" label={t('Wind')} value={windLabel(trip.windSpeedKph, units)} /> : null}
          {trip.airPressureHpa
            ? <Condition icon="speedometer-outline" label={t('Pressure')} value={pressureLabel(trip.airPressureHpa, units)} /> : null}
          {trip.weatherSummary
            ? <Condition icon="partly-sunny-outline" label={t('Weather')} value={trip.weatherSummary} /> : null}
        </View> : null}
        {trip.weatherDescription ? <Card style={styles.block} variant="flat">
          <Text style={styles.blockLabel}>{t('In their words')}</Text>
          <Text style={styles.notes}>{trip.weatherDescription}</Text>
        </Card> : null}
      </> : null}

      {trip.catchReview ? <>
        <SectionHeader style={styles.section} title={t('Catch review')} />
        <Card style={styles.block} variant="flat">
          <Text style={styles.notes}>{trip.catchReview}</Text>
        </Card>
      </> : null}

      <SectionHeader
        hint={`${trip.latitude.toFixed(5)}, ${trip.longitude.toFixed(5)}`}
        style={styles.section}
        title={t('Fishing spot')}
      />
      <View style={styles.spotStack}>
        <View style={[styles.map, shadow.sm]}>
          <LocationPickerMap
            editable={false}
            height={220}
            latitude={trip.latitude}
            longitude={trip.longitude}
            onLocationChange={() => {}}
          />
        </View>
        <DirectionsButton latitude={trip.latitude} longitude={trip.longitude} />
        {trip.spot ? <Pressable
          accessibilityHint={t('Shows all visible trips linked to the current canonical spot')}
          accessibilityLabel={t('View history for %{spot}', { spot: trip.spot.name })}
          accessibilityRole="button"
          onPress={() => router.push({ pathname: '/spot/[id]', params: { id: trip.spot!.id } })}
          style={({ pressed }) => [styles.commentsLink, styles.spotHistory, pressed && styles.pressed]}
        >
          <View style={styles.commentsIcon}>
            <Ionicons color={colors.primaryDark} name="map-outline" size={20} />
          </View>
          <View style={styles.commentsCopy}>
            <Text style={styles.commentsTitle}>{t('View spot history')}</Text>
            <Text style={styles.commentsBody}>{t('Current canonical spot: %{spot}', { spot: trip.spot.name })}</Text>
          </View>
          <Ionicons color={colors.faint} name="chevron-forward" size={18} />
        </Pressable> : null}
      </View>

      <SectionHeader style={styles.section} title={t('Comments')} />
      <Pressable
        accessibilityLabel={t('Open comments')}
        accessibilityRole="button"
        onPress={() => setCommentsOpen(true)}
        style={({ pressed }) => [styles.commentsLink, pressed && styles.pressed]}
      >
        <View style={styles.commentsIcon}>
          <Ionicons color={colors.primaryDark} name="chatbubbles-outline" size={20} />
        </View>
        <View style={styles.commentsCopy}>
          <Text style={styles.commentsTitle}>
            {trip.commentCount
              ? t('Read %{comments}', { comments: countLabel(trip.commentCount, 'comment', language) })
              : t('Be the first to comment')}
          </Text>
          <Text style={styles.commentsBody}>{t('Ask about the bait, the water, or say it was a good day.')}</Text>
        </View>
        <Ionicons color={colors.faint} name="chevron-forward" size={18} />
      </Pressable>

      {trip.weatherSource ? <Text style={styles.sourceNote}>
        {t('Weather suggested by %{source}', { source: trip.weatherSource })}
        {trip.weatherObservedAt ? ` · ${t('observed %{date}', { date: shortDate(trip.weatherObservedAt, language) })}` : ''}
      </Text> : null}
    </ScrollView>

    <BottomSheet
      onClose={() => setMenuOpen(false)}
      subtitle={`${trip.spotName} · ${shortDate(trip.startedAt, language)}`}
      title={isOwn ? t('Your trip') : t("%{name}'s trip", { name: trip.author.name })}
      visible={menuOpen}
    >
      <SheetAction
        icon="chatbubbles-outline"
        label={t('Comments')}
        description={trip.commentCount ? countLabel(trip.commentCount, 'comment', language) : t('Start the conversation')}
        onPress={() => {
          setMenuOpen(false);
          setTimeout(() => setCommentsOpen(true), SHEET_HANDOFF_MS);
        }}
      />
      {isOwn ? <>
        <SheetAction
          icon="create-outline"
          label={t('Edit trip')}
          description={t('Change any detail; photos stay in place')}
          onPress={() => {
            setMenuOpen(false);
            router.push({ pathname: '/trip/edit', params: { id: trip.id } });
          }}
        />
        <SheetAction
          icon="trash-outline"
          label={t('Delete trip')}
          description={t('Removes the trip, its photos and comments')}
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
/**
 * The trip's media, one item per page.
 *
 * Videos share the strip with the photos rather than living in their own section: a trip is
 * one story, and splitting it by file format would make the reader hunt for the second half.
 * Only the page in view can hold a player -- `AuthenticatedVideo` creates one on the tap --
 * so paging past a clip costs nothing.
 */
function Gallery({ photos, ownerId, spotName, width }: {
  photos: PhotoRecord[];
  ownerId: string;
  spotName: string;
  width: number;
}) {
  const { t } = useTranslation();
  const [index, setIndex] = useState(0);
  const [ratios, setRatios] = useState<Record<string, number>>(() => {
    const known: Record<string, number> = {};
    for (const photo of photos) {
      if (mediaKindOf(photo.contentType) === 'video') continue;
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
      renderItem={({ item, index: position }) => (mediaKindOf(item.contentType) === 'video'
        ? <AuthenticatedVideo
          accessibilityLabel={t('Video %{position} of %{total} from the trip at %{spot}', {
            position: position + 1, total: photos.length, spot: spotName,
          })}
          photoId={item.id}
          style={{ width, height }}
        />
        : <AuthenticatedImage
          accessibilityLabel={t('Photo %{position} of %{total} from the trip at %{spot}', {
            position: position + 1, total: photos.length, spot: spotName,
          })}
          contentFit="contain"
          onLoad={remember(item)}
          ownerId={ownerId}
          photoId={item.id}
          style={{ width, height }}
          version={item.version}
        />)}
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

/** A setup reference stays compact in the page, then opens without cropping on demand. */
function SetupPhoto({ ownerId, photo }: { ownerId: string; photo: PhotoRecord }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  return <>
    <Pressable
      accessibilityLabel={t('Bait or setup photo')}
      accessibilityRole="imagebutton"
      onPress={() => setOpen(true)}
      style={({ pressed }) => [styles.setupPhotoButton, pressed && styles.pressed]}
    >
      <AuthenticatedImage
        accessibilityLabel={t('Bait or setup photo')}
        contentFit="cover"
        ownerId={ownerId}
        photoId={photo.id}
        style={styles.setupPhotoThumb}
        version={photo.version}
      />
      <View style={styles.setupPhotoExpand}>
        <Ionicons color={colors.white} name="expand-outline" size={16} />
      </View>
    </Pressable>
    <Modal
      animationType="fade"
      onRequestClose={() => setOpen(false)}
      presentationStyle="fullScreen"
      visible={open}
    >
      <SafeAreaView accessibilityViewIsModal style={styles.photoModal}>
        <AuthenticatedImage
          accessibilityLabel={t('Bait or setup photo')}
          contentFit="contain"
          ownerId={ownerId}
          photoId={photo.id}
          style={styles.photoModalImage}
          version={photo.version}
        />
        <Pressable
          accessibilityLabel={t('Close')}
          accessibilityRole="button"
          onPress={() => setOpen(false)}
          style={({ pressed }) => [styles.photoModalClose, pressed && styles.pressed]}
        >
          <Ionicons color={colors.white} name="close" size={26} />
        </Pressable>
      </SafeAreaView>
    </Modal>
  </>;
}

function baitKey(value: string): string {
  return value.trim().toLocaleLowerCase().replace(/[^a-z0-9]+/g, '');
}

/** Preset baits use the same reference illustrations as the form; typed baits stay text. */
function BaitsRow({ baits }: { baits: string[] }) {
  const { t } = useTranslation();
  const resolved = baits.map((bait) => ({
    bait,
    option: BAIT_OPTIONS.find((option) => option.image && (
      baitKey(option.label) === baitKey(bait) || baitKey(option.id) === baitKey(bait)
    )),
  }));
  const presets = resolved.filter((item) => item.option?.image);
  const custom = resolved.filter((item) => !item.option?.image).map((item) => item.bait);

  return <View style={[styles.infoRow, styles.setupInfoRow]}>
    <Ionicons color={colors.primary} name="bug-outline" size={18} style={styles.infoIcon} />
    <View style={[styles.infoCopy, styles.setupInfoCopy]}>
      <Text style={styles.infoLabel}>{t(baits.length === 1 ? 'Bait' : 'Baits')}</Text>
      {presets.length ? <View style={styles.baitGrid}>
        {presets.map(({ bait, option }) => <View key={bait} style={styles.baitItem}>
          <View style={styles.baitImageWrap}>
            <Image contentFit="contain" source={option!.image} style={styles.baitImage} />
          </View>
          <Text numberOfLines={1} style={styles.baitName}>{t(option!.label)}</Text>
        </View>)}
      </View> : null}
      {custom.length ? <View style={styles.customBaits}>
        {custom.map((bait) => <Text key={bait} style={styles.customBait}>{bait}</Text>)}
      </View> : null}
    </View>
  </View>;
}

/** Tagged members read as their profiles; guests stay as the plain names they were saved as. */
function CompanionsRow({ members, guests }: { members: Author[]; guests: string }) {
  const { t } = useTranslation();
  return <View style={styles.infoRow}>
    <Ionicons color={colors.primary} name="people-outline" size={18} style={styles.infoIcon} />
    <View style={styles.infoCopy}>
      <Text style={styles.infoLabel}>{t('Fishing with')}</Text>
      {members.length ? <View style={styles.companions}>
        {members.map((member) => <MemberProfileLink key={member.id} member={member} style={styles.companion}>
          <AuthorAvatar author={member} size={22} />
          <Text numberOfLines={1} style={styles.companionName}>{member.name}</Text>
        </MemberProfileLink>)}
      </View> : null}
      {guests ? <Text style={styles.infoValue}>{guests}</Text> : null}
    </View>
  </View>;
}

function InfoRow({ icon, label, value }: { icon: keyof typeof Ionicons.glyphMap; label: string; value: string }) {
  return <View style={[styles.infoRow, styles.setupInfoRow]}>
    <Ionicons color={colors.primary} name={icon} size={18} style={styles.infoIcon} />
    <View style={[styles.infoCopy, styles.setupInfoCopy]}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Text style={[styles.infoValue, styles.setupInfoValue]}>{value}</Text>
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
  authorLink: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.md },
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
  section: { marginTop: spacing.xl, marginBottom: spacing.sm, paddingHorizontal: spacing.lg },
  setupSection: { marginHorizontal: spacing.lg, gap: spacing.lg },
  infoRow: { flexDirection: 'row', gap: spacing.md, alignItems: 'flex-start' },
  setupInfoRow: { paddingVertical: spacing.xs },
  infoIcon: { marginTop: 2 },
  infoCopy: { flex: 1, gap: 2 },
  setupInfoCopy: { gap: spacing.xs },
  infoLabel: { ...type.overline, color: colors.muted },
  infoValue: { ...type.body, color: colors.ink },
  setupInfoValue: { fontSize: 16, lineHeight: 24 },
  setupPhotoButton: {
    width: 132, height: 96, marginLeft: 30, marginTop: -spacing.sm, borderRadius: radii.md,
    overflow: 'hidden', backgroundColor: colors.surfaceSunken,
  },
  setupPhotoThumb: { width: '100%', height: '100%' },
  setupPhotoExpand: {
    position: 'absolute', right: spacing.sm, bottom: spacing.sm, width: 28, height: 28,
    borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.scrim,
  },
  photoModal: { flex: 1, justifyContent: 'center', backgroundColor: colors.navyDeep },
  photoModalImage: { width: '100%', height: '100%' },
  photoModalClose: {
    position: 'absolute', top: spacing.lg, right: spacing.lg, width: 44, height: 44,
    borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.scrim,
  },
  baitGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md, marginTop: spacing.xs },
  baitItem: { width: 82, alignItems: 'center', gap: spacing.xs },
  baitImageWrap: {
    width: 82, height: 70, borderRadius: radii.md, overflow: 'hidden',
    alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface,
  },
  baitImage: { width: 74, height: 62 },
  baitName: { ...type.caption, fontWeight: '700', color: colors.inkSoft, textAlign: 'center' },
  customBaits: { gap: spacing.xs, marginTop: spacing.sm },
  customBait: { ...type.body, color: colors.ink },
  companions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: 2 },
  companion: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm, maxWidth: '100%',
    paddingLeft: 4, paddingRight: spacing.md, paddingVertical: 4,
    borderRadius: radii.pill, backgroundColor: colors.primaryFaint,
  },
  companionName: { flexShrink: 1, ...type.caption, fontWeight: '700', color: colors.primaryDark },
  conditions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, paddingHorizontal: spacing.lg },
  condition: {
    flexGrow: 1, flexBasis: '30%', minHeight: 96, borderRadius: radii.md, backgroundColor: colors.primaryFaint,
    alignItems: 'center', justifyContent: 'center', padding: spacing.sm, gap: 4,
  },
  conditionValue: { ...type.bodyStrong, fontWeight: '700', color: colors.ink, textAlign: 'center' },
  conditionLabel: { ...type.caption, fontSize: 10, color: colors.muted },
  spotStack: { paddingHorizontal: spacing.lg, gap: spacing.lg },
  map: { borderRadius: radii.lg, overflow: 'hidden' },
  commentsLink: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginHorizontal: spacing.lg,
    minHeight: 68, paddingHorizontal: spacing.md, borderRadius: radii.lg,
    borderWidth: 1, borderColor: colors.borderSoft, backgroundColor: colors.surface,
  },
  spotHistory: { marginHorizontal: 0 },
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
