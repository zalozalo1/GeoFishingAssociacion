import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { ActivityIndicator, Keyboard, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import { AuthorAvatar } from '@/components/authenticated-avatar';
import { colors, radii, shadow, spacing, type } from '@/constants/theme';
import { useMemberSearchQuery } from '@/hooks/use-members';
import { useTranslation } from '@/i18n/use-translation';
import { MAX_PARTICIPANT_MEMBERS } from '@/services/trip-contract';
import type { Author } from '@/types/models';

interface CompanionsPickerProps {
  /** Members tagged from the directory, each of whom keeps a link to their profile. */
  members: Author[];
  onChangeMembers: (members: Author[]) => void;
  /** Guests with no member account, kept as free text. */
  guests: string;
  onChangeGuests: (guests: string) => void;
  viewerId: string;
}

const guestList = (value: string): string[] => value.split(',').map((name) => name.trim()).filter(Boolean);

/**
 * Who the trip was fished with.
 *
 * Members are picked from the association's own directory rather than typed, so a
 * companion is a real profile the reader can recognise instead of a spelling. The same
 * field still takes free text, because plenty of trips are shared with someone who has no
 * account, and refusing to record them would make the field useless on exactly those days.
 */
export function CompanionsPicker({
  members, onChangeMembers, guests, onChangeGuests, viewerId,
}: CompanionsPickerProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const membersQuery = useMemberSearchQuery(query, searching);
  const taggedIds = new Set(members.map((member) => member.id));
  const full = members.length >= MAX_PARTICIPANT_MEMBERS;

  const matches = (membersQuery.data ?? []).filter(
    (member) => member.id !== viewerId && !taggedIds.has(member.id),
  );

  const add = (member: Author) => {
    if (full) return;
    onChangeMembers([...members, member]);
    setQuery('');
    setSearching(false);
    Keyboard.dismiss();
  };

  const remove = (memberId: string) => onChangeMembers(members.filter((member) => member.id !== memberId));

  const addGuest = () => {
    const name = query.trim();
    if (!name) return;
    const existing = guestList(guests);
    if (!existing.some((guest) => guest.toLocaleLowerCase() === name.toLocaleLowerCase())) {
      onChangeGuests([...existing, name].join(', '));
    }
    setQuery('');
    setSearching(false);
    Keyboard.dismiss();
  };

  const removeGuest = (name: string) => onChangeGuests(
    guestList(guests).filter((guest) => guest !== name).join(', '),
  );

  const noMatches = membersQuery.isSuccess && membersQuery.settled && !matches.length;

  return <View style={styles.wrap}>
    <View style={styles.labelRow}>
      <Text style={styles.label}>{t('Fishing with')}</Text>
      {members.length ? <Text style={styles.count}>{members.length}/{MAX_PARTICIPANT_MEMBERS}</Text> : null}
    </View>

    {members.length || guestList(guests).length ? <View style={styles.chips}>
      {members.map((member) => <View key={member.id} style={styles.memberChip}>
        <AuthorAvatar author={member} size={22} />
        <Text numberOfLines={1} style={styles.memberChipText}>{member.name}</Text>
        <Pressable
          accessibilityLabel={t('Remove %{name}', { name: member.name })}
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => remove(member.id)}
        >
          <Ionicons color={colors.primaryDark} name="close-circle" size={18} />
        </Pressable>
      </View>)}
      {guestList(guests).map((guest) => <View key={guest} style={styles.guestChip}>
        <Ionicons color={colors.muted} name="person-outline" size={14} />
        <Text numberOfLines={1} style={styles.guestChipText}>{guest}</Text>
        <Pressable
          accessibilityLabel={t('Remove %{name}', { name: guest })}
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => removeGuest(guest)}
        >
          <Ionicons color={colors.muted} name="close-circle" size={18} />
        </Pressable>
      </View>)}
    </View> : null}

    <View style={[styles.inputShell, searching && styles.inputShellFocused, full && styles.inputShellDisabled]}>
      <Ionicons color={searching ? colors.primary : colors.faint} name="people-outline" size={19} />
      <TextInput
        accessibilityHint={t("Search members by name, or type a guest's name and add them")}
        accessibilityLabel={t('Search members to tag')}
        autoCorrect={false}
        editable={!full}
        onChangeText={setQuery}
        onFocus={() => setSearching(true)}
        placeholder={full
          ? t('You can tag %{max} members', { max: MAX_PARTICIPANT_MEMBERS })
          : t('Search members, or type a guest name')}
        placeholderTextColor={colors.faint}
        returnKeyType="done"
        style={styles.input}
        value={query}
      />
      {membersQuery.isFetching ? <ActivityIndicator color={colors.primary} size="small" /> : null}
    </View>

    {searching && !full ? <View style={styles.results}>
      {membersQuery.isError ? <View style={styles.message}>
        <Ionicons color={colors.danger} name="alert-circle-outline" size={17} />
        <Text style={styles.messageText}>
          {membersQuery.error.message} {t('You can still add a guest by name.')}
        </Text>
      </View> : null}
      <ScrollView keyboardShouldPersistTaps="handled" nestedScrollEnabled style={styles.resultScroll}>
        {matches.map((member, index) => <Pressable
          accessibilityHint={t('Tags this member as a companion on the trip')}
          accessibilityLabel={member.name}
          accessibilityRole="button"
          key={member.id}
          onPress={() => add(member)}
          style={({ pressed }) => [styles.result, index > 0 && styles.dividedResult, pressed && styles.resultPressed]}
        >
          <AuthorAvatar author={member} size={32} />
          <Text numberOfLines={1} style={styles.resultName}>{member.name}</Text>
          <Ionicons color={colors.primary} name="add-circle-outline" size={20} />
        </Pressable>)}
        {noMatches && !query.trim() ? <View style={styles.message}>
          <Ionicons color={colors.muted} name="people-outline" size={17} />
          <Text style={styles.messageText}>{t('No other members yet.')}</Text>
        </View> : null}
      </ScrollView>
      {query.trim() ? <Pressable
        accessibilityHint={t('Records this name on the trip without linking it to a member profile')}
        accessibilityLabel={t('Add %{name} as a guest', { name: query.trim() })}
        accessibilityRole="button"
        onPress={addGuest}
        style={({ pressed }) => [styles.guestAction, pressed && styles.resultPressed]}
      >
        <Ionicons color={colors.primaryDark} name="person-add-outline" size={18} />
        <Text numberOfLines={1} style={styles.guestActionText}>
          {t('Add “%{name}” as a guest', { name: query.trim() })}
        </Text>
      </Pressable> : null}
    </View> : null}
  </View>;
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm, marginBottom: spacing.md },
  labelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  label: { ...type.callout, fontWeight: '700', color: colors.inkSoft },
  count: { ...type.caption, color: colors.faint },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  memberChip: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm, maxWidth: '100%',
    paddingLeft: 4, paddingRight: spacing.sm, paddingVertical: 4,
    borderRadius: radii.pill, backgroundColor: colors.primaryFaint,
  },
  memberChipText: { flexShrink: 1, ...type.caption, fontWeight: '700', color: colors.primaryDark },
  guestChip: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.xs, maxWidth: '100%',
    paddingHorizontal: spacing.sm, paddingVertical: 6,
    borderRadius: radii.pill, backgroundColor: colors.surfaceSunken,
  },
  guestChipText: { flexShrink: 1, ...type.caption, fontWeight: '600', color: colors.inkSoft },
  inputShell: {
    minHeight: 50, borderRadius: radii.md, borderWidth: 1.5, borderColor: colors.border,
    backgroundColor: colors.surface, paddingHorizontal: spacing.md,
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
  },
  inputShellFocused: { borderColor: colors.primary, backgroundColor: colors.white },
  inputShellDisabled: { backgroundColor: colors.surfaceSunken },
  input: { flex: 1, minHeight: 46, color: colors.ink, ...type.body, fontSize: 16 },
  results: {
    overflow: 'hidden', borderRadius: radii.md, backgroundColor: colors.surface,
    borderWidth: 1, borderColor: colors.borderSoft, ...shadow.md,
  },
  resultScroll: { maxHeight: 220 },
  message: {
    paddingHorizontal: spacing.md, paddingVertical: spacing.md,
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
  },
  messageText: { flex: 1, ...type.caption, fontWeight: '600', color: colors.inkSoft },
  result: {
    minHeight: 52, paddingHorizontal: spacing.md, paddingVertical: spacing.sm,
    flexDirection: 'row', alignItems: 'center', gap: spacing.md,
  },
  dividedResult: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.borderSoft },
  resultPressed: { backgroundColor: colors.primaryFaint },
  resultName: { flex: 1, ...type.bodyStrong, fontWeight: '700', color: colors.ink },
  guestAction: {
    minHeight: 48, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center',
    gap: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border,
    backgroundColor: colors.surfaceSunken,
  },
  guestActionText: { flex: 1, ...type.caption, fontWeight: '700', color: colors.primaryDark },
});
