import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useState } from 'react';
import { Animated, Modal, Pressable, StyleSheet, Text, View } from 'react-native';

import { reactionStyles } from '@/constants/reactions';
import { colors, radii, shadow, spacing, type } from '@/constants/theme';
import { useTranslation } from '@/i18n/use-translation';
import { REACTIONS, type Reaction } from '@/types/models';

const SLOT_WIDTH = 68;
/** The island's own size, needed up front so the finger can be mapped onto its slots. */
export const TRAY_WIDTH = REACTIONS.length * SLOT_WIDTH + spacing.sm * 2;
export const TRAY_HEIGHT = 62;
/** The breathing room between the island and the button that opened it. */
export const TRAY_GAP = 8;

/** The box the island occupies on screen. */
export interface TrayBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Reaching this far above the island abandons the choice. */
const SLACK_ABOVE = 64;
/** Below it, the band has to reach past the button the finger started on. */
const SLACK_BELOW = 112;
const SLACK_SIDE = 28;

/**
 * Which reaction a finger at these screen coordinates is aiming at, or null for none.
 *
 * The band is deliberately taller than the island: the finger starts on the button below
 * it and often slides sideways rather than up, and that should still aim.
 */
export function slotAtPoint(bounds: TrayBounds | null, x: number, y: number): number | null {
  if (!bounds || bounds.width <= 0) return null;
  if (y < bounds.y - SLACK_ABOVE || y > bounds.y + bounds.height + SLACK_BELOW) return null;
  if (x < bounds.x - SLACK_SIDE || x > bounds.x + bounds.width + SLACK_SIDE) return null;
  const slot = Math.floor(((x - bounds.x) / bounds.width) * REACTIONS.length);
  return Math.min(REACTIONS.length - 1, Math.max(0, slot));
}

/**
 * The reaction island while a finger is still down, floating above the button that opened it.
 *
 * It draws the choice and nothing else: the touch is still held by the button underneath,
 * so the island takes no touches of its own (`pointerEvents` is off) and the whole pick
 * stays one gesture — press, slide onto a reaction, let go.
 */
export function ReactionTray({ hovered, viewerReaction }: {
  hovered: number | null;
  viewerReaction: Reaction | null;
}) {
  const [entrance] = useState(() => new Animated.Value(0));

  useEffect(() => {
    Animated.spring(entrance, { toValue: 1, useNativeDriver: true, speed: 20, bounciness: 9 }).start();
  }, [entrance]);

  return <Animated.View
    accessibilityElementsHidden
    importantForAccessibility="no-hide-descendants"
    pointerEvents="none"
    style={[
      styles.tray,
      styles.floating,
      shadow.lg,
      {
        opacity: entrance,
        transform: [
          { scale: entrance.interpolate({ inputRange: [0, 1], outputRange: [0.86, 1] }) },
          { translateY: entrance.interpolate({ inputRange: [0, 1], outputRange: [12, 0] }) },
        ],
      },
    ]}
  >
    {REACTIONS.map((reaction, index) => <TraySlot
      active={hovered === index}
      key={reaction}
      reaction={reaction}
      selected={viewerReaction === reaction}
    />)}
  </Animated.View>;
}

/**
 * The same island once the finger is up, held in place and now tappable.
 *
 * A member who lifts without aiming — or whose drag the scrolling list interrupted —
 * should not have to press and hold a second time. With no touch in flight there is
 * nothing left to cancel, so this half can live in a window of its own, which is also the
 * only way its buttons can be tapped: it is drawn above its own row, and Android does not
 * deliver touches to a view outside its parent's bounds.
 */
export function PinnedReactionTray({ bounds, viewerReaction, onPick, onDismiss }: {
  bounds: TrayBounds;
  viewerReaction: Reaction | null;
  onPick: (slot: number) => void;
  onDismiss: () => void;
}) {
  const { t } = useTranslation();
  return <Modal animationType="none" onRequestClose={onDismiss} statusBarTranslucent transparent visible>
    <Pressable
      accessibilityLabel={t('Close reactions')}
      accessibilityRole="button"
      onPress={onDismiss}
      style={StyleSheet.absoluteFill}
    />
    <View
      accessibilityRole="menu"
      style={[
        styles.tray,
        shadow.lg,
        { position: 'absolute', left: bounds.x, top: bounds.y, width: bounds.width, height: bounds.height },
      ]}
    >
      {REACTIONS.map((reaction, index) => <TraySlot
        active={false}
        key={reaction}
        onPress={() => onPick(index)}
        reaction={reaction}
        selected={viewerReaction === reaction}
      />)}
    </View>
  </Modal>;
}

function TraySlot({ reaction, active, selected, onPress }: {
  reaction: Reaction;
  active: boolean;
  selected: boolean;
  onPress?: () => void;
}) {
  const { t } = useTranslation();
  const [lift] = useState(() => new Animated.Value(0));
  const style = reactionStyles[reaction];

  useEffect(() => {
    Animated.spring(lift, {
      toValue: active ? 1 : 0, useNativeDriver: true, speed: 26, bounciness: 14,
    }).start();
  }, [active, lift]);

  const content = <Animated.View
    style={[
      styles.slot,
      {
        transform: [
          { scale: lift.interpolate({ inputRange: [0, 1], outputRange: [1, 1.22] }) },
          { translateY: lift.interpolate({ inputRange: [0, 1], outputRange: [0, -6] }) },
        ],
      },
    ]}
  >
    <View style={[
      styles.icon,
      { backgroundColor: style.soft },
      selected && { borderWidth: 2, borderColor: style.tint },
    ]}>
      <Ionicons color={style.tint} name={style.icon} size={22} />
    </View>
    <Text numberOfLines={1} style={[styles.label, active && { color: style.tint, fontWeight: '800' }]}>
      {t(style.label)}
    </Text>
  </Animated.View>;

  // Both halves lay their slots out identically, so the finger mapping stays true for the
  // drag and the tap alike.
  if (!onPress) return <View style={styles.slotBox}>{content}</View>;
  return <Pressable
    accessibilityLabel={t(style.label)}
    accessibilityRole="menuitem"
    accessibilityState={{ selected }}
    onPress={onPress}
    style={styles.slotBox}
  >
    {content}
  </Pressable>;
}

const styles = StyleSheet.create({
  tray: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: spacing.sm, borderRadius: radii.pill,
    backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.borderSoft,
  },
  // Anchored to the top edge of the action row it belongs to.
  floating: {
    position: 'absolute', bottom: '100%', left: 0, marginBottom: TRAY_GAP,
    width: TRAY_WIDTH, maxWidth: '100%', height: TRAY_HEIGHT,
  },
  slotBox: { flex: 1, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' },
  slot: { alignItems: 'center', justifyContent: 'center', gap: 2 },
  icon: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  label: { ...type.caption, fontSize: 9, lineHeight: 11, fontWeight: '600', color: colors.muted },
});
