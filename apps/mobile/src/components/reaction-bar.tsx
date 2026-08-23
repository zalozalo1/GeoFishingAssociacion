import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';

import { colors, radii, spacing } from '@/constants/colors';
import { REACTIONS, type Reaction } from '@/types/models';

const glyphs: Record<Reaction, { icon: keyof typeof Ionicons.glyphMap; label: string; tint: string }> = {
  like: { icon: 'heart', label: 'Like', tint: colors.coral },
  fish: { icon: 'fish', label: 'Nice catch', tint: colors.primary },
  fire: { icon: 'flame', label: 'On fire', tint: colors.accent },
  wow: { icon: 'sparkles', label: 'Wow', tint: colors.navy },
};

export function reactionLabel(reaction: Reaction): string {
  return glyphs[reaction].label;
}

interface ReactionBarProps {
  reactionCount: number;
  commentCount: number;
  viewerReaction: Reaction | null;
  onReact: (reaction: Reaction | null) => void;
  onOpenComments: () => void;
}

/**
 * The reaction and comment row under a trip.
 *
 * A tap toggles the member's default reaction; a long press opens the full set. That
 * keeps the common case one gesture without hiding the other three behind a menu the
 * member has to discover.
 */
export function ReactionBar({
  reactionCount, commentCount, viewerReaction, onReact, onOpenComments,
}: ReactionBarProps) {
  const [picking, setPicking] = useState(false);
  const active = viewerReaction ? glyphs[viewerReaction] : null;

  const choose = (reaction: Reaction) => {
    setPicking(false);
    onReact(viewerReaction === reaction ? null : reaction);
  };

  return <View style={styles.row}>
    <Pressable
      accessibilityHint="Long press to choose a different reaction"
      accessibilityLabel={viewerReaction
        ? `Remove your ${reactionLabel(viewerReaction).toLowerCase()} reaction`
        : 'React to this trip'}
      accessibilityRole="button"
      accessibilityState={{ selected: Boolean(viewerReaction) }}
      hitSlop={6}
      onLongPress={() => setPicking(true)}
      onPress={() => onReact(viewerReaction ? null : 'like')}
      style={({ pressed }) => [styles.action, pressed && styles.pressed]}
    >
      <Ionicons
        color={active ? active.tint : colors.muted}
        name={active ? active.icon : 'heart-outline'}
        size={23}
      />
      <Text style={[styles.count, active && { color: active.tint }]}>{reactionCount}</Text>
    </Pressable>

    <Pressable
      accessibilityLabel={`${commentCount} comments`}
      accessibilityRole="button"
      hitSlop={6}
      onPress={onOpenComments}
      style={({ pressed }) => [styles.action, pressed && styles.pressed]}
    >
      <Ionicons color={colors.muted} name="chatbubble-outline" size={22} />
      <Text style={styles.count}>{commentCount}</Text>
    </Pressable>

    <Modal animationType="fade" transparent visible={picking} onRequestClose={() => setPicking(false)}>
      <Pressable
        accessibilityLabel="Close reaction picker"
        accessibilityRole="button"
        onPress={() => setPicking(false)}
        style={styles.backdrop}
      >
        <View style={styles.picker}>
          {REACTIONS.map((reaction) => <Pressable
            accessibilityLabel={glyphs[reaction].label}
            accessibilityRole="button"
            accessibilityState={{ selected: viewerReaction === reaction }}
            key={reaction}
            onPress={() => choose(reaction)}
            style={({ pressed }) => [
              styles.option,
              viewerReaction === reaction && styles.optionActive,
              pressed && styles.pressed,
            ]}
          >
            <Ionicons color={glyphs[reaction].tint} name={glyphs[reaction].icon} size={27} />
            <Text style={styles.optionLabel}>{glyphs[reaction].label}</Text>
          </Pressable>)}
        </View>
      </Pressable>
    </Modal>
  </View>;
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg, paddingHorizontal: spacing.md, paddingTop: spacing.sm },
  action: { flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 40 },
  count: { color: colors.muted, fontWeight: '800', fontSize: 14 },
  pressed: { opacity: 0.6 },
  backdrop: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(5,43,64,0.35)', padding: spacing.lg },
  picker: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: spacing.sm, backgroundColor: colors.surface, borderRadius: radii.lg, padding: spacing.md },
  option: { minWidth: 92, minHeight: 84, borderRadius: radii.md, alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: spacing.sm, backgroundColor: colors.background },
  optionActive: { backgroundColor: colors.primarySoft, borderWidth: 2, borderColor: colors.primary },
  optionLabel: { color: colors.ink, fontSize: 12, fontWeight: '800' },
});
