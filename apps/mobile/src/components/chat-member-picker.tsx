import Ionicons from "@expo/vector-icons/Ionicons";
import { useMemo, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import { AuthorAvatar } from "@/components/authenticated-avatar";
import { colors, radii, spacing, type } from "@/constants/theme";
import { useMemberSearchQuery } from "@/hooks/use-members";
import { useTranslation } from "@/i18n/use-translation";
import type { Author } from "@/types/models";

export function ChatMemberPicker({
  selected,
  onChange,
  excludedIds,
  max,
  minimum = 0,
}: {
  selected: Author[];
  onChange: (members: Author[]) => void;
  excludedIds: readonly string[];
  max: number;
  minimum?: number;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const search = useMemberSearchQuery(query, true);
  const selectedIds = useMemo(
    () => new Set(selected.map((member) => member.id)),
    [selected],
  );
  const excluded = useMemo(() => new Set(excludedIds), [excludedIds]);
  const matches = (search.data ?? []).filter(
    (member) => !selectedIds.has(member.id) && !excluded.has(member.id),
  );

  return (
    <View style={styles.wrap}>
      <View style={styles.labelRow}>
        <Text style={styles.label}>{t("Members")}</Text>
        <Text style={styles.count}>
          {selected.length}/{max}
        </Text>
      </View>
      {selected.length ? (
        <View style={styles.chips}>
          {selected.map((member) => (
            <View key={member.id} style={styles.chip}>
              <AuthorAvatar author={member} size={24} />
              <Text numberOfLines={1} style={styles.chipText}>
                {member.name}
              </Text>
              <Pressable
                accessibilityLabel={t("Remove %{name}", { name: member.name })}
                accessibilityRole="button"
                hitSlop={8}
                onPress={() =>
                  onChange(selected.filter((item) => item.id !== member.id))
                }
              >
                <Ionicons
                  color={colors.primaryDark}
                  name="close-circle"
                  size={18}
                />
              </Pressable>
            </View>
          ))}
        </View>
      ) : null}
      <View style={styles.searchShell}>
        <Ionicons color={colors.faint} name="search" size={19} />
        <TextInput
          accessibilityLabel={t("Search members")}
          autoCorrect={false}
          onChangeText={setQuery}
          placeholder={t("Search members")}
          placeholderTextColor={colors.faint}
          style={styles.input}
          value={query}
        />
        {search.isFetching ? (
          <ActivityIndicator color={colors.primary} size="small" />
        ) : null}
      </View>
      {search.isError ? (
        <Text accessibilityLiveRegion="polite" style={styles.error}>
          {search.error.message}
        </Text>
      ) : null}
      <View style={styles.results}>
        {matches.map((member, index) => (
          <Pressable
            accessibilityLabel={t("Add %{name}", { name: member.name })}
            accessibilityRole="button"
            disabled={selected.length >= max}
            key={member.id}
            onPress={() => {
              if (selected.length < max) onChange([...selected, member]);
            }}
            style={({ pressed }) => [
              styles.result,
              index > 0 && styles.divider,
              pressed && styles.resultPressed,
            ]}
          >
            <AuthorAvatar author={member} size={36} />
            <Text numberOfLines={1} style={styles.resultName}>
              {member.name}
            </Text>
            <Ionicons
              color={colors.primary}
              name="add-circle-outline"
              size={21}
            />
          </Pressable>
        ))}
        {search.isSuccess && search.settled && !matches.length ? (
          <Text style={styles.empty}>
            {t(query.trim() ? "No members found" : "No other members yet.")}
          </Text>
        ) : null}
      </View>
      {minimum > 0 && selected.length < minimum ? (
        <Text style={styles.hint}>
          {t("Choose at least %{count} people", { count: minimum })}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm },
  labelRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  label: { ...type.callout, color: colors.inkSoft, fontWeight: "700" },
  count: { ...type.caption, color: colors.faint },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  chip: {
    maxWidth: "100%",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingLeft: 3,
    paddingRight: spacing.sm,
    paddingVertical: 3,
    borderRadius: radii.pill,
    backgroundColor: colors.primaryFaint,
  },
  chipText: {
    flexShrink: 1,
    ...type.caption,
    color: colors.primaryDark,
    fontWeight: "700",
  },
  searchShell: {
    minHeight: 50,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    borderRadius: radii.md,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.md,
  },
  input: {
    flex: 1,
    minHeight: 46,
    ...type.body,
    fontSize: 16,
    color: colors.ink,
  },
  results: {
    overflow: "hidden",
    borderRadius: radii.md,
    backgroundColor: colors.surface,
  },
  result: {
    minHeight: 54,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingHorizontal: spacing.md,
  },
  divider: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderSoft,
  },
  resultPressed: { backgroundColor: colors.primaryFaint },
  resultName: { flex: 1, ...type.bodyStrong, color: colors.ink },
  empty: {
    ...type.callout,
    color: colors.muted,
    textAlign: "center",
    padding: spacing.lg,
  },
  error: { ...type.caption, color: colors.danger },
  hint: { ...type.caption, color: colors.muted },
});
