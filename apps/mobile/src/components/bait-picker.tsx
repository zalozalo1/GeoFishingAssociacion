import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { BAIT_OPTIONS } from '@/constants/baits';
import { colors, radii, spacing, type } from '@/constants/theme';
import { useTranslation } from '@/i18n/use-translation';
import { MAX_BAITS } from '@/services/trip-contract';

const PRESET_LABELS = new Set(
  BAIT_OPTIONS.filter((option) => option.id !== 'other').map((option) => option.label.toLocaleLowerCase()),
);

const sameBait = (left: string, right: string) => left.toLocaleLowerCase() === right.toLocaleLowerCase();

/**
 * Which baits a trip was fished on.
 *
 * A day rarely runs on one bait: a member switches when the fish stop taking, and a
 * journal that records only the first one loses the part worth reading back. Selection is
 * therefore a set rather than a choice, capped at what the API will store, with anything
 * off the preset shelf added by name.
 */
export function BaitPicker({ value, onChange }: { value: string[]; onChange: (value: string[]) => void }) {
  const { t } = useTranslation();
  const [customDraft, setCustomDraft] = useState('');
  const customBaits = value.filter((bait) => !PRESET_LABELS.has(bait.toLocaleLowerCase()));
  const [otherOpen, setOtherOpen] = useState(customBaits.length > 0);
  const full = value.length >= MAX_BAITS;

  const toggle = (label: string) => {
    if (value.some((bait) => sameBait(bait, label))) {
      onChange(value.filter((bait) => !sameBait(bait, label)));
      return;
    }
    if (full) return;
    onChange([...value, label]);
  };

  const addCustom = () => {
    const bait = customDraft.trim();
    if (!bait || full || value.some((existing) => sameBait(existing, bait))) {
      setCustomDraft('');
      return;
    }
    onChange([...value, bait]);
    setCustomDraft('');
  };

  return <View style={styles.wrap}>
    <View style={styles.labelRow}>
      <Text style={styles.label}>{t('Choose your baits')}</Text>
      <Text style={styles.hint}>{value.length
        ? t('%{selected}/%{max} selected', { selected: value.length, max: MAX_BAITS })
        : t('Tap all you used')}</Text>
    </View>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.options}>
      {BAIT_OPTIONS.map((option) => {
        const isOther = option.id === 'other';
        const isSelected = isOther ? otherOpen || customBaits.length > 0 : value.some((bait) => sameBait(bait, option.label));
        const unavailable = !isSelected && full && !isOther;
        return <Pressable
          accessibilityLabel={t(option.label)}
          accessibilityRole="checkbox"
          accessibilityState={{ checked: isSelected, disabled: unavailable }}
          disabled={unavailable}
          key={option.id}
          onPress={() => (isOther ? setOtherOpen((open) => !open) : toggle(option.label))}
          style={({ pressed }) => [
            styles.option,
            isSelected && styles.selected,
            unavailable && styles.unavailable,
            pressed && styles.pressed,
          ]}
        >
          <View style={[styles.imageWrap, isSelected && styles.imageSelected]}>
            {option.image
              ? <Image source={option.image} style={styles.image} resizeMode="contain" />
              : <Ionicons name="add" size={28} color={colors.primaryDark} />}
            {isSelected ? <View style={styles.check}><Ionicons name="checkmark" size={13} color={colors.white} /></View> : null}
          </View>
          <Text numberOfLines={1} style={[styles.optionLabel, isSelected && styles.selectedLabel]}>{t(option.label)}</Text>
        </Pressable>;
      })}
    </ScrollView>

    {customBaits.length ? <View style={styles.customChips}>
      {customBaits.map((bait) => <View key={bait} style={styles.customChip}>
        <Text numberOfLines={1} style={styles.customChipText}>{bait}</Text>
        <Pressable
          accessibilityLabel={t('Remove %{name}', { name: bait })}
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => toggle(bait)}
        >
          <Ionicons color={colors.primaryDark} name="close-circle" size={18} />
        </Pressable>
      </View>)}
    </View> : null}

    {otherOpen ? <View style={styles.customRow}>
      <TextInput
        accessibilityLabel={t('Other bait')}
        autoCorrect={false}
        editable={!full}
        onChangeText={setCustomDraft}
        onSubmitEditing={addCustom}
        placeholder={full
          ? t('You can list %{max} baits', { max: MAX_BAITS })
          : t('Type a bait and add it')}
        placeholderTextColor={colors.faint}
        returnKeyType="done"
        style={styles.customInput}
        value={customDraft}
      />
      <Pressable
        accessibilityLabel={t('Add this bait')}
        accessibilityRole="button"
        disabled={!customDraft.trim() || full}
        onPress={addCustom}
        style={({ pressed }) => [
          styles.addButton,
          (!customDraft.trim() || full) && styles.addButtonDisabled,
          pressed && styles.pressed,
        ]}
      >
        <Ionicons color={colors.white} name="add" size={20} />
      </Pressable>
    </View> : null}
  </View>;
}

const styles = StyleSheet.create({
  wrap: { marginBottom: spacing.md, gap: spacing.sm },
  labelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  label: { ...type.callout, fontWeight: '700', color: colors.inkSoft },
  hint: { ...type.caption, color: colors.faint },
  options: { gap: spacing.sm, paddingRight: spacing.xl },
  option: { width: 86, gap: 6, alignItems: 'center', padding: spacing.xs, borderRadius: radii.md },
  selected: { backgroundColor: colors.primaryFaint },
  unavailable: { opacity: 0.4 },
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
  customChips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  customChip: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.xs, maxWidth: '100%',
    paddingHorizontal: spacing.md, paddingVertical: 6,
    borderRadius: radii.pill, backgroundColor: colors.primaryFaint,
  },
  customChipText: { flexShrink: 1, ...type.caption, fontWeight: '700', color: colors.primaryDark },
  customRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  customInput: {
    flex: 1, minHeight: 50, borderRadius: radii.md, borderWidth: 1.5, borderColor: colors.border,
    backgroundColor: colors.surface, paddingHorizontal: spacing.md, color: colors.ink,
    ...type.body, fontSize: 16,
  },
  addButton: {
    width: 50, height: 50, borderRadius: radii.md, backgroundColor: colors.primary,
    alignItems: 'center', justifyContent: 'center',
  },
  addButtonDisabled: { backgroundColor: colors.borderStrong },
});
