import Ionicons from '@expo/vector-icons/Ionicons';
import { randomUUID } from 'expo-crypto';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  FlatList,
  Modal,
  PanResponder,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AuthenticatedAvatar } from '@/components/authenticated-avatar';
import { Thread } from '@/components/comment-thread';
import { EmptyState, ErrorState, InlineError, Skeleton } from '@/components/ui';
import { colors, layout, radii, shadow, spacing, type } from '@/constants/theme';
import {
  useCommentsQuery,
  useCreateCommentMutation,
  useDeleteCommentMutation,
} from '@/hooks/use-social';
import { countLabel } from '@/i18n';
import { useTranslation } from '@/i18n/use-translation';
import { useAuthStore } from '@/stores/auth-store';
import type { Comment, CommentThread } from '@/types/models';

const MAX_COMMENT_LENGTH = 2000;
/** How far the sheet must be dragged down before letting go dismisses it. */
const DISMISS_DISTANCE = 120;

interface CommentsSheetProps {
  visible: boolean;
  onClose: () => void;
  tripId: string;
  /** The trip's author, who may delete any comment written under their trip. */
  tripOwnerId: string;
  spotName: string;
  authorName: string;
  commentCount: number;
}

/**
 * The conversation under a trip, as a sheet that rises over whatever opened it.
 *
 * Comments belong to the trip you are already looking at: pushing a whole screen loses
 * that place and makes returning a navigation step. The sheet keeps the trip behind it,
 * closes with a flick of the grabber, and fetches nothing until it is actually opened.
 */
