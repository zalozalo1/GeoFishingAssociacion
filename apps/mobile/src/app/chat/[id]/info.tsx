import Ionicons from "@expo/vector-icons/Ionicons";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { AuthorAvatar } from "@/components/authenticated-avatar";
import { ChatMemberPicker } from "@/components/chat-member-picker";
import {
  BottomSheet,
  Button,
  ErrorState,
  Field,
  SettingsGroup,
  SettingsRow,
  SheetAction,
} from "@/components/ui";
import { colors, layout, radii, spacing, type } from "@/constants/theme";
import {
  useChatMembershipMutation,
  useChatQuery,
  useSetChatBlockMutation,
  useSetChatMutedMutation,
  useUpdateChatMutation,
} from "@/hooks/use-chats";
import { useTranslation } from "@/i18n/use-translation";
import {
  CHAT_TITLE_MAX_LENGTH,
  type ChatMember,
} from "@/services/chat-contract";
import { useAuthStore } from "@/stores/auth-store";
import type { Author } from "@/types/models";

const MAX_GROUP_MEMBERS = 50;

export default function ChatInfoScreen() {
  const params = useLocalSearchParams<{ id: string }>();
  const chatId = Array.isArray(params.id) ? params.id[0] : params.id;
  const { t } = useTranslation();
  const user = useAuthStore((state) => state.user);
  const query = useChatQuery(chatId);
  const mutedMutation = useSetChatMutedMutation(chatId ?? "");
  const titleMutation = useUpdateChatMutation(chatId ?? "");
  const membership = useChatMembershipMutation(chatId ?? "");
  const blockMutation = useSetChatBlockMutation();
  const [renaming, setRenaming] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const [adding, setAdding] = useState(false);
  const [newMembers, setNewMembers] = useState<Author[]>([]);
  const [memberAction, setMemberAction] = useState<ChatMember | null>(null);

  const chat = query.data;
  const peer =
    chat?.kind === "direct"
      ? (chat.members.find((member) => member.id !== user?.id) ?? null)
      : null;
  const memberIds = useMemo(
    () => chat?.members.map((member) => member.id) ?? [],
    [chat?.members],
  );
  const roomTitle =
    chat?.kind === "community"
      ? t("Community chat")
      : (chat?.title ?? t("Chat info"));
  const canManageGroup =
    chat?.kind === "group" &&
    (chat.viewerRole === "owner" || chat.viewerRole === "admin");
  const remainingGroupPlaces = Math.max(
    0,
    MAX_GROUP_MEMBERS - (chat?.members.length ?? 0),
  );
  const canManageSelected = Boolean(
    chat?.kind === "group" &&
    memberAction &&
    memberAction.id !== user?.id &&
    memberAction.role !== "owner" &&
    (chat.viewerRole === "owner" ||
      (chat.viewerRole === "admin" && memberAction.role === "member")),
  );

  if (!chatId || !user) return null;
  if (query.isError && !chat) {
    return (
      <ErrorState
        body={query.error.message}
        onRetry={() => void query.refetch()}
      />
    );
  }
  if (!chat)
    return (
      <View style={styles.loading}>
        <ActivityIndicator color={colors.primary} size="large" />
        <Text style={styles.loadingText}>{t("Loading chat info")}</Text>
      </View>
    );

  const saveTitle = async () => {
    const next = titleDraft.trim();
    if (!next || next === chat.title) {
      setRenaming(false);
      return;
    }
    try {
      await titleMutation.mutateAsync(next);
      setRenaming(false);
    } catch (error) {
      Alert.alert(
        t("Could not rename group"),
        error instanceof Error ? error.message : t("Please try again."),
      );
    }
  };

  const addMembers = async () => {
    if (!newMembers.length) return;
    try {
      await membership.add.mutateAsync(newMembers.map((member) => member.id));
      setNewMembers([]);
      setAdding(false);
    } catch (error) {
      Alert.alert(
        t("Could not add members"),
        error instanceof Error ? error.message : t("Please try again."),
      );
    }
  };

  const changeRole = async (member: ChatMember) => {
    try {
      await membership.role.mutateAsync({
        memberId: member.id,
        role: member.role === "admin" ? "member" : "admin",
      });
      setMemberAction(null);
    } catch (error) {
      Alert.alert(
        t("Could not change member role"),
        error instanceof Error ? error.message : t("Please try again."),
      );
    }
  };

  const confirmRemove = (member: ChatMember) => {
    setMemberAction(null);
    Alert.alert(
      t("Remove %{name} from the group?", { name: member.name }),
      t("They can be added again later."),
      [
        { text: t("Cancel"), style: "cancel" },
        {
          text: t("Remove"),
          style: "destructive",
          onPress: () => {
            void membership.remove.mutateAsync(member.id).catch((error) => {
              Alert.alert(
                t("Could not remove member"),
                error instanceof Error ? error.message : t("Please try again."),
              );
            });
          },
        },
      ],
    );
  };

  const confirmLeave = () => {
    Alert.alert(
      t("Leave this group?"),
      t("You will need an administrator to add you again."),
      [
        { text: t("Cancel"), style: "cancel" },
        {
          text: t("Leave group"),
          style: "destructive",
          onPress: () => {
            void membership.leave
              .mutateAsync()
              .then(() => router.replace("/(tabs)/chats"))
              .catch((error) => {
                Alert.alert(
                  t("Could not leave group"),
                  error instanceof Error
                    ? error.message
                    : t("Please try again."),
                );
              });
          },
        },
      ],
    );
  };

  const toggleBlock = async () => {
    if (!peer) return;
    const blocked = !chat.viewerHasBlockedPeer;
    try {
      await blockMutation.mutateAsync({ userId: peer.id, blocked });
    } catch (error) {
      Alert.alert(
        t(blocked ? "Could not block member" : "Could not unblock member"),
        error instanceof Error ? error.message : t("Please try again."),
      );
    }
  };

  return (
    <SafeAreaView edges={["bottom"]} style={styles.safe}>
      <Stack.Screen options={{ title: roomTitle }} />
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.hero}>
          {peer ? (
            <AuthorAvatar author={peer} size={72} />
          ) : (
            <View
              style={[
                styles.roomIcon,
                chat.kind === "community"
                  ? styles.communityIcon
                  : styles.groupIcon,
              ]}
            >
              <Ionicons
                color={
                  chat.kind === "community" ? colors.white : colors.primaryDark
                }
                name={chat.kind === "community" ? "earth" : "people"}
                size={34}
              />
            </View>
          )}
          <Text style={styles.heroTitle}>{roomTitle}</Text>
          <Text style={styles.heroMeta}>
            {chat.kind === "direct"
              ? t("Private conversation")
              : chat.kind === "community"
                ? t("Every active member can access this conversation.")
                : t("%{count} members", { count: chat.members.length })}
          </Text>
        </View>

        <SettingsGroup title={t("Conversation settings")}>
          <SettingsRow
            accessory={
              <Switch
                accessibilityLabel={t("Mute notifications")}
                accessibilityState={{ disabled: mutedMutation.isPending }}
                disabled={mutedMutation.isPending}
                onValueChange={(value) => {
                  void mutedMutation.mutateAsync(value).catch((error) => {
                    Alert.alert(
                      t("Could not update notifications"),
                      error instanceof Error
                        ? error.message
                        : t("Please try again."),
                    );
                  });
                }}
                thumbColor={colors.white}
                trackColor={{ false: colors.border, true: colors.primary }}
                value={chat.muted}
              />
            }
            description={t("Stop push alerts from this conversation.")}
            icon="notifications-off-outline"
            label={t("Mute notifications")}
            last={chat.kind !== "group" || !canManageGroup}
          />
          {chat.kind === "group" && canManageGroup ? (
            <>
              <SettingsRow
                icon="create-outline"
                label={t("Rename group")}
                onPress={() => {
                  setTitleDraft(chat.title);
                  setRenaming(true);
                }}
              />
              <SettingsRow
                busy={remainingGroupPlaces === 0}
                description={
                  remainingGroupPlaces === 0
                    ? t("This group already has 50 members.")
                    : undefined
                }
                icon="person-add-outline"
                label={t("Add members")}
                last
                onPress={
                  remainingGroupPlaces > 0 ? () => setAdding(true) : undefined
                }
              />
            </>
          ) : null}
        </SettingsGroup>

        {chat.kind === "direct" && peer ? (
          <SettingsGroup title={t("Privacy and safety")}>
            <SettingsRow
              description={
                chat.viewerHasBlockedPeer
                  ? t("Unblock to send messages in this private chat again.")
                  : t(
                      "Blocking stops private chat interactions. Shared group messages stay visible.",
                    )
              }
              icon={
                chat.viewerHasBlockedPeer ? "person-add-outline" : "ban-outline"
              }
              label={t(
                chat.viewerHasBlockedPeer ? "Unblock %{name}" : "Block %{name}",
                { name: peer.name },
              )}
              last
              onPress={() => void toggleBlock()}
              tone={chat.viewerHasBlockedPeer ? "default" : "danger"}
            />
          </SettingsGroup>
        ) : null}

        {chat.kind === "group" ? (
          <SettingsGroup
            hint={
              canManageGroup
                ? t("Tap a member to manage their role or membership.")
                : undefined
            }
            title={t("Members")}
          >
            {chat.members.map((member, index) => {
              const manageable =
                member.id !== user.id &&
                member.role !== "owner" &&
                (chat.viewerRole === "owner" ||
                  (chat.viewerRole === "admin" && member.role === "member"));
              return (
                <Pressable
                  accessibilityLabel={`${member.name}, ${t(member.role === "owner" ? "Owner" : member.role === "admin" ? "Administrator" : "Member")}`}
                  accessibilityRole={manageable ? "button" : undefined}
                  disabled={!manageable}
                  key={member.id}
                  onPress={() => setMemberAction(member)}
                  style={({ pressed }) => [
                    styles.member,
                    index < chat.members.length - 1 && styles.memberDivider,
                    pressed && styles.memberPressed,
                  ]}
                >
                  <AuthorAvatar author={member} size={42} />
                  <View style={styles.memberCopy}>
                    <Text numberOfLines={1} style={styles.memberName}>
                      {member.id === user.id
                        ? t("%{name} (you)", { name: member.name })
                        : member.name}
                    </Text>
                    <Text style={styles.memberRole}>
                      {t(
                        member.role === "owner"
                          ? "Owner"
                          : member.role === "admin"
                            ? "Administrator"
                            : "Member",
                      )}
                    </Text>
                  </View>
                  {manageable ? (
                    <Ionicons
                      color={colors.faint}
                      name="ellipsis-horizontal"
                      size={19}
                    />
                  ) : null}
                </Pressable>
              );
            })}
          </SettingsGroup>
        ) : null}

        {chat.kind === "community" ? (
          <View style={styles.communityNote}>
            <Ionicons color={colors.primary} name="earth-outline" size={22} />
            <Text style={styles.communityNoteText}>
              {t(
                "The community chat is available automatically to every active member and cannot be left.",
              )}
            </Text>
          </View>
        ) : null}

        {chat.kind === "group" ? (
          <View style={styles.leaveWrap}>
            {chat.viewerRole === "owner" ? (
              <Text style={styles.ownerHint}>
                {t("The group owner cannot leave the group.")}
              </Text>
            ) : (
              <Button
                busy={membership.leave.isPending}
                icon="exit-outline"
                onPress={confirmLeave}
                title={t("Leave group")}
                variant="danger"
              />
            )}
          </View>
        ) : null}
      </ScrollView>

      <BottomSheet
        onClose={() => setRenaming(false)}
        title={t("Rename group")}
        visible={renaming}
      >
        <Field
          autoCapitalize="sentences"
          label={t("Group name")}
          maxLength={CHAT_TITLE_MAX_LENGTH}
          onChangeText={setTitleDraft}
          showCount
          value={titleDraft}
        />
        <Button
          busy={titleMutation.isPending}
          disabled={!titleDraft.trim()}
          icon="checkmark"
          onPress={() => void saveTitle()}
          title={t("Save changes")}
        />
      </BottomSheet>

      <BottomSheet
        onClose={() => {
          setAdding(false);
          setNewMembers([]);
        }}
        title={t("Add members")}
        visible={adding}
      >
        <ChatMemberPicker
          excludedIds={memberIds}
          max={remainingGroupPlaces}
          onChange={setNewMembers}
          selected={newMembers}
        />
        <Button
          busy={membership.add.isPending}
          disabled={!newMembers.length}
          icon="person-add-outline"
          onPress={() => void addMembers()}
          title={t("Add selected members")}
        />
      </BottomSheet>

      <BottomSheet
        onClose={() => setMemberAction(null)}
        subtitle={memberAction?.name}
        title={t("Member actions")}
        visible={memberAction !== null}
      >
        {memberAction &&
        chat.viewerRole === "owner" &&
        memberAction.role !== "owner" ? (
          <SheetAction
            icon={
              memberAction.role === "admin"
                ? "shield-outline"
                : "shield-checkmark-outline"
            }
            label={t(
              memberAction.role === "admin"
                ? "Remove administrator role"
                : "Make administrator",
            )}
            onPress={() => void changeRole(memberAction)}
          />
        ) : null}
        {memberAction && canManageSelected ? (
          <SheetAction
            icon="person-remove-outline"
            label={t("Remove from group")}
            onPress={() => confirmRemove(memberAction)}
            tone="danger"
          />
        ) : null}
      </BottomSheet>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  loading: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.md,
  },
  loadingText: { ...type.body, color: colors.muted },
  content: {
    width: "100%",
    maxWidth: layout.maxWidth,
    alignSelf: "center",
    padding: spacing.lg,
    paddingBottom: spacing.huge,
    gap: spacing.xl,
  },
  hero: { alignItems: "center", gap: spacing.sm, paddingVertical: spacing.md },
  roomIcon: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: "center",
    justifyContent: "center",
  },
  groupIcon: { backgroundColor: colors.primarySoft },
  communityIcon: { backgroundColor: colors.primary },
  heroTitle: { ...type.title, color: colors.ink, textAlign: "center" },
  heroMeta: { ...type.callout, color: colors.muted, textAlign: "center" },
  member: {
    minHeight: 66,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  memberDivider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  memberPressed: { backgroundColor: colors.surfaceSunken },
  memberCopy: { flex: 1, minWidth: 0 },
  memberName: { ...type.bodyStrong, color: colors.ink },
  memberRole: { ...type.caption, color: colors.muted },
  communityNote: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: spacing.md,
    borderRadius: radii.lg,
    backgroundColor: colors.primaryFaint,
    padding: spacing.lg,
  },
  communityNoteText: { flex: 1, ...type.callout, color: colors.primaryDark },
  leaveWrap: { gap: spacing.sm },
  ownerHint: { ...type.caption, color: colors.muted, textAlign: "center" },
});
