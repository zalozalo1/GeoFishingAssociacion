import Ionicons from "@expo/vector-icons/Ionicons";
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
} from "expo-audio";
import { Image } from "expo-image";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { colors, layout, radii, spacing, type } from "@/constants/theme";
import { useTranslation } from "@/i18n/use-translation";
import {
  CHAT_MESSAGE_MAX_LENGTH,
  type ChatMessage,
  type ChatMessagePreview,
} from "@/services/chat-contract";
import {
  cleanupChatOwnedUri,
  type ChatAttachmentDraft,
} from "@/services/chat-media";
import {
  CHAT_MAX_ATTACHMENTS,
  CHAT_MAX_VOICE_MS,
  clockDuration,
  humanFileSize,
} from "@/services/chat-media-policy";

type AsyncAction = () => Promise<void>;
type Translate = ReturnType<typeof useTranslation>["t"];

export const CHAT_COMPOSER_INPUT_ID = "chat-composer-input";

function attachmentLabel(
  attachment: { kind: ChatAttachmentDraft["kind"]; fileName: string },
  t: Translate,
): string {
  if (attachment.kind === "image") return t("Photo");
  if (attachment.kind === "video") return t("Video");
  if (attachment.kind === "voice") return t("Voice message");
  return attachment.fileName;
}

function DraftAttachment({
  attachment,
  disabled,
  onRemove,
}: {
  attachment: ChatAttachmentDraft;
  disabled: boolean;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const label = attachmentLabel(attachment, t);
  return (
    <View style={styles.draftCard}>
      {attachment.kind === "image" ? (
        <Image contentFit="cover" source={attachment.uri} style={styles.draftImage} />
      ) : (
        <View style={styles.draftIcon}>
          <Ionicons
            color={colors.primary}
            name={
              attachment.kind === "video"
                ? "videocam"
                : attachment.kind === "voice"
                  ? "mic"
                  : "document-text"
            }
            size={22}
          />
        </View>
      )}
      <View style={styles.draftCopy}>
        <Text numberOfLines={1} style={styles.draftName}>
          {label}
        </Text>
        <Text style={styles.draftMeta}>
          {attachment.kind === "voice"
            ? clockDuration(attachment.durationMs)
            : humanFileSize(attachment.byteSize)}
        </Text>
      </View>
      <Pressable
        accessibilityLabel={`${t("Remove")} ${label}`}
        accessibilityRole="button"
        disabled={disabled}
        hitSlop={6}
        onPress={onRemove}
        style={({ pressed }) => [
          styles.removeDraft,
          pressed && styles.pressed,
        ]}
      >
        <Ionicons color={colors.danger} name="close-circle" size={22} />
      </Pressable>
    </View>
  );
}

function AttachmentAction({
  icon,
  label,
  disabled,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.attachmentAction,
        disabled && styles.disabled,
        pressed && styles.pressed,
      ]}
    >
      <View style={styles.attachmentActionIcon}>
        <Ionicons color={colors.primary} name={icon} size={21} />
      </View>
      <Text numberOfLines={1} style={styles.attachmentActionLabel}>
        {label}
      </Text>
    </Pressable>
  );
}

