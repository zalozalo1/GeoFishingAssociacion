import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Field } from '@/components/ui';
import { BAIT_OPTIONS } from '@/constants/baits';
import { colors, radii, spacing } from '@/constants/colors';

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
  labelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.sm },
  label: { color: colors.ink, fontSize: 15, fontWeight: '800' },
  hint: { color: colors.muted, fontSize: 12, fontWeight: '600' },
  options: { gap: spacing.sm, paddingRight: spacing.lg },
  option: { width: 88, gap: 7, alignItems: 'center', padding: 4, borderRadius: radii.md },
  selected: { backgroundColor: colors.primarySoft },
  pressed: { opacity: 0.76 },
  imageWrap: { width: 78, height: 72, borderRadius: radii.md, backgroundColor: colors.surface, borderWidth: 1,
    borderColor: colors.border, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  imageSelected: { borderColor: colors.primary, borderWidth: 2 },
  image: { width: 70, height: 62 },
  check: { position: 'absolute', top: 5, right: 5, width: 21, height: 21, borderRadius: 11,
    backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  optionLabel: { maxWidth: 82, color: colors.muted, fontSize: 12, fontWeight: '700' },
  selectedLabel: { color: colors.primaryDark },
});
