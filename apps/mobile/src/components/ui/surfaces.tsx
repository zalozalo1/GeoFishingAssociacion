import Ionicons from '@expo/vector-icons/Ionicons';
import type { ReactNode } from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { colors, radii, shadow, spacing, tintForName, type } from '@/constants/theme';
import { useTranslation } from '@/i18n/use-translation';

type IconName = keyof typeof Ionicons.glyphMap;

export function Card({ children, style, variant = 'raised', padded = true }: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  variant?: 'raised' | 'flat' | 'outline' | 'sunken';
  padded?: boolean;
}) {
  return <View style={[
    styles.card,
    padded && styles.cardPadded,
    variant === 'raised' && [styles.cardRaised, shadow.sm],
    variant === 'outline' && styles.cardOutline,
    variant === 'sunken' && styles.cardSunken,
    style,
  ]}>{children}</View>;
}

export function SectionHeader({ title, hint, action, style }: {
  title: string;
  hint?: string;
  action?: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  return <View style={[styles.sectionHeader, style]}>
    <View style={styles.sectionCopy}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {hint ? <Text style={styles.sectionHint}>{hint}</Text> : null}
    </View>
    {action}
  </View>;
}

export function Avatar({ name, size = 42, ring = false, style }: {
  name: string;
  size?: number;
  /** A light halo, for avatars that sit on photography or a coloured header. */
  ring?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { t } = useTranslation();
  const initials = name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('') || 'A';
  const tint = tintForName(name || 'A');
  return <View
    accessibilityLabel={t('%{name} avatar', { name })}
    style={[
      styles.avatar,
      { width: size, height: size, borderRadius: size / 2, backgroundColor: tint.background },
      ring && { borderWidth: Math.max(2, Math.round(size * 0.06)), borderColor: colors.white },
      style,
    ]}
  >
    <Text style={[styles.avatarText, { fontSize: Math.round(size * 0.38), color: tint.text }]}>{initials}</Text>
  </View>;
}

export type ChipTone = 'neutral' | 'brand' | 'accent' | 'coral' | 'success' | 'danger' | 'inverse';

const chipTones: Record<ChipTone, { background: string; text: string }> = {
  neutral: { background: colors.surfaceSunken, text: colors.inkSoft },
  brand: { background: colors.primaryFaint, text: colors.primaryDark },
  accent: { background: colors.accentSoft, text: colors.warning },
  coral: { background: colors.coralSoft, text: colors.coral },
  success: { background: colors.successSoft, text: colors.success },
  danger: { background: colors.dangerSoft, text: colors.danger },
  inverse: { background: 'rgba(5, 36, 48, 0.72)', text: colors.white },
};

export function Chip({ icon, children, tone = 'neutral', style }: {
  icon?: IconName;
  children: ReactNode;
  tone?: ChipTone;
  style?: StyleProp<ViewStyle>;
}) {
  const palette = chipTones[tone];
  return <View style={[styles.chip, { backgroundColor: palette.background }, style]}>
    {icon ? <Ionicons color={palette.text} name={icon} size={13} /> : null}
    <Text numberOfLines={1} style={[styles.chipText, { color: palette.text }]}>{children}</Text>
  </View>;
}

export function Badge({ children, tone = 'brand' }: { children: ReactNode; tone?: ChipTone }) {
  const palette = chipTones[tone];
  return <View style={[styles.badge, { backgroundColor: palette.background }]}>
    <Text style={[styles.badgeText, { color: palette.text }]}>{children}</Text>
  </View>;
}

export function StatTile({ icon, value, label, tone = 'brand', style }: {
  icon: IconName;
  value: ReactNode;
  label: string;
  tone?: ChipTone;
  style?: StyleProp<ViewStyle>;
}) {
  const palette = chipTones[tone];
  return <View accessibilityLabel={`${value} ${label}`} style={[styles.stat, shadow.sm, style]}>
    <View style={[styles.statIcon, { backgroundColor: palette.background }]}>
      <Ionicons color={palette.text} name={icon} size={18} />
    </View>
    <Text style={styles.statValue}>{value}</Text>
    <Text numberOfLines={2} style={styles.statLabel}>{label}</Text>
  </View>;
}

const styles = StyleSheet.create({
  card: { borderRadius: radii.lg, backgroundColor: colors.surface },
  cardPadded: { padding: spacing.lg },
  cardRaised: { borderWidth: 1, borderColor: colors.borderSoft },
  cardOutline: { borderWidth: 1, borderColor: colors.border, backgroundColor: 'transparent' },
  cardSunken: { backgroundColor: colors.surfaceSunken },
  sectionHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    gap: spacing.md, marginBottom: spacing.md,
  },
  sectionCopy: { flex: 1, gap: 1 },
  sectionTitle: { ...type.heading, color: colors.ink },
  sectionHint: { ...type.caption, color: colors.muted },
  avatar: { alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontWeight: '800', letterSpacing: -0.2 },
  chip: {
    minHeight: 26, paddingHorizontal: 9, borderRadius: radii.pill,
    flexDirection: 'row', alignItems: 'center', gap: 4,
  },
  chipText: { ...type.caption, fontSize: 11, fontWeight: '700' },
  badge: { alignSelf: 'flex-start', paddingHorizontal: 9, paddingVertical: 4, borderRadius: radii.xs },
  badgeText: { ...type.overline },
  stat: {
    flex: 1, minHeight: 108, padding: spacing.md, borderRadius: radii.lg, gap: 2,
    backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.borderSoft,
  },
  statIcon: {
    width: 34, height: 34, borderRadius: radii.sm, alignItems: 'center', justifyContent: 'center',
    marginBottom: spacing.sm,
  },
  statValue: { ...type.title, color: colors.ink },
  statLabel: { ...type.caption, color: colors.muted },
});
