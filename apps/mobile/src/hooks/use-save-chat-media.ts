import { useCallback, useRef, useState } from "react";
import { Alert } from "react-native";

import { useTranslation } from "@/i18n/use-translation";
import {
  ChatMediaLibraryPermissionError,
  ChatMediaLibraryUnavailableError,
  saveChatMediaToLibrary,
  type SavableChatMedia,
} from "@/services/chat-media-save";

export function useSaveChatMedia() {
  const { t } = useTranslation();
  const [saving, setSaving] = useState(false);
  const active = useRef(false);

  const saveMedia = useCallback(
    async (chatId: string, attachments: readonly SavableChatMedia[]) => {
      if (active.current || !attachments.length) return;
      active.current = true;
      setSaving(true);
      try {
        const result = await saveChatMediaToLibrary(chatId, attachments);
        if (result.failed) {
          Alert.alert(
            t("Could not save all media"),
            t("%{saved} of %{total} saved to your device.", {
              saved: result.saved,
              total: result.saved + result.failed,
            }),
          );
        } else {
          Alert.alert(
            t("Saved to Photos"),
            t("%{count} media saved to your device.", {
              count: result.saved,
            }),
          );
        }
      } catch (error) {
        Alert.alert(
          t("Could not save media"),
          error instanceof ChatMediaLibraryPermissionError
            ? t("Allow photo and video saving in device settings.")
            : error instanceof ChatMediaLibraryUnavailableError
              ? t("Install the latest app build to save photos and videos.")
            : error instanceof Error
              ? error.message
              : t("Please try again."),
        );
      } finally {
        active.current = false;
        setSaving(false);
      }
    },
    [t],
  );

  return { saveMedia, saving };
}
