import Ionicons from "@expo/vector-icons/Ionicons";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  BackHandler,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { AuthenticatedChatImage } from "@/components/authenticated-chat-image";
import { colors, radii, spacing, type } from "@/constants/theme";
import { useSaveChatMedia } from "@/hooks/use-save-chat-media";
import { useTranslation } from "@/i18n/use-translation";
import { parseChatMediaRouteImages } from "@/services/chat-media-route";

function routeValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default function ChatMediaScreen() {
  const params = useLocalSearchParams<{
    id: string;
    images?: string;
    mode?: "gallery" | "viewer";
  }>();
  const chatId = routeValue(params.id);
  const images = useMemo(
    () => parseChatMediaRouteImages(routeValue(params.images)),
    [params.images],
  );
  const startsInViewer = routeValue(params.mode) === "viewer";
  const [viewerIndex, setViewerIndex] = useState<number | null>(
    startsInViewer ? 0 : null,
  );
  const { height: windowHeight, width: windowWidth } = useWindowDimensions();
  const { t } = useTranslation();
  const { saveMedia, saving } = useSaveChatMedia();
  const savableImages = useMemo(
    () => images.map((image) => ({ ...image, kind: "image" as const })),
    [images],
  );

  const closeViewer = useCallback(() => {
    if (startsInViewer) router.back();
    else setViewerIndex(null);
  }, [startsInViewer]);

  useEffect(() => {
    if (viewerIndex === null) return;
    const subscription = BackHandler.addEventListener(
      "hardwareBackPress",
      () => {
        closeViewer();
        return true;
      },
    );
    return () => subscription.remove();
  }, [closeViewer, viewerIndex]);

  if (!chatId || !images.length) {
    return (
      <View style={styles.unavailable}>
        <Stack.Screen options={{ headerShown: false }} />
        <StatusBar style="dark" />
        <SafeAreaView edges={["top"]} style={styles.gallerySafeArea}>
          <GalleryHeader title={t("Photos")} />
        </SafeAreaView>
        <View style={styles.unavailableBody}>
          <Ionicons color={colors.faint} name="image-outline" size={40} />
          <Text style={styles.unavailableText}>{t("Photo")}</Text>
        </View>
      </View>
    );
  }

  if (viewerIndex !== null) {
    return (
      <View style={styles.viewer}>
        <Stack.Screen options={{ headerShown: false }} />
        <StatusBar style="light" />
        <FlatList
          data={images}
          getItemLayout={(_data, index) => ({
            index,
            length: windowWidth,
            offset: index * windowWidth,
          })}
          horizontal
          initialScrollIndex={viewerIndex}
          keyExtractor={(image) => image.id}
          onMomentumScrollEnd={(event) =>
            setViewerIndex(
              Math.round(event.nativeEvent.contentOffset.x / windowWidth),
            )
          }
          pagingEnabled
          renderItem={({ item, index }) => (
            <View
              style={[
                styles.viewerImageStage,
                { width: windowWidth, height: windowHeight },
              ]}
            >
              <AuthenticatedChatImage
                accessibilityLabel={`${t("Photo")} ${index + 1}/${images.length}`}
                attachmentId={item.id}
                chatId={chatId}
                contentFit="contain"
                style={{ width: windowWidth, height: windowHeight }}
              />
            </View>
          )}
          showsHorizontalScrollIndicator={false}
        />
        <SafeAreaView pointerEvents="box-none" style={StyleSheet.absoluteFill}>
          <View pointerEvents="box-none" style={styles.viewerControls}>
            <Pressable
              accessibilityLabel={t("Close")}
              accessibilityRole="button"
              onPress={closeViewer}
              style={({ pressed }) => [
                styles.viewerButton,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons color={colors.white} name="close" size={24} />
            </Pressable>
            <View style={styles.counter}>
              <Text style={styles.counterText}>
                {viewerIndex + 1}/{images.length}
              </Text>
            </View>
            <Pressable
              accessibilityLabel={t("Save photo")}
              accessibilityRole="button"
              disabled={saving}
              onPress={() =>
                void saveMedia(chatId, [savableImages[viewerIndex]!])
              }
              style={({ pressed }) => [
                styles.viewerButton,
                (pressed || saving) && styles.pressed,
              ]}
            >
              {saving ? (
                <ActivityIndicator color={colors.white} size="small" />
              ) : (
                <Ionicons
                  color={colors.white}
                  name="download-outline"
                  size={23}
                />
              )}
            </Pressable>
          </View>
        </SafeAreaView>
      </View>
    );
  }

  const gridWidth = Math.min(windowWidth, 560);
  const thumbnailWidth =
    (gridWidth - spacing.xl * 2 - spacing.lg) / 2;
  const galleryTitle = `${images.length} ${t(
    images.length === 1 ? "Photo" : "Photos",
  ).toLocaleLowerCase()}`;

  return (
    <View style={styles.screen}>
      <Stack.Screen options={{ headerShown: false }} />
      <StatusBar style="dark" />
      <SafeAreaView edges={["top"]} style={styles.gallerySafeArea}>
        <GalleryHeader
          onSave={() => void saveMedia(chatId, savableImages)}
          saveLabel={t("Save all photos")}
          saving={saving}
          title={galleryTitle}
        />
      </SafeAreaView>
      <View style={styles.gridWrap}>
        <FlatList
          columnWrapperStyle={styles.photoRow}
          contentContainerStyle={styles.galleryContent}
          data={images}
          keyExtractor={(image) => image.id}
          numColumns={2}
          renderItem={({ item, index }) => (
            <Pressable
              accessibilityLabel={`${t("Photo")} ${index + 1}/${images.length}`}
              accessibilityRole="button"
              onPress={() => setViewerIndex(index)}
              style={({ pressed }) => [
                styles.photoCard,
                { width: thumbnailWidth },
                pressed && styles.photoPressed,
              ]}
            >
              <AuthenticatedChatImage
                accessibilityLabel={`${t("Photo")} ${index + 1}/${images.length}`}
                attachmentId={item.id}
                chatId={chatId}
                contentFit="cover"
                style={StyleSheet.absoluteFill}
              />
            </Pressable>
          )}
          showsVerticalScrollIndicator={false}
          style={{ width: gridWidth }}
        />
      </View>
    </View>
  );
}

function GalleryHeader({
  onSave,
  saveLabel,
  saving = false,
  title,
}: {
  onSave?: () => void;
  saveLabel?: string;
  saving?: boolean;
  title: string;
}) {
  const { t } = useTranslation();
  return (
    <View style={styles.galleryHeader}>
      <View style={styles.headerSide}>
        <Pressable
          accessibilityLabel={t("Close")}
          accessibilityRole="button"
          hitSlop={8}
          onPress={() => router.back()}
          style={({ pressed }) => [
            styles.galleryClose,
            pressed && styles.pressed,
          ]}
        >
          <Ionicons color={colors.primaryBright} name="close" size={34} />
        </Pressable>
      </View>
      <Text numberOfLines={1} style={styles.galleryTitle}>
        {title}
      </Text>
      <View style={styles.headerSide}>
        {onSave ? (
          <Pressable
            accessibilityLabel={saveLabel ?? t("Save")}
            accessibilityRole="button"
            disabled={saving}
            hitSlop={8}
            onPress={onSave}
            style={({ pressed }) => [
              styles.galleryClose,
              (pressed || saving) && styles.pressed,
            ]}
          >
            {saving ? (
              <ActivityIndicator color={colors.primaryBright} size="small" />
            ) : (
              <Ionicons
                color={colors.primaryBright}
                name="download-outline"
                size={27}
              />
            )}
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.surface },
  gallerySafeArea: { backgroundColor: colors.surface },
  galleryHeader: {
    minHeight: 68,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSoft,
  },
  headerSide: {
    width: 64,
    alignItems: "center",
    justifyContent: "center",
  },
  galleryClose: {
    width: 48,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
  },
  galleryTitle: {
    flex: 1,
    ...type.title,
    fontSize: 23,
    lineHeight: 29,
    color: colors.ink,
    textAlign: "center",
  },
  gridWrap: { flex: 1, alignItems: "center" },
  galleryContent: {
    gap: spacing.xl,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.xl,
    paddingBottom: spacing.huge,
  },
  photoRow: { justifyContent: "space-between" },
  photoCard: {
    aspectRatio: 3 / 4,
    overflow: "hidden",
    borderRadius: 22,
    backgroundColor: colors.surfaceSunken,
  },
  photoPressed: { opacity: 0.92, transform: [{ scale: 0.995 }] },
  viewer: { flex: 1, backgroundColor: "#000000" },
  viewerImageStage: {
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#000000",
  },
  viewerControls: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: spacing.md,
    paddingTop: spacing.xs,
  },
  viewerButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.58)",
  },
  counter: {
    minWidth: 52,
    height: 36,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: spacing.md,
    borderRadius: radii.pill,
    backgroundColor: "rgba(0,0,0,0.58)",
  },
  counterText: { ...type.caption, color: colors.white, fontWeight: "800" },
  pressed: { opacity: 0.72 },
  unavailable: {
    flex: 1,
    backgroundColor: colors.surface,
  },
  unavailableBody: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.sm,
  },
  unavailableText: { ...type.body, color: colors.muted },
});
