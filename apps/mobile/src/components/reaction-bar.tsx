import { Ionicons } from '@expo/vector-icons';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Pressable,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
} from 'react-native';

import {
  PinnedReactionTray,
  ReactionTray,
  slotAtPoint,
  TRAY_GAP,
  TRAY_HEIGHT,
  TRAY_WIDTH,
  type TrayBounds,
} from '@/components/reaction-tray';
import { DEFAULT_REACTION, reactionLabel, reactionStyles } from '@/constants/reactions';
import { colors, layout, radii, spacing, type } from '@/constants/theme';
import { countLabel, type AppLanguage, type Translate } from '@/i18n';
import { useTranslation } from '@/i18n/use-translation';
import { REACTIONS, type Reaction, type ReactionCount } from '@/types/models';

export { reactionLabel };

/**
 * How long a press must be held before the island opens instead of counting as a tap.
 * Kept short because an iOS scroll view sits on a new touch for a moment before handing
 * it over, and that wait is added to this one.
 */
const HOLD_MS = 160;
/** Movement that turns a press into an aim rather than a tap. */
const AIM_SLOP = 6;

interface ReactionBarProps {
  reactionCount: number;
  commentCount: number;
  viewerReaction: Reaction | null;
  /** Known breakdown, when the screen already has one. The feed does not. */
  summary?: ReactionCount[];
  onReact: (reaction: Reaction | null) => void;
  onOpenComments: () => void;
  onOpenBreakdown?: () => void;
}

/**
 * The reaction and comment controls under a trip.
 *
 * Two rows, because they answer different questions: the first says what the club already
 * thought of this trip and is tappable for the detail, the second is where this member
 * adds their own. A tap applies the default reaction. Holding floats the full set just
 * above the button and keeps following the same finger, so sliding onto a reaction and
 * letting go picks it. Letting go without aiming leaves the island up and tappable rather
 * than snatching it away, and so does a scroll that interrupts the drag.
 */
/**
 * `drag` follows a finger that is still down; `pinned` is the same island left standing
 * once it is not, which is the only state that can take taps of its own.
 */
type TrayMode = 'closed' | 'drag' | 'pinned';

