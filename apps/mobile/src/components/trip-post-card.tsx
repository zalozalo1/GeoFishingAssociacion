import Ionicons from '@expo/vector-icons/Ionicons';
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { Animated, Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native';

import { AdaptivePhoto } from '@/components/adaptive-photo';
import { AuthorAvatar } from '@/components/authenticated-avatar';
import { MemberProfileLink } from '@/components/member-profile-link';
import { AuthenticatedVideo } from '@/components/authenticated-video';
import { CommentsSheet } from '@/components/comments-sheet';
import { ReactionBar } from '@/components/reaction-bar';
import { ReactionSummarySheet } from '@/components/reaction-summary-sheet';
import { BottomSheet, Chip, IconButton, SheetAction } from '@/components/ui';
import { DEFAULT_REACTION, reactionStyles } from '@/constants/reactions';
import { colors, radii, spacing, type } from '@/constants/theme';
import { countLabel } from '@/i18n';
import { useTranslation } from '@/i18n/use-translation';
import { usePreference } from '@/stores/preferences-store';
import type { Reaction, TripFeedItem } from '@/types/models';
import { relativeTime, shortDate } from '@/utils/format';
import { pressureLabel } from '@/utils/units';

/** iOS will not present a second modal while the first is still dismissing. */
const SHEET_HANDOFF_MS = 240;

const DOUBLE_TAP_MS = 260;
/** Enough of the story to know whether to open the trip; the rest lives on its page. */
const NOTE_PREVIEW_LINES = 2;

interface TripPostCardProps {
  item: TripFeedItem;
  /** The signed-in member. Authorship, not the session, decides what the card offers. */
  viewerId: string;
  /**
   * The trip is handed back rather than captured.
   *
   * A card is one row of a long list, so its props decide whether the list can skip
   * re-rendering it. Zero-argument closures cannot: the parent has to build a new one per
   * card on every render, which makes every card's props new and defeats the memo below.
   * Taking the trip as an argument lets one handler serve every row.
   */
  onOpen: (trip: TripFeedItem) => void;
  onEdit: (trip: TripFeedItem) => void;
  onDelete: (trip: TripFeedItem) => void;
  onReact: (trip: TripFeedItem, reaction: Reaction | null) => void;
}

/**
 * One trip as it appears in a feed.
 *
 * The photo leads, because that is what a member scrolls for; the words and measurements
 * follow it. Everything destructive is behind the overflow menu, so a mis-tap next to the
 * author's name can no longer delete a trip.
 */
function TripPostCardView({
  item, viewerId, onOpen, onEdit, onDelete, onReact,
}: TripPostCardProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [breakdownOpen, setBreakdownOpen] = useState(false);
  const { language, t } = useTranslation();
  const isOwn = item.userId === viewerId;
  const lastTap = useRef(0);
  const openTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [burst] = useState(() => new Animated.Value(0));

  // A card can leave the list while its single-tap timer is still pending.
  useEffect(() => () => { if (openTimer.current) clearTimeout(openTimer.current); }, []);

  // A double tap on the photo is the fastest way to say "nice one"; it only ever adds a
  // reaction, because silently removing one on an accidental double tap reads as a bug.
  const handlePhotoTap = useCallback(() => {
    const now = Date.now();
    if (now - lastTap.current < DOUBLE_TAP_MS) {
      lastTap.current = 0;
      burst.setValue(0);
      Animated.sequence([
        Animated.spring(burst, { toValue: 1, useNativeDriver: true, speed: 20, bounciness: 12 }),
        Animated.timing(burst, { toValue: 0, duration: 260, delay: 260, useNativeDriver: true }),
      ]).start();
      if (!item.viewerReaction) onReact(item, DEFAULT_REACTION);
      return;
    }
    lastTap.current = now;
    // A single tap still opens the trip; it simply waits long enough to know it was single.
    openTimer.current = setTimeout(() => { if (lastTap.current === now) onOpen(item); }, DOUBLE_TAP_MS);
  }, [burst, item, onOpen, onReact]);

  // Bound to this row once, so the children below are not handed a new function on every
  // render of a card that has not changed.
  const open = useCallback(() => onOpen(item), [item, onOpen]);
  const react = useCallback(
    (reaction: Reaction | null) => onReact(item, reaction), [item, onReact],
  );

  const burstStyle = {
    opacity: burst,
    transform: [
      { scale: burst.interpolate({ inputRange: [0, 1], outputRange: [0.4, 1] }) },
    ],
  };
  const reactionStyle = reactionStyles[item.viewerReaction ?? DEFAULT_REACTION];
  const units = usePreference('units');

  return <View style={styles.card}>
    <View style={styles.header}>
      <MemberProfileLink member={item.author} style={styles.authorLink}>
        <AuthorAvatar author={item.author} size={38} />
        <View style={styles.headerCopy}>
        <View style={styles.nameRow}>
          <Text numberOfLines={1} style={styles.author}>{item.author.name}</Text>
          {isOwn ? <View style={styles.youTag}><Text style={styles.youTagText}>{t('You')}</Text></View> : null}
        </View>
        <Text numberOfLines={1} style={styles.meta}>
          {item.spotName} · {relativeTime(item.startedAt, language)}
        </Text>
        </View>
      </MemberProfileLink>
      <IconButton
        icon="ellipsis-horizontal"
        label={t('More actions for the trip at %{spot}', { spot: item.spotName })}
        onPress={() => setMenuOpen(true)}
        style={styles.menuButton}
      />
    </View>

    {item.coverPhotoId ? <Pressable
      accessibilityHint={t('Double tap to react')}
      accessibilityLabel={t('Open the trip at %{spot}', { spot: item.spotName })}
      accessibilityRole="button"
      onPress={handlePhotoTap}
    >
      {/* A clip cover renders one paused frame with a play badge. Tapping it opens the
          trip, where playback controls belong. */}
      {item.coverMediaKind === 'video' ? <View style={[styles.media, styles.videoCover]}>
        <AuthenticatedVideo
          accessibilityLabel={t('Video from the trip at %{spot} by %{name}', {
            spot: item.spotName,
            name: item.author.name,
          })}
          photoId={item.coverPhotoId}
          playable={false}
          style={StyleSheet.absoluteFill}
        />
        <MediaOverlay burstStyle={burstStyle} icon={reactionStyle.icon} item={item} />
      </View> : <AdaptivePhoto
        accessibilityLabel={t('Fishing trip at %{spot} by %{name}', {
          spot: item.spotName,
          name: item.author.name,
        })}
        ownerId={item.userId}
        photoId={item.coverPhotoId}
        style={styles.media}
        version={item.updatedAt}
      >
        <MediaOverlay burstStyle={burstStyle} icon={reactionStyle.icon} item={item} />
      </AdaptivePhoto>}
    </Pressable> : null}

    <ReactionBar
      commentCount={item.commentCount}
      onOpenBreakdown={() => setBreakdownOpen(true)}
      onOpenComments={() => setCommentsOpen(true)}
      onReact={react}
      reactionCount={item.reactionCount}
      viewerReaction={item.viewerReaction}
    />

    <Pressable
      accessibilityHint={t('Opens the full trip')}
      accessibilityLabel={t('Trip at %{spot}', { spot: item.spotName })}
      accessibilityRole="button"
      onPress={open}
      style={({ pressed }) => [styles.body, pressed && styles.bodyPressed]}
    >
      {item.catchRating ? <View
        accessibilityLabel={t('Rated %{rating} out of 5', { rating: item.catchRating })}
        style={styles.stars}
      >
        {[1, 2, 3, 4, 5].map((star) => <Ionicons
          color={star <= item.catchRating! ? colors.accent : colors.border}
          key={star}
          name="star"
          size={13}
        />)}
      </View> : null}

      {item.notes ? <Text numberOfLines={NOTE_PREVIEW_LINES} style={styles.notes}>{item.notes}</Text> : null}

      <View style={styles.chips}>
        <Chip icon={item.fishingMode === 'boat' ? 'boat-outline' : 'walk-outline'}>
          {t(item.fishingMode === 'boat' ? 'Boat' : 'Shore')}
        </Chip>
        {item.catchRating ? <Chip icon="star-outline" tone="brand">{item.catchRating}/5</Chip> : null}
        {item.airPressureHpa ? <Chip icon="speedometer-outline">{pressureLabel(item.airPressureHpa, units)}</Chip> : null}
      </View>
    </Pressable>

    <BottomSheet
      onClose={() => setMenuOpen(false)}
      subtitle={`${item.spotName} · ${shortDate(item.startedAt, language)}`}
      title={isOwn ? t('Your trip') : t("%{name}'s trip", { name: item.author.name })}
      visible={menuOpen}
    >
      <SheetAction
        icon="open-outline"
        label={t('Open trip')}
        description={t('Catches, conditions, photos and the map')}
        onPress={() => { setMenuOpen(false); open(); }}
      />
      <SheetAction
        icon="chatbubbles-outline"
        label={t('Comments')}
        description={item.commentCount
          ? countLabel(item.commentCount, 'comment', language)
          : t('Start the conversation')}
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
          onPress={() => { setMenuOpen(false); onEdit(item); }}
        />
        <SheetAction
          icon="trash-outline"
          label={t('Delete trip')}
          description={t('Removes the trip, its photos and comments')}
          tone="danger"
          onPress={() => { setMenuOpen(false); onDelete(item); }}
        />
      </> : null}
    </BottomSheet>

    {/* Mounted on demand: a feed holds many cards, and an unopened sheet should cost nothing. */}
    {breakdownOpen ? <ReactionSummarySheet
      onClose={() => setBreakdownOpen(false)}
      onReact={react}
      spotName={item.spotName}
      tripId={item.id}
      viewerReaction={item.viewerReaction}
      visible
    /> : null}

    {commentsOpen ? <CommentsSheet
      authorName={item.author.name}
      commentCount={item.commentCount}
      onClose={() => setCommentsOpen(false)}
      spotName={item.spotName}
      tripId={item.id}
      tripOwnerId={item.userId}
      visible
    /> : null}
  </View>;
}