export function CommentsSheet({
  visible, onClose, tripId, tripOwnerId, spotName, authorName, commentCount,
}: CommentsSheetProps) {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const { language, t } = useTranslation();
  const user = useAuthStore((state) => state.user);
  const commentsQuery = useCommentsQuery(tripId, visible && Boolean(user));
  const createMutation = useCreateCommentMutation();
  const deleteMutation = useDeleteCommentMutation();
  const [draft, setDraft] = useState('');
  const [replyTo, setReplyTo] = useState<Comment | null>(null);
  const [progress] = useState(() => new Animated.Value(0));
  const [drag] = useState(() => new Animated.Value(0));
  const inputRef = useRef<TextInput>(null);
  const listRef = useRef<FlatList<CommentThread>>(null);
  const threads = useMemo(
    () => commentsQuery.data?.pages.flatMap((page) => page.items) ?? [],
    [commentsQuery.data],
  );

  useEffect(() => {
    if (!visible) {
      // Reset instead of animating out; the modal's own fade covers the exit.
      progress.setValue(0);
      drag.setValue(0);
      return;
    }
    Animated.spring(progress, { toValue: 1, useNativeDriver: true, speed: 14, bounciness: 2 }).start();
  }, [drag, progress, visible]);

  // Closing drops the reply target but keeps the draft: an unsent comment is the
  // member's writing, and reopening should hand it back to them.
  const close = useCallback(() => {
    setReplyTo(null);
    onClose();
  }, [onClose]);

  const pan = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_event, gesture) => gesture.dy > 4 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
    onPanResponderMove: (_event, gesture) => { if (gesture.dy > 0) drag.setValue(gesture.dy); },
    onPanResponderRelease: (_event, gesture) => {
      if (gesture.dy > DISMISS_DISTANCE || gesture.vy > 0.9) close();
      else Animated.spring(drag, { toValue: 0, useNativeDriver: true, speed: 18, bounciness: 4 }).start();
    },
  }), [close, drag]);

  const startReply = useCallback((comment: Comment) => {
    setReplyTo(comment);
    inputRef.current?.focus();
  }, []);

  const submit = useCallback(async () => {
    if (!draft.trim() || createMutation.isPending) return;
    try {
      // The id is generated here so a retry after a lost response addresses the same
      // comment instead of posting the message a second time.
      await createMutation.mutateAsync({
        tripId,
        id: randomUUID(),
        body: draft,
        parentId: replyTo?.id ?? null,
      });
      setDraft('');
      // New roots arrive at the top of the newest-first list, so take the member there;
      // a reply stays put, since it appears under the parent they were already reading.
      if (!replyTo) listRef.current?.scrollToOffset({ offset: 0, animated: true });
      setReplyTo(null);
    } catch (error) {
      Alert.alert(
        t('Could not post your comment'),
        error instanceof Error ? error.message : t('Try again'),
      );
    }
  }, [createMutation, draft, replyTo, t, tripId]);

  const confirmDelete = useCallback((comment: Comment) => Alert.alert(
    t('Delete this comment?'),
    comment.replyCount > 0
      ? t('This also removes the %{replies} written under it.', {
        replies: countLabel(comment.replyCount, 'reply', language),
      })
      : t('This cannot be undone.'),
    [{ text: t('Keep'), style: 'cancel' }, { text: t('Delete'), style: 'destructive', onPress: async () => {
      try {
        await deleteMutation.mutateAsync({
          id: comment.id,
          tripId: comment.tripId,
          parentId: comment.parentId,
          // The comment plus the replies the server cascades away with it.
          removedCount: 1 + comment.replyCount,
        });
      } catch (error) {
        Alert.alert(
          t('Could not delete the comment'),
          error instanceof Error ? error.message : t('Try again'),
        );
      }
    } }],
  ), [deleteMutation, language, t]);

  if (!visible || !user) return null;

  const canSend = Boolean(draft.trim()) && !createMutation.isPending;
  const remaining = MAX_COMMENT_LENGTH - draft.length;
  const translateY = Animated.add(
    progress.interpolate({ inputRange: [0, 1], outputRange: [height, 0] }),
    drag,
  );

  return <Modal animationType="fade" onRequestClose={close} statusBarTranslucent transparent visible>
    <View style={styles.root}>
      <Pressable
        accessibilityLabel={t('Close comments')}
        accessibilityRole="button"
        onPress={close}
        style={styles.backdrop}
      />
      <Animated.View
        accessibilityViewIsModal
        style={[styles.sheet, shadow.lg, { marginTop: insets.top + spacing.xl, transform: [{ translateY }] }]}
      >
        <KeyboardAvoidingView
          behavior="padding"
          style={styles.flex}
        >
          <View {...pan.panHandlers} style={styles.grabArea}>
            <View style={styles.grabber} />
          </View>

          <View style={styles.header}>
            <View style={styles.headerCopy}>
              <Text style={styles.title}>
                {commentCount ? countLabel(commentCount, 'comment', language) : t('Comments')}
              </Text>
              <Text numberOfLines={1} style={styles.subtitle}>{spotName} · {authorName}</Text>
            </View>
            <Pressable
              accessibilityLabel={t('Close comments')}
              accessibilityRole="button"
              hitSlop={10}
              onPress={close}
              style={({ pressed }) => [styles.close, pressed && styles.pressed]}
            >
              <Ionicons color={colors.inkSoft} name="close" size={20} />
            </Pressable>
          </View>

          {commentsQuery.isError && !commentsQuery.data
            ? <ErrorState
              title={t('Comments unavailable')}
              body={commentsQuery.error.message}
              onRetry={() => void commentsQuery.refetch()}
            />
            : <FlatList
              contentContainerStyle={styles.content}
              data={threads}
              keyboardDismissMode="interactive"
              keyboardShouldPersistTaps="handled"
              keyExtractor={(item) => item.comment.id}
              onEndReached={() => {
                if (commentsQuery.hasNextPage && !commentsQuery.isFetchingNextPage) {
                  void commentsQuery.fetchNextPage();
                }
              }}
              onEndReachedThreshold={0.4}
              ref={listRef}
              refreshControl={<RefreshControl
                refreshing={commentsQuery.isRefetching && !commentsQuery.isFetchingNextPage}
                onRefresh={() => void commentsQuery.refetch()}
                tintColor={colors.primary}
              />}
              ListHeaderComponent={commentsQuery.isRefetchError
                ? <View style={styles.inlineError}>
                  <InlineError body={commentsQuery.error.message} onRetry={() => void commentsQuery.refetch()} />
                </View>
                : null}
              ListEmptyComponent={commentsQuery.isPending
                ? <CommentsSkeleton />
                : <EmptyState
                  icon="chatbubbles-outline"
                  title={t('No comments yet')}
                  body={t('Ask about the bait, the water, or just say it was a good day.')}
                />}
              ListFooterComponent={commentsQuery.isFetchingNextPage
                ? <ActivityIndicator color={colors.primary} style={styles.footerLoader} />
                : threads.length && !commentsQuery.hasNextPage
                  ? <Text style={styles.endNote}>{t('That is every comment on this trip.')}</Text>
                  : null}
              renderItem={({ item }) => <Thread
                isAdmin={user.role === 'admin'}
                onDelete={confirmDelete}
                onReply={startReply}
                thread={item}
                tripOwnerId={tripOwnerId}
                viewerId={user.id}
              />}
            />}

          <View style={[styles.composer, { paddingBottom: Math.max(insets.bottom, spacing.sm) }]}>
            {createMutation.isPending ? <View accessibilityLiveRegion="polite" style={styles.sending}>
              <ActivityIndicator color={colors.primary} size="small" />
              <Text numberOfLines={1} style={styles.sendingText}>{t('Posting your comment…')}</Text>
            </View> : null}

            {replyTo ? <View style={styles.replyBanner}>
              <Ionicons color={colors.primaryDark} name="arrow-undo-outline" size={15} />
              <Text numberOfLines={1} style={styles.replyBannerText}>
                {t('Replying to %{name}', { name: replyTo.author.name })}
              </Text>
              <Pressable
                accessibilityLabel={t('Cancel reply')}
                accessibilityRole="button"
                hitSlop={10}
                onPress={() => setReplyTo(null)}
              >
                <Ionicons color={colors.primaryDark} name="close" size={17} />
              </Pressable>
            </View> : null}

            <View style={styles.composerRow}>
              <AuthenticatedAvatar image={user.avatar} name={user.name} ownerId={user.id} size={34} />
              <View style={styles.inputShell}>
                <TextInput
                  accessibilityLabel={replyTo
                    ? t('Reply to %{name}', { name: replyTo.author.name })
                    : t('Write a comment')}
                  editable={!createMutation.isPending}
                  maxLength={MAX_COMMENT_LENGTH}
                  multiline
                  onChangeText={setDraft}
                  placeholder={replyTo
                    ? t('Reply to %{name}…', { name: replyTo.author.name })
                    : t('Write a comment…')}
                  placeholderTextColor={colors.faint}
                  ref={inputRef}
                  style={styles.input}
                  value={draft}
                />
                {remaining < 200 ? <Text style={styles.counter}>{remaining}</Text> : null}
              </View>
              <Pressable
                accessibilityLabel={t('Post comment')}
                accessibilityRole="button"
                accessibilityState={{ busy: createMutation.isPending, disabled: !canSend }}
                disabled={!canSend}
                onPress={() => void submit()}
                style={({ pressed }) => [styles.send, !canSend && styles.sendDisabled, pressed && styles.sendPressed]}
              >
                {createMutation.isPending
                  ? <ActivityIndicator color={colors.white} size="small" />
                  : <Ionicons color={colors.white} name="arrow-up" size={20} />}
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Animated.View>
    </View>
  </Modal>;
}

