import * as Crypto from "expo-crypto";
import { router } from "expo-router";
import { useRef, useState } from "react";
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { ChatMemberPicker } from "@/components/chat-member-picker";
import { Button, Field, SegmentedControl } from "@/components/ui";
import { colors, layout, spacing, type } from "@/constants/theme";
import {
  useCreateDirectChatMutation,
  useCreateGroupChatMutation,
} from "@/hooks/use-chats";
import { useTranslation } from "@/i18n/use-translation";
import {
  CHAT_GROUP_MAX_SELECTED_MEMBERS,
  CHAT_GROUP_MIN_SELECTED_MEMBERS,
  CHAT_TITLE_MAX_LENGTH,
} from "@/services/chat-contract";
import { useAuthStore } from "@/stores/auth-store";
import type { Author } from "@/types/models";

type NewChatKind = "direct" | "group";

export default function NewChatScreen() {
  const { t } = useTranslation();
  const user = useAuthStore((state) => state.user);
  const direct = useCreateDirectChatMutation();
  const group = useCreateGroupChatMutation();
  const groupId = useRef(Crypto.randomUUID());
  const [kind, setKind] = useState<NewChatKind>("direct");
  const [title, setTitle] = useState("");
  const [members, setMembers] = useState<Author[]>([]);
  const busy = direct.isPending || group.isPending;
  const trimmedTitle = title.trim();
  const valid =
    kind === "direct"
      ? members.length === 1
      : trimmedTitle.length > 0 &&
        members.length >= CHAT_GROUP_MIN_SELECTED_MEMBERS;

  if (!user) return null;

  const chooseKind = (next: NewChatKind) => {
    setKind(next);
    if (next === "direct" && members.length > 1)
      setMembers(members.slice(0, 1));
  };

  const create = async () => {
    if (!valid) return;
    try {
      const chat =
        kind === "direct"
          ? await direct.mutateAsync(members[0]!.id)
          : await group.mutateAsync({
              id: groupId.current,
              title: trimmedTitle,
              memberIds: members.map((member) => member.id),
            });
      router.replace({ pathname: "/chat/[id]", params: { id: chat.id } });
    } catch (error) {
      Alert.alert(
        t("Could not create chat"),
        error instanceof Error ? error.message : t("Please try again."),
      );
    }
  };

  return (
    <SafeAreaView edges={["bottom"]} style={styles.safe}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : undefined}
        style={styles.flex}
      >
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.intro}>
            <Text style={styles.title}>{t("Start a conversation")}</Text>
            <Text style={styles.body}>
              {t(
                "Message one member privately or bring several people into a group.",
              )}
            </Text>
          </View>
          <SegmentedControl
            onChange={chooseKind}
            options={[
              { value: "direct", label: t("Direct"), icon: "person-outline" },
              { value: "group", label: t("Group"), icon: "people-outline" },
            ]}
            value={kind}
          />
          {kind === "group" ? (
            <Field
              autoCapitalize="sentences"
              label={t("Group name")}
              maxLength={CHAT_TITLE_MAX_LENGTH}
              onChangeText={setTitle}
              placeholder={t("Weekend fishing crew")}
              showCount
              value={title}
            />
          ) : null}
          <ChatMemberPicker
            excludedIds={[user.id]}
            max={kind === "direct" ? 1 : CHAT_GROUP_MAX_SELECTED_MEMBERS}
            minimum={kind === "group" ? CHAT_GROUP_MIN_SELECTED_MEMBERS : 1}
            onChange={setMembers}
            selected={members}
          />
          <Button
            busy={busy}
            disabled={!valid}
            icon={kind === "direct" ? "chatbubble-outline" : "people-outline"}
            onPress={() => void create()}
            title={t(kind === "direct" ? "Open chat" : "Create group")}
          />
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  flex: { flex: 1 },
  content: {
    width: "100%",
    maxWidth: layout.maxWidth,
    alignSelf: "center",
    padding: spacing.lg,
    paddingBottom: spacing.huge,
    gap: spacing.lg,
  },
  intro: { gap: spacing.xs },
  title: { ...type.title, color: colors.ink },
  body: { ...type.body, color: colors.muted },
});
