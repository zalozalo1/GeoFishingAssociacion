import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Field } from '@/components/ui';
import { BAIT_OPTIONS } from '@/constants/baits';
import { colors, radii, spacing, type } from '@/constants/theme';

export function BaitPicker({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const selected = BAIT_OPTIONS.find((option) => option.label === value);
  const custom = value.length > 0 && !selected;
  const [otherSelected, setOtherSelected] = useState(custom);

  return <View style={styles.wrap}>
    <View style={styles.labelRow}>
      <Text style={styles.label}>Choose your bait</Text>
      <Text style={styles.hint}>Tap one</Text>
    </View>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.options}>
      {BAIT_OPTIONS.map((option) => {
        const isSelected = option.id === 'other' ? (otherSelected || custom) : option.label === value;
        return <Pressable
          key={option.id}
          accessibilityRole="radio"
          accessibilityLabel={option.label}
          accessibilityState={{ selected: isSelected }}
          onPress={() => {
            const isOther = option.id === 'other';
            setOtherSelected(isOther);
            onChange(isOther ? (custom ? value : '') : option.label);
          }}
          style={({ pressed }) => [styles.option, isSelected && styles.selected, pressed && styles.pressed]}
        >
          <View style={[styles.imageWrap, isSelected && styles.imageSelected]}>
            {option.image
              ? <Image source={option.image} style={styles.image} resizeMode="contain" />
              : <Ionicons name="add" size={28} color={colors.primaryDark} />}
            {isSelected ? <View style={styles.check}><Ionicons name="checkmark" size={13} color={colors.white} /></View> : null}
          </View>
          <Text numberOfLines={1} style={[styles.optionLabel, isSelected && styles.selectedLabel]}>{option.label}</Text>
        </Pressable>;
      })}
    </ScrollView>
    {otherSelected || custom
      ? <Field label="Other bait" value={value} onChangeText={onChange} placeholder="Type the bait name" />
      : null}
  </View>;
}

const styles = StyleSheet.create({
  wrap: { marginBottom: spacing.md },
  labelRow: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.sm,
  },
  label: { ...type.callout, fontWeight: '700', color: colors.inkSoft },
  hint: { ...type.caption, color: colors.faint },
  options: { gap: spacing.sm, paddingRight: spacing.xl },
  option: { width: 86, gap: 6, alignItems: 'center', padding: spacing.xs, borderRadius: radii.md },
  selected: { backgroundColor: colors.primaryFaint },
  pressed: { opacity: 0.76 },
  imageWrap: {
    width: 76, height: 70, borderRadius: radii.md, backgroundColor: colors.surface, borderWidth: 1.5,
    borderColor: colors.borderSoft, alignItems: 'center', justifyContent: 'center', overflow: 'hidden',
  },
  imageSelected: { borderColor: colors.primary },
  image: { width: 68, height: 60 },
  check: {
    position: 'absolute', top: 4, right: 4, width: 20, height: 20, borderRadius: 10,
    backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center',
  },
  optionLabel: { maxWidth: 82, ...type.caption, fontWeight: '600', color: colors.muted, textAlign: 'center' },
  selectedLabel: { color: colors.primaryDark },
});
