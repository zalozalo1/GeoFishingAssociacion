import Ionicons from '@expo/vector-icons/Ionicons';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { colors, layout, radii, spacing, type } from '@/constants/theme';

import { SegmentedControl, type SegmentOption } from './inputs';

type IconName = keyof typeof Ionicons.glyphMap;

/**
 * The building blocks of a settings screen.
 *
 * A settings list is read by scanning, not by reading: the group heading says what an area
 * is for, and every row inside it is one decision with one control. Rows share a fixed
 * left rail of tinted glyphs so the eye can travel down the column without re-reading
 * labels, and a group is one card so a divider never has to do the grouping alone.
 */
export function SettingsGroup({ title, hint, children, style }: {
  title: string;
  hint?: string;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  return <View style={[styles.group, style]}>
    <Text style={styles.groupTitle}>{title}</Text>
    {hint ? <Text style={styles.groupHint}>{hint}</Text> : null}
    <View style={styles.card}>{children}</View>
  </View>;
}

export type RowTone = 'default' | 'brand' | 'danger';

const rowTones: Record<RowTone, { background: string; glyph: string; label: string }> = {
  default: { background: colors.surfaceSunken, glyph: colors.inkSoft, label: colors.ink },
  brand: { background: colors.primaryFaint, glyph: colors.primaryDark, label: colors.ink },
  danger: { background: colors.dangerSoft, glyph: colors.danger, label: colors.danger },
};

/**
 * One line of a settings group.
 *
 * `onPress` decides what the row is: with one it navigates or acts and shows a chevron,
 * without one it is a fact about the account and stays visibly inert. `value` is the
 * current answer, shown on the row itself so nothing has to be opened to be read.
 */
export function SettingsRow({
  icon, label, description, value, tone = 'default', onPress, busy = false, accessory, last = false,
}: {
  icon: IconName;
  label: string;
  description?: string;
  value?: string;
  tone?: RowTone;
  onPress?: () => void;
  busy?: boolean;
  /** Replaces the chevron, for a row whose control lives inline. */
  accessory?: ReactNode;
  last?: boolean;
}) {
  const palette = rowTones[tone];
  const body = <>
    <View style={[styles.rowIcon, { backgroundColor: palette.background }]}>
      <Ionicons color={palette.glyph} name={icon} size={19} />
    </View>
    <View style={styles.rowCopy}>
      <Text style={[styles.rowLabel, { color: palette.label }]}>{label}</Text>
      {description ? <Text style={styles.rowDescription}>{description}</Text> : null}
    </View>
    {value ? <Text numberOfLines={1} style={styles.rowValue}>{value}</Text> : null}
    {accessory ?? (onPress
      ? <Ionicons color={colors.faint} name={busy ? 'ellipsis-horizontal' : 'chevron-forward'} size={18} />
      : null)}
  </>;

  if (!onPress) {
    return <View style={[styles.row, !last && styles.rowDivided]}>{body}</View>;
  }
  return <Pressable
    accessibilityLabel={value ? `${label}, ${value}` : label}
    accessibilityRole="button"
    accessibilityState={{ disabled: busy }}
    disabled={busy}
    onPress={onPress}
    style={({ pressed }) => [
      styles.row,
      !last && styles.rowDivided,
      pressed && styles.rowPressed,
      busy && styles.rowBusy,
    ]}
  >{body}</Pressable>;
}

/**
 * A row whose answer is a small fixed set, chosen in place.
 *
 * The choice sits under its own label rather than behind a menu: with two or three options
 * the control is smaller than the menu that would hide it, and seeing the alternative is
 * how a member knows the setting exists at all.
 */
export function SettingsChoice<Value extends string>({
  icon, label, description, options, value, onChange, last = false,
}: {
  icon: IconName;
  label: string;
  description?: string;
  options: readonly SegmentOption<Value>[];
  value: Value;
  onChange: (value: Value) => void;
  last?: boolean;
}) {
  return <View style={[styles.choice, !last && styles.rowDivided]}>
    <View style={styles.choiceHeader}>
      <View style={[styles.rowIcon, { backgroundColor: colors.primaryFaint }]}>
        <Ionicons color={colors.primaryDark} name={icon} size={19} />
      </View>
      <View style={styles.rowCopy}>
        <Text style={styles.rowLabel}>{label}</Text>
        {description ? <Text style={styles.rowDescription}>{description}</Text> : null}
      </View>
    </View>
    <SegmentedControl onChange={onChange} options={options} value={value} />
  </View>;
}

/** The page shell: one measure, one rhythm, shared by every settings screen. */
export function SettingsScreenContent({ children }: { children: ReactNode }) {
  return <View style={styles.content}>{children}</View>;
}

const styles = StyleSheet.create({
  content: {
    width: '100%', maxWidth: layout.maxWidth, alignSelf: 'center',
    padding: spacing.lg, paddingBottom: spacing.huge, gap: spacing.xl,
  },
  group: { gap: spacing.xs },
  groupTitle: { ...type.overline, color: colors.muted, marginLeft: spacing.xs },
  groupHint: { ...type.caption, color: colors.faint, marginLeft: spacing.xs, marginBottom: spacing.xs },
  card: {
    borderRadius: radii.lg, backgroundColor: colors.surface,
    borderWidth: 1, borderColor: colors.borderSoft, overflow: 'hidden',
  },
  row: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.md,
    paddingHorizontal: spacing.md, paddingVertical: spacing.md, minHeight: layout.touch + 16,
  },
  rowDivided: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  rowPressed: { backgroundColor: colors.surfaceSunken },
  rowBusy: { opacity: 0.6 },
  rowIcon: {
    width: 36, height: 36, borderRadius: radii.sm,
    alignItems: 'center', justifyContent: 'center',
  },
  rowCopy: { flex: 1, gap: 1 },
  rowLabel: { ...type.bodyStrong, color: colors.ink },
  rowDescription: { ...type.caption, color: colors.muted },
  rowValue: { ...type.callout, color: colors.muted, maxWidth: 132, textAlign: 'right' },
  choice: { padding: spacing.md, gap: spacing.md },
  choiceHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
});