export function ReactionBar({
  reactionCount, commentCount, viewerReaction, summary, onReact, onOpenComments, onOpenBreakdown,
}: ReactionBarProps) {
  const { language, t } = useTranslation();
  const [trayMode, setTrayMode] = useState<TrayMode>('closed');
  const [bounds, setBounds] = useState<TrayBounds | null>(null);
  const [hovered, setHovered] = useState<number | null>(null);
  const [pressing, setPressing] = useState(false);
  const [pop] = useState(() => new Animated.Value(0));
  const actionsRef = useRef<View>(null);
  const boundsRef = useRef<TrayBounds | null>(null);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const aimingRef = useRef(false);
  const startRef = useRef({ x: 0, y: 0 });
  const previousReaction = useRef(viewerReaction);
  const active = viewerReaction ? reactionStyles[viewerReaction] : null;

  // The gesture handlers read the live values through refs, so a re-render mid-drag
  // cannot hand them a stale reaction or an already-closed island.
  const trayModeRef = useRef<TrayMode>('closed');
  const viewerReactionRef = useRef(viewerReaction);
  const onReactRef = useRef(onReact);
  useEffect(() => { trayModeRef.current = trayMode; }, [trayMode]);
  useEffect(() => { viewerReactionRef.current = viewerReaction; }, [viewerReaction]);
  useEffect(() => { onReactRef.current = onReact; }, [onReact]);

  useEffect(() => () => { if (holdTimer.current) clearTimeout(holdTimer.current); }, []);

  useEffect(() => {
    if (previousReaction.current === viewerReaction) return;
    const added = viewerReaction !== null;
    previousReaction.current = viewerReaction;
    if (!added) return;
    pop.setValue(0);
    Animated.sequence([
      Animated.spring(pop, { toValue: 1, useNativeDriver: true, speed: 50, bounciness: 18 }),
      Animated.spring(pop, { toValue: 0, useNativeDriver: true, speed: 30, bounciness: 8 }),
    ]).start();
  }, [pop, viewerReaction]);

  const apply = useCallback((reaction: Reaction | null) => {
    AccessibilityInfo.announceForAccessibility(
      reaction ? t('%{reaction} added', { reaction: t(reactionStyles[reaction].label) }) : t('Reaction removed'),
    );
    onReactRef.current(reaction);
  }, [t]);

  const closeTray = useCallback(() => {
    aimingRef.current = false;
    setTrayMode('closed');
    setHovered(null);
  }, []);

  const openTray = useCallback(() => {
    // The island floats above the action row, so its box is derived from the row's.
    actionsRef.current?.measureInWindow((x, y, width) => {
      const box = {
        x,
        y: y - TRAY_GAP - TRAY_HEIGHT,
        width: Math.min(TRAY_WIDTH, width),
        height: TRAY_HEIGHT,
      };
      boundsRef.current = box;
      aimingRef.current = false;
      setBounds(box);
      setTrayMode('drag');
      setHovered(null);
    });
  }, []);

  /** Leaves the island standing where it is, ready to be tapped. */
  const pinTray = useCallback(() => {
    aimingRef.current = false;
    setHovered(null);
    setTrayMode((mode) => (mode === 'drag' ? 'pinned' : mode));
  }, []);

  /** Applies the reaction the finger came to rest on, toggling one already given. */
  const pickSlot = useCallback((slot: number) => {
    closeTray();
    const reaction = REACTIONS[slot];
    if (!reaction) return;
    apply(viewerReactionRef.current === reaction ? null : reaction);
  }, [apply, closeTray]);

  const beginPress = useCallback((event: GestureResponderEvent) => {
    const { pageX, pageY } = event.nativeEvent;
    startRef.current = { x: pageX, y: pageY };
    aimingRef.current = false;
    setPressing(true);
    if (holdTimer.current) clearTimeout(holdTimer.current);
    holdTimer.current = setTimeout(openTray, HOLD_MS);
    // Returning true blocks the native scroll view from claiming this touch. Without it
    // the list snatches the drag the moment the finger moves and the island vanishes
    // mid-choice; the cost is that a scroll started on this one small button is ignored.
    return true;
  }, [openTray]);

  const trackPress = useCallback((event: GestureResponderEvent) => {
    const { pageX, pageY } = event.nativeEvent;
    const travel = Math.abs(pageX - startRef.current.x) + Math.abs(pageY - startRef.current.y);
    if (trayModeRef.current !== 'drag') {
      // Movement before the tray opens means the member is scrolling, not choosing.
      if (travel > AIM_SLOP && holdTimer.current) clearTimeout(holdTimer.current);
      return;
    }
    if (!aimingRef.current && travel < AIM_SLOP) return;
    aimingRef.current = true;
    setHovered(slotAtPoint(boundsRef.current, pageX, pageY));
  }, []);

  const endPress = useCallback((event: GestureResponderEvent) => {
    const { pageX, pageY } = event.nativeEvent;
    if (holdTimer.current) clearTimeout(holdTimer.current);
    setPressing(false);
    if (trayModeRef.current === 'drag') {
      const slot = aimingRef.current ? slotAtPoint(boundsRef.current, pageX, pageY) : null;
      // Released without aiming: the island stays up so it can simply be tapped.
      if (slot == null) pinTray();
      else pickSlot(slot);
      return;
    }
    if (trayModeRef.current !== 'closed') return;
    const travel = Math.abs(pageX - startRef.current.x) + Math.abs(pageY - startRef.current.y);
    if (travel < AIM_SLOP) apply(viewerReactionRef.current ? null : DEFAULT_REACTION);
  }, [apply, pickSlot, pinTray]);

  // The scrolling list can take the touch away mid-drag. That ends the gesture, not the
  // member's intent, so the island stays behind rather than vanishing under their finger.
  const cancelPress = useCallback(() => {
    if (holdTimer.current) clearTimeout(holdTimer.current);
    setPressing(false);
    if (trayModeRef.current === 'drag') pinTray();
  }, [pinTray]);

  const scale = pop.interpolate({ inputRange: [0, 1], outputRange: [1, 1.35] });
  const hasSummary = reactionCount > 0 || commentCount > 0;

  return <View style={styles.wrap}>
    {hasSummary ? <View style={styles.summaryRow}>
      {reactionCount > 0 ? <Pressable
        accessibilityHint={t('Shows how the club reacted')}
        accessibilityLabel={countLabel(reactionCount, 'reaction', language)}
        accessibilityRole="button"
        hitSlop={8}
        onPress={onOpenBreakdown}
        style={({ pressed }) => [styles.summaryLeft, pressed && styles.dim]}
      >
        <ReactionGlyphs summary={summary} viewerReaction={viewerReaction} />
        <Text style={styles.summaryText}>{summaryLabel(reactionCount, viewerReaction, t, language)}</Text>
      </Pressable> : <View />}
      {commentCount > 0 ? <Pressable
        accessibilityLabel={countLabel(commentCount, 'comment', language)}
        accessibilityRole="button"
        hitSlop={8}
        onPress={onOpenComments}
        style={({ pressed }) => [pressed && styles.dim]}
      >
        <Text style={styles.summaryText}>{countLabel(commentCount, 'comment', language)}</Text>
      </Pressable> : null}
    </View> : null}

    <View collapsable={false} ref={actionsRef} style={styles.actions}>
      <View
        accessibilityActions={[{ name: 'longpress', label: t('Choose a reaction') }]}
        accessibilityHint={t('Hold and slide to choose another reaction')}
        accessibilityLabel={active ? t('%{reaction}, added', { reaction: t(active.label) }) : t('React')}
        accessibilityRole="button"
        accessibilityState={{ selected: Boolean(viewerReaction) }}
        onAccessibilityAction={(event) => {
          // A drag is not available to a screen reader, so the action opens the sheet,
          // where every reaction is a full row.
          if (event.nativeEvent.actionName === 'longpress') onOpenBreakdown?.();
        }}
        onResponderGrant={beginPress}
        onResponderMove={trackPress}
        onResponderRelease={endPress}
        onResponderTerminate={cancelPress}
        // A scroll that begins on this button belongs to the list behind it — but once the
        // island is open the drag is a choice being made, and the list may not take it.
        onResponderTerminationRequest={() => trayModeRef.current === 'closed'}
        onStartShouldSetResponder={() => true}
        style={[styles.action, pressing && styles.actionPressed]}
      >
        <Animated.View style={{ transform: [{ scale }] }}>
          <Ionicons
            color={active ? active.tint : colors.muted}
            name={active ? active.icon : 'heart-outline'}
            size={21}
          />
        </Animated.View>
        <Text numberOfLines={1} style={[styles.actionLabel, active ? { color: active.tint } : null]}>
          {active ? t(active.label) : t('React')}
        </Text>
      </View>

      <Pressable
        accessibilityLabel={t('Comment')}
        accessibilityRole="button"
        onPress={onOpenComments}
        style={({ pressed }) => [styles.action, pressed && styles.actionPressed]}
      >
        <Ionicons color={colors.muted} name="chatbubble-outline" size={20} />
        <Text numberOfLines={1} style={styles.actionLabel}>{t('Comment')}</Text>
      </Pressable>

      {trayMode === 'drag' ? <ReactionTray hovered={hovered} viewerReaction={viewerReaction} /> : null}
    </View>

    {trayMode === 'pinned' && bounds ? <PinnedReactionTray
      bounds={bounds}
      onDismiss={closeTray}
      onPick={pickSlot}
      viewerReaction={viewerReaction}
    /> : null}
  </View>;
}

