import { Ionicons } from '@expo/vector-icons';
import { randomUUID } from 'expo-crypto';
import { useLocalSearchParams } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Avatar, EmptyState, ErrorState, InlineError, LoadingState } from '@/components/ui';
import { colors, radii, spacing } from '@/constants/colors';
import {
  useCommentsQuery,
  useCreateCommentMutation,
  useDeleteCommentMutation,
  useRepliesQuery,
} from '@/hooks/use-social';
import { useTripDetailsQuery } from '@/hooks/use-trips';
import { useAuthStore } from '@/stores/auth-store';
import type { Comment, CommentThread } from '@/types/models';

function relativeTime(iso: string): string {
  const elapsed = Date.now() - new Date(iso).getTime();
  const minutes = Math.floor(elapsed / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

interface CommentRowProps {
  comment: Comment;
  canDelete: boolean;
  isReply?: boolean;
  onReply?: () => void;
  onDelete: () => void;
}

function CommentRow({ comment, canDelete, isReply = false, onReply, onDelete }: CommentRowProps) {
  return <View style={[styles.commentRow, isReply && styles.replyRow]}>
    <Avatar name={comment.author.name} size={isReply ? 30 : 38} />
    <View style={styles.commentBody}>
      <View style={styles.commentHead}>
        <Text style={styles.commentAuthor}>{comment.author.name}</Text>
        <Text style={styles.commentTime}>{relativeTime(comment.createdAt)}</Text>
      </View>
      <Text style={styles.commentText}>{comment.body}</Text>
      <View style={styles.commentActions}>
        {onReply ? <Pressable accessibilityLabel={`Reply to ${comment.author.name}`} accessibilityRole="button"
          hitSlop={8} onPress={onReply}>
          <Text style={styles.commentAction}>Reply</Text>
        </Pressable> : null}
        {canDelete ? <Pressable accessibilityLabel={`Delete ${comment.author.name}'s comment`} accessibilityRole="button"
          hitSlop={8} onPress={onDelete}>
          <Text style={[styles.commentAction, styles.deleteAction]}>Delete</Text>
        </Pressable> : null}
      </View>
    </View>
  </View>;
}

interface ThreadProps {
  thread: CommentThread;
  viewerId: string;
  tripOwnerId: string;
  isAdmin: boolean;
  onReply: (comment: Comment) => void;
  onDelete: (comment: Comment) => void;
}

function Thread({ thread, viewerId, tripOwnerId, isAdmin, onReply, onDelete }: ThreadProps) {
  const [expanded, setExpanded] = useState(false);
  const replies = useRepliesQuery(thread.comment.id, expanded);
  const canDelete = (comment: Comment) => (
    comment.author.id === viewerId || tripOwnerId === viewerId || isAdmin
  );
  // Until the member asks for the whole thread, the preview that arrived with the page
  // is the truth; expanding swaps in the paginated list rather than refetching the page.
  const shown = expanded && replies.data
    ? replies.data.pages.flatMap((page) => page.items)
    : thread.replies;
  const hidden = thread.comment.replyCount - shown.length;

  return <View style={styles.thread}>
    <CommentRow
      canDelete={canDelete(thread.comment)}
      comment={thread.comment}
      onDelete={() => onDelete(thread.comment)}
      onReply={() => onReply(thread.comment)}
    />
    {shown.map((reply) => <CommentRow
      canDelete={canDelete(reply)}
      comment={reply}
      isReply
      key={reply.id}
      onDelete={() => onDelete(reply)}
    />)}
    {replies.isFetching && expanded ? <ActivityIndicator color={colors.primary} style={styles.threadLoader} /> : null}
    {hidden > 0 ? <Pressable
      accessibilityLabel={`Show ${hidden} more replies`}
      accessibilityRole="button"
      onPress={() => {
        if (!expanded) setExpanded(true);
        else if (replies.hasNextPage && !replies.isFetchingNextPage) void replies.fetchNextPage();
      }}
      style={styles.moreReplies}
    >
      <View style={styles.threadLine} />
      <Text style={styles.moreRepliesText}>
        {`Show ${hidden} more ${hidden === 1 ? 'reply' : 'replies'}`}
      </Text>
    </Pressable> : null}
  </View>;
}

export default function Comments() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const user = useAuthStore((state) => state.user);
  const detailsQuery = useTripDetailsQuery(id, Boolean(user));
  const commentsQuery = useCommentsQuery(id, Boolean(user));
  const createMutation = useCreateCommentMutation();
  const deleteMutation = useDeleteCommentMutation();
  const [draft, setDraft] = useState('');
  const [replyTo, setReplyTo] = useState<Comment | null>(null);
  const threads = useMemo(
    () => commentsQuery.data?.pages.flatMap((page) => page.items) ?? [],
    [commentsQuery.data],
  );

  const submit = useCallback(async () => {
    if (!id || !draft.trim() || createMutation.isPending) return;
    try {
      // The id is generated here so a retry after a lost response addresses the same
      // comment instead of posting the message a second time.
      await createMutation.mutateAsync({
        tripId: id,
        id: randomUUID(),
        body: draft,
        parentId: replyTo?.id ?? null,
      });
      setDraft('');
      setReplyTo(null);
    } catch (error) {
      Alert.alert('Could not post your comment', error instanceof Error ? error.message : 'Try again');
    }
  }, [createMutation, draft, id, replyTo]);

  const confirmDelete = (comment: Comment) => Alert.alert(
    'Delete this comment?',
    comment.replyCount > 0
      ? `This also removes the ${comment.replyCount} ${comment.replyCount === 1 ? 'reply' : 'replies'} written under it.`
      : 'This cannot be undone.',
    [{ text: 'Keep', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: async () => {
      try {
        await deleteMutation.mutateAsync({ id: comment.id, tripId: comment.tripId, parentId: comment.parentId });
      } catch (error) {
        Alert.alert('Could not delete the comment', error instanceof Error ? error.message : 'Try again');
      }
    } }],
  );

  if (!user) return null;
  if (commentsQuery.isPending || detailsQuery.isPending) return <LoadingState label="Loading comments" />;
  if (commentsQuery.isError && !commentsQuery.data) return <ErrorState title="Comments unavailable"
    body={commentsQuery.error.message} onRetry={() => void commentsQuery.refetch()} />;
  if (detailsQuery.isError && !detailsQuery.data) return <ErrorState title="Trip unavailable"
    body={detailsQuery.error.message} onRetry={() => void detailsQuery.refetch()} />;

  const trip = detailsQuery.data.trip;
  return <SafeAreaView edges={['bottom']} style={styles.safe}>
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={Platform.OS === 'ios' ? 88 : 0}
      style={styles.flex}
    >
      <FlatList
        contentContainerStyle={styles.content}
        data={threads}
        keyboardShouldPersistTaps="handled"
        keyExtractor={(item) => item.comment.id}
        onEndReached={() => {
          if (commentsQuery.hasNextPage && !commentsQuery.isFetchingNextPage) void commentsQuery.fetchNextPage();
        }}
        onEndReachedThreshold={0.4}
        refreshControl={<RefreshControl refreshing={commentsQuery.isRefetching && !commentsQuery.isFetchingNextPage}
          onRefresh={() => void commentsQuery.refetch()} tintColor={colors.primary} />}
        ListHeaderComponent={<View style={styles.header}>
          <Text style={styles.eyebrow}>{trip.author.name.toUpperCase()} · {trip.spotName.toUpperCase()}</Text>
          <Text style={styles.title}>
            {trip.commentCount} {trip.commentCount === 1 ? 'comment' : 'comments'}
          </Text>
          {commentsQuery.isRefetchError ? <InlineError body={commentsQuery.error.message}
            onRetry={() => void commentsQuery.refetch()} /> : null}
        </View>}
        ListEmptyComponent={<EmptyState title="No comments yet" body="Be the first to say something about this trip." />}
        ListFooterComponent={commentsQuery.isFetchingNextPage
          ? <ActivityIndicator color={colors.primary} style={styles.footerLoader} /> : null}
        renderItem={({ item }) => <Thread
          isAdmin={user.role === 'admin'}
          onDelete={confirmDelete}
          onReply={setReplyTo}
          thread={item}
          tripOwnerId={trip.userId}
          viewerId={user.id}
        />}
      />
      <View style={styles.composer}>
        {replyTo ? <View style={styles.replyBanner}>
          <Text numberOfLines={1} style={styles.replyBannerText}>Replying to {replyTo.author.name}</Text>
          <Pressable accessibilityLabel="Cancel reply" accessibilityRole="button" hitSlop={8} onPress={() => setReplyTo(null)}>
            <Ionicons color={colors.muted} name="close" size={19} />
          </Pressable>
        </View> : null}
        <View style={styles.composerRow}>
          <TextInput
            accessibilityLabel={replyTo ? `Reply to ${replyTo.author.name}` : 'Write a comment'}
            editable={!createMutation.isPending}
            maxLength={2000}
            multiline
            onChangeText={setDraft}
            placeholder={replyTo ? `Reply to ${replyTo.author.name}…` : 'Write a comment…'}
            placeholderTextColor={colors.muted}
            style={styles.input}
            value={draft}
          />
          <Pressable
            accessibilityLabel="Post comment"
            accessibilityRole="button"
            accessibilityState={{ busy: createMutation.isPending, disabled: !draft.trim() }}
            disabled={!draft.trim() || createMutation.isPending}
            onPress={() => void submit()}
            style={({ pressed }) => [styles.send, (!draft.trim() || createMutation.isPending) && styles.sendDisabled, pressed && styles.pressed]}
          >
            {createMutation.isPending
              ? <ActivityIndicator color={colors.white} size="small" />
              : <Ionicons color={colors.white} name="arrow-up" size={21} />}
          </Pressable>
        </View>
      </View>
    </KeyboardAvoidingView>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.surface }, flex: { flex: 1 },
  content: { width: '100%', maxWidth: 720, alignSelf: 'center', paddingBottom: spacing.lg, flexGrow: 1 },
  header: { paddingHorizontal: spacing.md, paddingTop: spacing.md, paddingBottom: spacing.sm, gap: 2 },
  eyebrow: { color: colors.primary, fontSize: 11, fontWeight: '900', letterSpacing: 1.2 },
  title: { color: colors.ink, fontSize: 24, fontWeight: '900', letterSpacing: -0.6 },
  thread: { paddingVertical: 4 },
  commentRow: { flexDirection: 'row', gap: 10, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  replyRow: { paddingLeft: spacing.md + 30 },
  commentBody: { flex: 1 },
  commentHead: { flexDirection: 'row', alignItems: 'baseline', gap: 8 },
  commentAuthor: { color: colors.ink, fontWeight: '900', fontSize: 14 },
  commentTime: { color: colors.muted, fontSize: 11 },
  commentText: { color: colors.inkSoft, lineHeight: 20, marginTop: 3 },
  commentActions: { flexDirection: 'row', gap: spacing.md, marginTop: 6 },
  commentAction: { color: colors.muted, fontSize: 12, fontWeight: '800' },
  deleteAction: { color: colors.danger },
  threadLoader: { paddingVertical: spacing.sm },
  moreReplies: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: spacing.md + 30, paddingVertical: 6 },
  threadLine: { width: 22, height: 1, backgroundColor: colors.border },
  moreRepliesText: { color: colors.muted, fontSize: 12, fontWeight: '800' },
  footerLoader: { paddingVertical: spacing.lg },
  composer: { borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.surface, paddingHorizontal: spacing.md, paddingTop: spacing.sm, paddingBottom: spacing.sm, gap: spacing.xs },
  replyBanner: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, backgroundColor: colors.primarySoft, borderRadius: radii.sm, paddingHorizontal: spacing.sm, minHeight: 34 },
  replyBannerText: { color: colors.primaryDark, fontSize: 12, fontWeight: '800', flex: 1 },
  composerRow: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm },
  input: { flex: 1, minHeight: 44, maxHeight: 132, borderRadius: radii.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background, paddingHorizontal: spacing.sm, paddingTop: 12, paddingBottom: 12, color: colors.ink },
  send: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  sendDisabled: { backgroundColor: colors.border },
  pressed: { opacity: 0.85 },
});
