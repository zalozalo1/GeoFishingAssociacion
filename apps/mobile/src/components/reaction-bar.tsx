import Ionicons from '@expo/vector-icons/Ionicons';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import {
  PinnedReactionTray,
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
 * adds their own. A tap applies the default reaction and a hold opens the full set in a
 * modal tray. Using Pressable for both gestures is important on Android: Samsung's scroll
 * containers can terminate raw responder gestures before their release handler fires.
 */
export function ReactionBar({
  reactionCount, commentCount, viewerReaction, summary, onReact, onOpenComments, onOpenBreakdown,
}: ReactionBarProps) {
  const { language, t } = useTranslation();
  const [trayOpen, setTrayOpen] = useState(false);
  const [bounds, setBounds] = useState<TrayBounds | null>(null);
  const [pop] = useState(() => new Animated.Value(0));
  const actionsRef = useRef<View>(null);
  const longPressTriggered = useRef(false);
  const previousReaction = useRef(viewerReaction);
  const active = viewerReaction ? reactionStyles[viewerReaction] : null;

  const viewerReactionRef = useRef(viewerReaction);
  const onReactRef = useRef(onReact);
  useEffect(() => { viewerReactionRef.current = viewerReaction; }, [viewerReaction]);
  useEffect(() => { onReactRef.current = onReact; }, [onReact]);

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
    setTrayOpen(false);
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
      setBounds(box);
      setTrayOpen(true);
    });
  }, []);

  /** Applies the selected reaction, toggling one already given. */
  const pickSlot = useCallback((slot: number) => {
    closeTray();
    const reaction = REACTIONS[slot];
    if (!reaction) return;
    apply(viewerReactionRef.current === reaction ? null : reaction);
  }, [apply, closeTray]);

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
      <Pressable
        accessibilityActions={[{ name: 'longpress', label: t('Choose a reaction') }]}
        accessibilityHint={t('Hold to choose another reaction')}
        accessibilityLabel={active ? t('%{reaction}, added', { reaction: t(active.label) }) : t('React')}
        accessibilityRole="button"
        accessibilityState={{ selected: Boolean(viewerReaction) }}
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === 'longpress') openTray();
        }}
        delayLongPress={280}
        onLongPress={() => {
          longPressTriggered.current = true;
          openTray();
        }}
        onPress={() => {
          if (longPressTriggered.current) return;
          apply(viewerReactionRef.current ? null : DEFAULT_REACTION);
        }}
        onPressIn={() => { longPressTriggered.current = false; }}
        style={({ pressed }) => [styles.action, pressed && styles.actionPressed]}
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
      </Pressable>

      <Pressable
        accessibilityLabel={t('Comment')}
        accessibilityRole="button"
        onPress={onOpenComments}
        style={({ pressed }) => [styles.action, pressed && styles.actionPressed]}
      >
        <Ionicons color={colors.muted} name="chatbubble-outline" size={20} />
        <Text numberOfLines={1} style={styles.actionLabel}>{t('Comment')}</Text>
      </Pressable>

    </View>

    {trayOpen && bounds ? <PinnedReactionTray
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