/** Overlapping discs, one per reaction actually used. */
function ReactionGlyphs({ summary, viewerReaction }: { summary?: ReactionCount[]; viewerReaction: Reaction | null }) {
  const used = summary?.length
    ? summary.filter((entry) => entry.count > 0).slice(0, 3).map((entry) => entry.reaction)
    : [viewerReaction ?? DEFAULT_REACTION];

  return <View style={styles.glyphs}>
    {used.map((reaction, index) => {
      const style = reactionStyles[reaction];
      return <View key={reaction} style={[styles.glyph, { backgroundColor: style.soft }, index > 0 && styles.glyphStacked]}>
        <Ionicons color={style.tint} name={style.icon} size={12} />
      </View>;
    })}
  </View>;
}

function summaryLabel(count: number, viewerReaction: Reaction | null, t: Translate, language: AppLanguage): string {
  if (!viewerReaction) return String(count);
  return count === 1
    ? t('You')
    : t('You and %{others}', { others: countLabel(count - 1, 'other', language) });
}

const styles = StyleSheet.create({
  wrap: { gap: 2 },
  summaryRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: spacing.lg, minHeight: 26,
  },
  summaryLeft: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexShrink: 1 },
  summaryText: { ...type.caption, fontWeight: '600', color: colors.muted },
  glyphs: { flexDirection: 'row', alignItems: 'center' },
  glyph: {
    width: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center',
    borderWidth: 1.5, borderColor: colors.surface,
  },
  glyphStacked: { marginLeft: -8 },
  actions: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.xs,
    marginHorizontal: spacing.md, marginBottom: 2,
  },
  action: {
    flex: 1, minHeight: layout.touch - 4, borderRadius: radii.sm, flexDirection: 'row',
    alignItems: 'center', justifyContent: 'center', gap: 7,
  },
  actionPressed: { backgroundColor: colors.surfaceSunken },
  actionLabel: { ...type.caption, fontWeight: '700', color: colors.muted },
  dim: { opacity: 0.6 },
});
