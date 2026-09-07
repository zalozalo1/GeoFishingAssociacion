import type Ionicons from '@expo/vector-icons/Ionicons';

import { colors } from '@/constants/theme';
import type { TranslationKey } from '@/i18n';
import type { Reaction } from '@/types/models';

export interface ReactionStyle {
  icon: keyof typeof Ionicons.glyphMap;
  outlineIcon: keyof typeof Ionicons.glyphMap;
  /** The word a member reads on the button once the reaction is theirs. */
  label: TranslationKey;
  /** The word used when counting other members: "3 nice catches". */
  plural: string;
  tint: string;
  soft: string;
}

/**
 * How each reaction looks and reads.
 *
 * Every reaction carries its own colour and word so a count is never a bare number: the
 * summary row can say what members actually felt about a trip without opening anything.
 */
export const reactionStyles: Record<Reaction, ReactionStyle> = {
  like: {
    icon: 'heart', outlineIcon: 'heart-outline', label: 'Like', plural: 'likes',
    tint: colors.coral, soft: colors.coralSoft,
  },
  fish: {
    icon: 'fish', outlineIcon: 'fish-outline', label: 'Nice catch', plural: 'nice catches',
    tint: colors.primaryBright, soft: colors.primaryFaint,
  },
  fire: {
    icon: 'flame', outlineIcon: 'flame-outline', label: 'On fire', plural: 'on fire',
    tint: colors.accent, soft: colors.accentSoft,
  },
  wow: {
    icon: 'sparkles', outlineIcon: 'sparkles-outline', label: 'Wow', plural: 'wows',
    tint: colors.violet, soft: colors.violetSoft,
  },
};

/** The reaction a plain tap applies, and the one shown on an untouched button. */
export const DEFAULT_REACTION: Reaction = 'like';

export function reactionLabel(reaction: Reaction): string {
  return reactionStyles[reaction].label;
}
