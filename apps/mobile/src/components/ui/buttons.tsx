import Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text } from 'react-native';

import { colors, layout, radii, shadow, spacing, type } from '@/constants/theme';

type IconName = keyof typeof Ionicons.glyphMap;
export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

interface ButtonProps extends Omit<ComponentProps<typeof Pressable>, 'children'> {
  title: string;
  busy?: boolean;
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: IconName;
  iconRight?: IconName;
}

const tone: Record<ButtonVariant, { fill: string; text: string; border?: string }> = {
  primary: { fill: colors.primary, text: colors.white },
  secondary: { fill: colors.primaryFaint, text: colors.primaryDark, border: colors.primarySoft },
  ghost: { fill: 'transparent', text: colors.primaryDark },
  danger: { fill: colors.dangerSoft, text: colors.danger, border: '#F3CFCB' },
};

export function Button({
  title, busy, variant = 'primary', size = 'md', icon, iconRight, ...props
}: ButtonProps) {
  const palette = tone[variant];
  const disabled = Boolean(props.disabled || busy);
  return <Pressable
    accessibilityRole="button"
    {...props}
    disabled={disabled}
    accessibilityState={{ ...props.accessibilityState, busy: Boolean(busy), disabled }}
    style={(state) => [
      styles.button,
      styles[size],
      { backgroundColor: palette.fill },
      palette.border ? { borderWidth: 1, borderColor: palette.border } : null,
      variant === 'primary' && !disabled && shadow.sm,
      state.pressed && styles.pressed,
      disabled && styles.disabled,
      typeof props.style === 'function' ? props.style(state) : props.style,
    ]}
  >
    {busy ? <ActivityIndicator color={palette.text} /> : <>
      {icon ? <Ionicons color={palette.text} name={icon} size={size === 'sm' ? 17 : 19} /> : null}
      <Text numberOfLines={1} style={[styles.label, size === 'sm' && styles.labelSm, { color: palette.text }]}>{title}</Text>
      {iconRight ? <Ionicons color={palette.text} name={iconRight} size={size === 'sm' ? 17 : 19} /> : null}
    </>}
  </Pressable>;
}

/** The established name for the default action button, kept so callers read the same everywhere. */
export function PrimaryButton(props: ButtonProps) {
  return <Button {...props} />;
}

interface IconButtonProps extends Omit<ComponentProps<typeof Pressable>, 'children'> {
  icon: IconName;
  label: string;
  color?: string;
  /** `plain` sits on the surface, `soft` gets a tinted disc, `solid` is a filled control. */
  tone?: 'plain' | 'soft' | 'solid';
  size?: number;
}

export function IconButton({
  icon, label, color = colors.inkSoft, tone: variant = 'plain', size = 22, ...props
}: IconButtonProps) {
  const fill = variant === 'soft' ? colors.primaryFaint : variant === 'solid' ? colors.primary : 'transparent';
  const glyph = variant === 'solid' ? colors.white : color;
  return <Pressable
    accessibilityRole="button"
    accessibilityLabel={label}
    hitSlop={10}
    {...props}
    style={(state) => [
      styles.iconButton,
      { backgroundColor: fill },
      variant === 'solid' && shadow.sm,
      state.pressed && styles.pressed,
      typeof props.style === 'function' ? props.style(state) : props.style,
    ]}
  >
    <Ionicons color={glyph} name={icon} size={size} />
  </Pressable>;
}

/** The one always-reachable creative action on a scrolling screen. */
export function FloatingActionButton({ icon = 'add', label, ...props }: IconButtonProps) {
  return <Pressable
    accessibilityRole="button"
    accessibilityLabel={label}
    {...props}
    style={(state) => [styles.fab, shadow.lg, state.pressed && styles.fabPressed,
      typeof props.style === 'function' ? props.style(state) : props.style]}
  >
    <Ionicons color={colors.white} name={icon} size={26} />
  </Pressable>;
}

const styles = StyleSheet.create({
  button: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm,
    borderRadius: radii.md, paddingHorizontal: spacing.lg,
  },
  sm: { minHeight: 38, paddingHorizontal: spacing.md, borderRadius: radii.sm },
  md: { minHeight: layout.touch + 4 },
  lg: { minHeight: 54, borderRadius: radii.lg },
  label: { ...type.subhead },
  labelSm: { ...type.callout, fontWeight: '700' },
  pressed: { opacity: 0.86, transform: [{ scale: 0.985 }] },
  disabled: { opacity: 0.45 },
  iconButton: {
    width: layout.touch, height: layout.touch, borderRadius: radii.pill,
    alignItems: 'center', justifyContent: 'center',
  },
  fab: {
    width: 58, height: 58, borderRadius: 29, backgroundColor: colors.primary,
    alignItems: 'center', justifyContent: 'center',
  },
  fabPressed: { opacity: 0.9, transform: [{ scale: 0.94 }] },
});