/**
 * A feed is a long list of these, and a write now corrects the cache in place rather than
 * refetching it -- so a single reaction or comment re-renders the list that holds every
 * visible card. Each one carries an image, sometimes a video player, and two sheets, so
 * skipping the rows that did not change is the difference between a tap that lands and a
 * tap that stutters. The trip object is replaced whenever its data changes, which is
 * exactly the comparison the default shallow check performs.
 */
export const TripPostCard = memo(TripPostCardView);

/** The media count and the double-tap reaction burst, drawn over a photo or a clip alike. */
function MediaOverlay({ burstStyle, icon, item }: {
  burstStyle: Animated.WithAnimatedObject<ViewStyle>;
  icon: keyof typeof Ionicons.glyphMap;
  item: TripFeedItem;
}) {
  const { t } = useTranslation();
  return <>
    <View style={styles.mediaOverlay}>
      {item.galleryMediaCount > 1 ? <View style={styles.mediaBadge}>
        <Ionicons color={colors.white} name="images" size={13} />
        <Text style={styles.mediaBadgeText}>{item.galleryMediaCount}</Text>
      </View> : null}
      {item.coverMediaKind === 'video' ? <View style={styles.mediaBadge}>
        <Ionicons color={colors.white} name="videocam" size={13} />
        <Text style={styles.mediaBadgeText}>{t('Video')}</Text>
      </View> : null}
    </View>
    <View pointerEvents="none" style={styles.burstLayer}>
      <Animated.View style={burstStyle}>
        <Ionicons color={colors.white} name={icon} size={92} style={styles.burstIcon} />
      </Animated.View>
    </View>
  </>;
}