/** The shape of a few comments, while the first page is on its way. */
function CommentsSkeleton() {
  const { t } = useTranslation();
  return <View accessibilityLabel={t('Loading comments')} accessibilityRole="progressbar" style={styles.skeleton}>
    {[0, 1, 2, 3].map((row) => <View key={row} style={styles.skeletonRow}>
      <Skeleton height={36} radius={18} width={36} />
      <View style={styles.skeletonCopy}>
        <Skeleton height={12} width="38%" />
        <Skeleton height={40} radius={radii.md} />
      </View>
    </View>)}
  </View>;
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: colors.scrim },
  sheet: {
    flex: 1, width: '100%', maxWidth: layout.maxWidth, alignSelf: 'center',
    borderTopLeftRadius: radii.xl, borderTopRightRadius: radii.xl,
    backgroundColor: colors.surface, overflow: 'hidden',
  },
  flex: { flex: 1 },
  grabArea: { paddingTop: spacing.sm, paddingBottom: spacing.xs, alignItems: 'center' },
  grabber: { width: 42, height: 5, borderRadius: 3, backgroundColor: colors.border },
  header: {
    flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md,
    paddingHorizontal: spacing.lg, paddingTop: spacing.xs, paddingBottom: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border,
  },
  headerCopy: { flex: 1, gap: 2 },
  title: { ...type.heading, color: colors.ink },
  subtitle: { ...type.caption, color: colors.muted },
  close: {
    width: 34, height: 34, borderRadius: 17, backgroundColor: colors.surfaceSunken,
    alignItems: 'center', justifyContent: 'center',
  },
  pressed: { opacity: 0.7 },
  content: { paddingTop: spacing.sm, paddingBottom: spacing.lg, flexGrow: 1 },
  inlineError: { paddingHorizontal: spacing.lg, paddingTop: spacing.md },
  footerLoader: { paddingVertical: spacing.xl },
  endNote: { ...type.caption, color: colors.faint, textAlign: 'center', paddingVertical: spacing.xl },
  skeleton: { paddingHorizontal: spacing.lg, paddingTop: spacing.md, gap: spacing.lg },
  skeletonRow: { flexDirection: 'row', gap: spacing.md },
  skeletonCopy: { flex: 1, gap: spacing.sm },
  composer: {
    borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, backgroundColor: colors.surface,
    paddingHorizontal: spacing.lg, paddingTop: spacing.sm, gap: spacing.sm,
  },
  sending: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  sendingText: { ...type.caption, fontWeight: '600', color: colors.muted },
  replyBanner: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 34,
    paddingHorizontal: spacing.md, borderRadius: radii.pill, backgroundColor: colors.primaryFaint,
  },
  replyBannerText: { ...type.caption, fontWeight: '700', color: colors.primaryDark, flex: 1 },
  composerRow: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm },
  inputShell: {
    flex: 1, minHeight: 44, maxHeight: 132, borderRadius: radii.lg, borderWidth: 1.5,
    borderColor: colors.border, backgroundColor: colors.background,
    paddingHorizontal: spacing.md, paddingVertical: spacing.xs, justifyContent: 'center',
  },
  input: { ...type.body, color: colors.ink, maxHeight: 116, paddingTop: 6, paddingBottom: 6 },
  counter: { ...type.caption, fontSize: 10, color: colors.faint, alignSelf: 'flex-end' },
  send: {
    width: 44, height: 44, borderRadius: 22, backgroundColor: colors.primary,
    alignItems: 'center', justifyContent: 'center',
  },
  sendDisabled: { backgroundColor: colors.borderStrong },
  sendPressed: { opacity: 0.85, transform: [{ scale: 0.94 }] },
});
