import Ionicons from '@expo/vector-icons/Ionicons';
import { useState, type ComponentProps, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { colors, radii, spacing, type } from '@/constants/theme';

type IconName = keyof typeof Ionicons.glyphMap;

interface FieldProps extends ComponentProps<typeof TextInput> {
  label: string;
  hint?: string;
  error?: string;
  icon?: IconName;
  /** Shows a live character count once the value approaches `maxLength`. */
  showCount?: boolean;
  containerStyle?: ComponentProps<typeof View>['style'];
  labelStyle?: ComponentProps<typeof Text>['style'];
  trailing?: ReactNode;
}

/**
 * A labelled text input.
 *
 * The border reports state in one place: focus, error, and rest are visually distinct, so
 * a member never has to read the helper text to know something is wrong.
 */
export function Field({ label, hint, error, icon, showCount, containerStyle, labelStyle, trailing, ...props }: FieldProps) {
  const [focused, setFocused] = useState(false);
  const length = props.value?.length ?? 0;
  const nearLimit = Boolean(showCount && props.maxLength && length > props.maxLength * 0.8);

  return <View style={[styles.fieldWrap, containerStyle]}>
    <View style={styles.labelRow}>
      <Text style={[styles.label, labelStyle]}>{label}</Text>
      {nearLimit ? <Text style={styles.count}>{length}/{props.maxLength}</Text> : null}
    </View>
    <View style={[
      styles.inputShell,
      props.multiline && styles.inputShellMultiline,
      focused && styles.inputShellFocused,
      Boolean(error) && styles.inputShellError,
    ]}>
      {icon ? <Ionicons color={focused ? colors.primary : colors.faint} name={icon} size={19} /> : null}
      <TextInput
        accessibilityLabel={props.accessibilityLabel ?? label}
        aria-invalid={Boolean(error)}
        placeholderTextColor={colors.faint}
        {...props}
        onBlur={(event) => { setFocused(false); props.onBlur?.(event); }}
        onFocus={(event) => { setFocused(true); props.onFocus?.(event); }}
        style={[styles.input, props.multiline && styles.multiline, props.style]}
      />
      {trailing}
    </View>
    {error
      ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text>
      : hint ? <Text style={styles.hint}>{hint}</Text> : null}
  </View>;
}

export interface SegmentOption<Value extends string> {
  value: Value;
  label: string;
  icon?: IconName;
}

/**
 * A two-or-three way switch between views of the same content.
 *
 * Used where a filter must stay visible: hiding the alternative behind a menu makes
 * members forget the other view exists.
 */
export function SegmentedControl<Value extends string>({ options, value, onChange, style }: {
  options: readonly SegmentOption<Value>[];
  value: Value;
  onChange: (value: Value) => void;
  style?: ComponentProps<typeof View>['style'];
}) {
  return <View accessibilityRole="tablist" style={[styles.segmented, style]}>
    {options.map((option) => {
      const selected = option.value === value;
      return <Pressable
        accessibilityLabel={option.label}
        accessibilityRole="tab"
        accessibilityState={{ selected }}
        key={option.value}
        onPress={() => onChange(option.value)}
        style={({ pressed }) => [styles.segment, selected && styles.segmentSelected, pressed && styles.segmentPressed]}
      >
        {option.icon ? <Ionicons
          color={selected ? colors.primaryDark : colors.muted}
          name={option.icon}
          size={16}
        /> : null}
        <Text numberOfLines={1} style={[styles.segmentText, selected && styles.segmentTextSelected]}>{option.label}</Text>
      </Pressable>;
    })}
  </View>;
}

const styles = StyleSheet.create({
  fieldWrap: { gap: spacing.xs, marginBottom: spacing.md },
  labelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  label: { ...type.callout, fontWeight: '700', color: colors.inkSoft },
  count: { ...type.caption, color: colors.faint },
  inputShell: {
    minHeight: 50, borderRadius: radii.md, borderWidth: 1.5, borderColor: colors.border,
    backgroundColor: colors.surface, paddingHorizontal: spacing.md,
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
  },
  inputShellMultiline: { alignItems: 'flex-start', paddingVertical: spacing.sm },
  inputShellFocused: { borderColor: colors.primary, backgroundColor: colors.white },
  inputShellError: { borderColor: colors.danger, backgroundColor: colors.dangerSoft },
  input: { flex: 1, minHeight: 46, color: colors.ink, ...type.body, fontSize: 16 },
  multiline: { minHeight: 96, paddingTop: 4, textAlignVertical: 'top' },
  error: { ...type.caption, color: colors.danger },
  hint: { ...type.caption, color: colors.muted },
  segmented: {
    flexDirection: 'row', padding: 3, gap: 3, borderRadius: radii.pill,
    backgroundColor: colors.surfaceSunken,
  },
  segment: {
    flex: 1, minHeight: 38, borderRadius: radii.pill, flexDirection: 'row',
    alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: spacing.sm,
  },
  segmentSelected: { backgroundColor: colors.surface },
  segmentPressed: { opacity: 0.7 },
  segmentText: { ...type.caption, fontWeight: '700', color: colors.muted },
  segmentTextSelected: { color: colors.ink },
});