const styles = StyleSheet.create({
  card: { width: '100%', backgroundColor: colors.surface, paddingBottom: 2 },
  videoCover: { aspectRatio: 4 / 3 },
  header: {
    minHeight: 54, paddingHorizontal: spacing.lg, paddingVertical: spacing.xs,
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
  },
  // Pulled outward so the glyph, not the touch target, lines up with the content edge.
  menuButton: { marginRight: -spacing.sm },
  headerCopy: { flex: 1, gap: 2 },
  authorLink: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  author: { ...type.bodyStrong, fontWeight: '700', color: colors.ink, flexShrink: 1 },
  youTag: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: radii.xs, backgroundColor: colors.primaryFaint },
  youTagText: { ...type.caption, fontSize: 10, fontWeight: '800', color: colors.primaryDark },
  meta: { ...type.caption, color: colors.muted },
  media: { width: '100%', backgroundColor: colors.surfaceSunken, overflow: 'hidden' },
  mediaOverlay: {
    position: 'absolute', top: spacing.md, right: spacing.md, flexDirection: 'row', gap: spacing.sm,
  },
  mediaBadge: {
    minHeight: 30, paddingHorizontal: 10, borderRadius: radii.pill, flexDirection: 'row',
    alignItems: 'center', gap: 5, backgroundColor: 'rgba(5, 36, 48, 0.66)',
  },
  mediaBadgeText: { ...type.caption, fontWeight: '800', color: colors.white },
  burstLayer: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  burstIcon: { textShadowColor: 'rgba(5, 36, 48, 0.45)', textShadowRadius: 18, textShadowOffset: { width: 0, height: 4 } },
  body: { paddingHorizontal: spacing.lg, paddingTop: spacing.xs, paddingBottom: spacing.md, gap: 6 },
  bodyPressed: { backgroundColor: colors.surfaceSunken },
  stars: { flexDirection: 'row', gap: 2 },
  notes: { ...type.callout, color: colors.inkSoft },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
});