export function ChatComposer({
  value,
  onChange,
  onSend,
  replyTo,
  editing,
  attachments,
  onCancelContext,
  onRemoveAttachment,
  onPickLibrary,
  onTakePhoto,
  onRecordVideo,
  onPickFile,
  onVoiceRecorded,
  disabled = false,
}: {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  replyTo: ChatMessagePreview | null;
  editing: ChatMessage | null;
  attachments: ChatAttachmentDraft[];
  onCancelContext: () => void;
  onRemoveAttachment: (attachmentId: string) => void;
  onPickLibrary: AsyncAction;
  onTakePhoto: AsyncAction;
  onRecordVideo: AsyncAction;
  onPickFile: AsyncAction;
  onVoiceRecorded: (uri: string, durationMs: number) => Promise<void>;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const [actionsVisible, setActionsVisible] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordingDurationMs, setRecordingDurationMs] = useState(0);
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const durationRef = useRef(0);
  const recordingStartedAt = useRef<number | null>(null);
  const finishingRecording = useRef(false);
  const ownedRecordingUri = useRef<string | null>(null);

  const finishRecording = useCallback(async () => {
    if (finishingRecording.current) return;
    finishingRecording.current = true;
    let recordingUri: string | null = null;
    const durationMs = Math.min(
      CHAT_MAX_VOICE_MS,
      Math.max(1, durationRef.current),
    );
    try {
      await recorder.stop();
      recordingUri = recorder.uri;
      ownedRecordingUri.current = recordingUri;
      setRecording(false);
      recordingStartedAt.current = null;
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
      if (!recordingUri) throw new Error(t("The recording could not be read."));
      await onVoiceRecorded(recordingUri, durationMs);
      ownedRecordingUri.current = null;
      recordingUri = null;
    } catch (error) {
      if (recordingUri) cleanupChatOwnedUri(recordingUri);
      ownedRecordingUri.current = null;
      setRecording(false);
      recordingStartedAt.current = null;
      Alert.alert(
        t("Could not record voice message"),
        error instanceof Error ? error.message : t("Please try again."),
      );
    } finally {
      finishingRecording.current = false;
    }
  }, [onVoiceRecorded, recorder, t]);

  useEffect(() => {
    if (!recording) return;

    const startedAt = recordingStartedAt.current ?? Date.now();
    const updateDuration = () => {
      const duration = Math.min(CHAT_MAX_VOICE_MS, Date.now() - startedAt);
      durationRef.current = duration;
      setRecordingDurationMs(duration);
    };
    const durationInterval = setInterval(updateDuration, 150);
    const stopTimeout = setTimeout(
      () => void finishRecording(),
      Math.max(0, CHAT_MAX_VOICE_MS - (Date.now() - startedAt)),
    );

    updateDuration();
    return () => {
      clearInterval(durationInterval);
      clearTimeout(stopTimeout);
    };
  }, [finishRecording, recording]);

  useEffect(
    () => () => {
      // `useAudioRecorder` owns this shared native object and releases it during
      // unmount. Accessing the recorder here can race that release on Android,
      // causing "Cannot use shared object that was already released".
      // Releasing the recorder stops an active native recording, so only clean up
      // a URI that this component has already taken ownership of.
      if (ownedRecordingUri.current) {
        cleanupChatOwnedUri(ownedRecordingUri.current);
      }
      ownedRecordingUri.current = null;
      void setAudioModeAsync({ allowsRecording: false }).catch(() => undefined);
    },
    [],
  );

  const startRecording = async () => {
    try {
      const permission = await requestRecordingPermissionsAsync();
      if (!permission.granted)
        throw new Error(t("Microphone permission was not granted."));
      setActionsVisible(false);
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      ownedRecordingUri.current = null;
      recordingStartedAt.current = Date.now();
      durationRef.current = 0;
      setRecordingDurationMs(0);
      recorder.record({ forDuration: CHAT_MAX_VOICE_MS / 1_000 });
      setRecording(true);
    } catch (error) {
      try {
        await recorder.stop();
        const recordingUri = recorder.uri;
        if (recordingUri) cleanupChatOwnedUri(recordingUri);
      } catch {
        // The recorder may not have been prepared, or Expo may already have
        // released it while navigating away.
      }
      recordingStartedAt.current = null;
      await setAudioModeAsync({ allowsRecording: false }).catch(() => undefined);
      Alert.alert(
        t("Could not record voice message"),
        error instanceof Error ? error.message : t("Please try again."),
      );
    }
  };

  const runAction = async (action: AsyncAction) => {
    if (actionBusy) return;
    setActionBusy(true);
    try {
      await action();
      setActionsVisible(false);
    } catch (error) {
      Alert.alert(
        t("Could not add attachment"),
        error instanceof Error ? error.message : t("Please try again."),
      );
    } finally {
      setActionBusy(false);
    }
  };

  const contextName = editing
    ? t("Editing message")
    : replyTo
      ? t("Replying to %{name}", { name: replyTo.sender.name })
      : null;
  const contextBody = editing
    ? editing.body
    : replyTo?.body ??
      (replyTo?.attachments[0]
        ? attachmentLabel(replyTo.attachments[0], t)
        : null);
  const sendDisabled =
    disabled ||
    actionBusy ||
    recording ||
    (editing ? !value.trim() : !value.trim() && attachments.length === 0);
  const attachmentLimitReached = attachments.length >= CHAT_MAX_ATTACHMENTS;
  const canAddHeavyAttachment = attachments.length === 0;

  return (
    <View
      style={[
        styles.root,
        { paddingBottom: Math.max(insets.bottom, spacing.sm) },
      ]}
    >
      <View style={styles.inner}>
        {contextName ? (
          <View style={styles.context}>
            <View style={styles.contextCopy}>
              <Text style={styles.contextTitle}>{contextName}</Text>
              <Text numberOfLines={1} style={styles.contextBody}>
                {contextBody ?? t("Message unsent")}
              </Text>
            </View>
            <Pressable
              accessibilityLabel={t("Cancel")}
              accessibilityRole="button"
              hitSlop={8}
              onPress={onCancelContext}
            >
              <Ionicons color={colors.muted} name="close-circle" size={22} />
            </Pressable>
          </View>
        ) : null}

        {attachments.length ? (
          <ScrollView
            contentContainerStyle={styles.drafts}
            horizontal
            keyboardShouldPersistTaps="handled"
            showsHorizontalScrollIndicator={false}
          >
            {attachments.map((attachment) => (
              <DraftAttachment
                attachment={attachment}
                disabled={disabled || actionBusy}
                key={attachment.id}
                onRemove={() => onRemoveAttachment(attachment.id)}
              />
            ))}
          </ScrollView>
        ) : null}

        {actionsVisible && !editing ? (
          <ScrollView
            contentContainerStyle={styles.attachmentActions}
            horizontal
            keyboardShouldPersistTaps="handled"
            showsHorizontalScrollIndicator={false}
          >
            <AttachmentAction
              disabled={disabled || actionBusy || attachmentLimitReached}
              icon="images-outline"
              label={t("Photos or video")}
              onPress={() => void runAction(onPickLibrary)}
            />
            <AttachmentAction
              disabled={disabled || actionBusy || attachmentLimitReached}
              icon="camera-outline"
              label={t("Take a photo")}
              onPress={() => void runAction(onTakePhoto)}
            />
            <AttachmentAction
              disabled={disabled || actionBusy || !canAddHeavyAttachment}
              icon="videocam-outline"
              label={t("Record a video")}
              onPress={() => void runAction(onRecordVideo)}
            />
            <AttachmentAction
              disabled={disabled || actionBusy || !canAddHeavyAttachment}
              icon="document-attach-outline"
              label={t("File")}
              onPress={() => void runAction(onPickFile)}
            />
          </ScrollView>
        ) : null}

        {recording ? (
          <View style={styles.recordingNotice}>
            <View style={styles.recordingDot} />
            <Text style={styles.recordingText}>
              {t("Recording %{duration}", {
                duration: clockDuration(recordingDurationMs),
              })}
            </Text>
            <Text style={styles.recordingLimit}>5:00</Text>
          </View>
        ) : null}

        <View style={styles.row}>
          {!editing ? (
            <Pressable
              accessibilityLabel={t("Add attachment")}
              accessibilityRole="button"
              disabled={disabled || recording}
              onPress={() => setActionsVisible((current) => !current)}
              style={({ pressed }) => [
                styles.utilityButton,
                actionsVisible && styles.utilityButtonActive,
                (disabled || recording) && styles.disabled,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons
                color={actionsVisible ? colors.white : colors.primary}
                name={actionsVisible ? "close" : "add"}
                size={25}
              />
            </Pressable>
          ) : null}
          <View style={styles.inputShell}>
            <TextInput
              accessibilityLabel={t("Message")}
              editable={!disabled && !recording}
              maxLength={CHAT_MESSAGE_MAX_LENGTH}
              nativeID={CHAT_COMPOSER_INPUT_ID}
              multiline
              onChangeText={onChange}
              placeholder={t("Write a message…")}
              placeholderTextColor={colors.faint}
              style={styles.input}
              value={value}
            />
          </View>
          {!editing && !value.trim() && attachments.length === 0 ? (
            <Pressable
              accessibilityLabel={
                recording ? t("Stop recording") : t("Record voice message")
              }
              accessibilityRole="button"
              disabled={disabled || actionBusy}
              onPress={() =>
                void (recording ? finishRecording() : startRecording())
              }
              style={({ pressed }) => [
                styles.utilityButton,
                recording && styles.recordingButton,
                (disabled || actionBusy) && styles.disabled,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons
                color={recording ? colors.white : colors.primary}
                name={recording ? "stop" : "mic"}
                size={21}
              />
            </Pressable>
          ) : (
            <Pressable
              accessibilityLabel={editing ? t("Save changes") : t("Send")}
              accessibilityRole="button"
              disabled={sendDisabled}
              onPress={onSend}
              style={({ pressed }) => [
                styles.send,
                sendDisabled && styles.disabled,
                pressed && styles.pressed,
              ]}
            >
              {actionBusy ? (
                <ActivityIndicator color={colors.white} size="small" />
              ) : (
                <Ionicons
                  color={colors.white}
                  name={editing ? "checkmark" : "send"}
                  size={20}
                />
              )}
            </Pressable>
          )}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    backgroundColor: colors.glass,
    paddingTop: spacing.sm,
    paddingHorizontal: spacing.sm,
  },
  inner: {
    width: "100%",
    maxWidth: layout.maxWidth,
    alignSelf: "center",
    gap: spacing.sm,
  },
  context: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    borderLeftWidth: 3,
    borderLeftColor: colors.primary,
    paddingLeft: spacing.sm,
    paddingRight: spacing.xs,
  },
  contextCopy: { flex: 1, minWidth: 0 },
  contextTitle: {
    ...type.caption,
    color: colors.primaryDark,
    fontWeight: "800",
  },
  contextBody: { ...type.caption, color: colors.muted },
  drafts: { gap: spacing.sm, paddingHorizontal: spacing.xs },
  draftCard: {
    width: 158,
    minHeight: 62,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    padding: 6,
    paddingRight: spacing.xl,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  draftImage: { width: 48, height: 48, borderRadius: radii.sm },
  draftIcon: {
    width: 48,
    height: 48,
    borderRadius: radii.sm,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.primaryFaint,
  },
  draftCopy: { flex: 1, minWidth: 0 },
  draftName: { ...type.caption, color: colors.ink, fontWeight: "700" },
  draftMeta: { ...type.caption, fontSize: 10, color: colors.faint },
  removeDraft: { position: "absolute", right: 3, top: 3 },
  attachmentActions: { gap: spacing.md, paddingHorizontal: spacing.xs },
  attachmentAction: { width: 74, alignItems: "center", gap: 4 },
  attachmentActionIcon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.primaryFaint,
  },
  attachmentActionLabel: {
    ...type.caption,
    fontSize: 10,
    color: colors.inkSoft,
    textAlign: "center",
  },
  recordingNotice: {
    minHeight: 30,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.sm,
  },
  recordingDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.danger,
  },
  recordingText: {
    flex: 1,
    ...type.caption,
    color: colors.danger,
    fontWeight: "700",
  },
  recordingLimit: { ...type.caption, color: colors.faint },
  row: { flexDirection: "row", alignItems: "flex-end", gap: spacing.sm },
  inputShell: {
    flex: 1,
    minHeight: layout.touch,
    maxHeight: 126,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: spacing.md,
    paddingVertical: 4,
    justifyContent: "center",
  },
  input: {
    maxHeight: 116,
    ...type.body,
    fontSize: 16,
    color: colors.ink,
    paddingVertical: 7,
  },
  utilityButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.primaryFaint,
  },
  utilityButtonActive: { backgroundColor: colors.primary },
  recordingButton: { backgroundColor: colors.danger },
  send: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.primary,
  },
  disabled: { opacity: 0.42 },
  pressed: { transform: [{ scale: 0.94 }] },
});
