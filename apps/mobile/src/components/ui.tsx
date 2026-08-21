import { Ionicons } from '@expo/vector-icons';
import type { ComponentProps, ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { colors, radii, spacing } from '@/constants/colors';

export function ScreenHeader({ eyebrow, title, action }: { eyebrow?: string; title: string; action?: ReactNode }) {
  return <View style={styles.header}>
    <View style={styles.headerText}>{eyebrow ? <Text style={styles.eyebrow}>{eyebrow}</Text> : null}<Text style={styles.title}>{title}</Text></View>
    {action}
  </View>;
}

export function Card({ children, style }: { children: ReactNode; style?: ComponentProps<typeof View>['style'] }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

export function Avatar({ name, size = 42 }: { name: string; size?: number }) {
  const initials = name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('') || 'A';
  return <View accessibilityLabel={`${name}'s avatar`} style={[styles.avatar, { width: size, height: size, borderRadius: size / 2 }]}>
    <Text style={[styles.avatarText, { fontSize: size * 0.34 }]}>{initials}</Text>
  </View>;
}

export function IconButton({ icon, label, color = colors.ink, ...props }:
  Omit<ComponentProps<typeof Pressable>, 'children'> & { icon: keyof typeof Ionicons.glyphMap; label: string; color?: string }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} hitSlop={8} {...props}
    style={(state) => [styles.iconButton, state.pressed && styles.pressed,
      typeof props.style === 'function' ? props.style(state) : props.style]}>
    <Ionicons name={icon} size={23} color={color} />
  </Pressable>;
}

export function MetricChip({ icon, children }: { icon: keyof typeof Ionicons.glyphMap; children: ReactNode }) {
  return <View style={styles.metricChip}><Ionicons name={icon} size={15} color={colors.primaryDark} />
    <Text style={styles.metricChipText}>{children}</Text></View>;
}

export function Field({ label, error, containerStyle, ...props }: ComponentProps<typeof TextInput> & {
  label: string;
  error?: string;
  containerStyle?: ComponentProps<typeof View>['style'];
}) {
  return <View style={[styles.fieldWrap, containerStyle]}>
    <Text style={styles.label}>{label}</Text>
    <TextInput accessibilityLabel={props.accessibilityLabel ?? label} aria-invalid={Boolean(error)}
      placeholderTextColor={colors.muted} {...props} style={[styles.input, props.multiline && styles.multiline, props.style]} />
    {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
  </View>;
}

export function PrimaryButton({ title, busy, variant = 'primary', ...props }:
  ComponentProps<typeof Pressable> & { title: string; busy?: boolean; variant?: 'primary' | 'secondary' | 'danger' }) {
  return <Pressable accessibilityRole="button" {...props} disabled={props.disabled || busy}
    accessibilityState={{ ...props.accessibilityState, busy: Boolean(busy), disabled: Boolean(props.disabled || busy) }}
    style={(state) => [styles.button, styles[`${variant}Button`], state.pressed && styles.pressed,
      (props.disabled || busy) && styles.disabled, typeof props.style === 'function' ? props.style(state) : props.style]}>
    {busy ? <ActivityIndicator color={variant === 'secondary' ? colors.primary : colors.white} />
      : <Text style={[styles.buttonText, variant === 'secondary' && styles.secondaryButtonText]}>{title}</Text>}
  </Pressable>;
}

export function EmptyState({ title, body }: { title: string; body: string }) {
  return <View style={styles.empty}><Text style={styles.emptyTitle}>{title}</Text><Text style={styles.body}>{body}</Text></View>;
}

export function LoadingState({ label = 'Loading' }: { label?: string }) {
  return <View accessibilityLabel={label} accessibilityRole="progressbar" style={styles.empty}>
    <ActivityIndicator color={colors.primary} size="large" />
    <Text style={styles.body}>{label}</Text>
  </View>;
}

export function ErrorState({ title = 'Could not load', body, onRetry }: {
  title?: string;
  body: string;
  onRetry: () => void;
}) {
  return <View style={styles.empty}>
    <Text accessibilityLiveRegion="polite" style={styles.emptyTitle}>{title}</Text>
    <Text style={styles.body}>{body}</Text>
    <PrimaryButton title="Try again" variant="secondary" onPress={onRetry} style={styles.retryButton} />
  </View>;
}

export function InlineError({ body, onRetry }: { body: string; onRetry: () => void }) {
  return <View accessibilityRole="alert" style={styles.inlineError}>
    <View style={styles.inlineErrorCopy}>
      <Text style={styles.inlineErrorTitle}>Could not refresh</Text>
      <Text style={styles.inlineErrorBody}>{body}</Text>
    </View>
    <PrimaryButton title="Retry" variant="secondary" onPress={onRetry} style={styles.inlineRetry} />
  </View>;
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md, marginBottom: spacing.lg },
  headerText: { flex: 1 },
  eyebrow: { color: colors.primary, fontSize: 13, fontWeight: '800', letterSpacing: 1, textTransform: 'uppercase', marginBottom: 4 },
  title: { color: colors.ink, fontSize: 30, fontWeight: '800', letterSpacing: -0.8 },
  card: { backgroundColor: colors.surface, padding: spacing.md, borderRadius: radii.md, borderWidth: 1, borderColor: colors.border,
    shadowColor: colors.navyDeep, shadowOpacity: 0.05, shadowRadius: 12, shadowOffset: { width: 0, height: 5 }, elevation: 2 },
  fieldWrap: { gap: spacing.xs, marginBottom: spacing.md },
  label: { color: colors.ink, fontSize: 14, fontWeight: '700' },
  input: { minHeight: 52, borderRadius: radii.sm, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface,
    paddingHorizontal: 14, color: colors.ink, fontSize: 16 },
  multiline: { minHeight: 100, paddingTop: 14, textAlignVertical: 'top' },
  error: { color: colors.danger, fontSize: 13 },
  button: { minHeight: 56, borderRadius: radii.md, paddingHorizontal: spacing.lg, alignItems: 'center', justifyContent: 'center' },
  primaryButton: { backgroundColor: colors.primary },
  secondaryButton: { backgroundColor: colors.primarySoft, borderWidth: 1, borderColor: '#B6DFCF' },
  dangerButton: { backgroundColor: colors.danger },
  buttonText: { color: colors.white, fontSize: 17, fontWeight: '800' },
  secondaryButtonText: { color: colors.primaryDark },
  pressed: { opacity: 0.82, transform: [{ scale: 0.99 }] },
  disabled: { opacity: 0.55 },
  empty: { paddingVertical: 48, alignItems: 'center', gap: spacing.sm },
  emptyTitle: { color: colors.ink, fontSize: 20, fontWeight: '800' },
  body: { color: colors.muted, fontSize: 15, lineHeight: 22, textAlign: 'center' },
  retryButton: { alignSelf: 'stretch', minWidth: 180, marginTop: spacing.sm },
  inlineError: { borderRadius: radii.md, borderWidth: 1, borderColor: colors.danger, backgroundColor: colors.dangerSoft,
    padding: spacing.sm, gap: spacing.sm, marginBottom: spacing.md },
  inlineErrorCopy: { gap: 2 }, inlineErrorTitle: { color: colors.danger, fontWeight: '900' },
  inlineErrorBody: { color: colors.inkSoft, fontSize: 12, lineHeight: 17 }, inlineRetry: { alignSelf: 'flex-start', minWidth: 104 },
  avatar: { backgroundColor: colors.navy, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: colors.white },
  avatarText: { color: colors.white, fontWeight: '900' },
  iconButton: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  metricChip: { minHeight: 34, paddingHorizontal: 11, borderRadius: radii.pill, backgroundColor: colors.primarySoft,
    flexDirection: 'row', alignItems: 'center', gap: 6 },
  metricChipText: { color: colors.primaryDark, fontSize: 13, fontWeight: '700' },
});
