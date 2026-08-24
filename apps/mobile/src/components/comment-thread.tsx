import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { AuthorAvatar } from '@/components/authenticated-avatar';
import { BottomSheet, SheetAction } from '@/components/ui';
import { colors, radii, spacing, type } from '@/constants/theme';
import { useRepliesQuery } from '@/hooks/use-social';
import type { Comment, CommentThread } from '@/types/models';
import { plural, relativeTime } from '@/utils/format';

interface CommentRowProps {
  comment: Comment;
  canDelete: boolean;
  isReply?: boolean;
  /** Marks the viewer's own words, so a long thread stays easy to follow. */
  isOwn?: boolean;
  onReply?: () => void;
  onDelete: () => void;
}

/**
 * One comment.
 *
 * The words sit in a tinted bubble so a thread reads as a conversation rather than a
 * table, and the two actions live under it as plain text — Delete is never a red word
 * sitting inside the bubble waiting to be mis-tapped.
 */
export function CommentRow({ comment, canDelete, isReply = false, isOwn = false, onReply, onDelete }: CommentRowProps) {
  const [menuOpen, setMenuOpen] = useState(false);

  return <View style={[styles.row, isReply && styles.replyRow]}>
    <AuthorAvatar author={comment.author} size={isReply ? 30 : 36} />
    <View style={styles.copy}>
      <Pressable
        accessibilityHint="Long press for actions"
        accessibilityLabel={`${comment.author.name}: ${comment.body}`}
        accessibilityRole="button"
        delayLongPress={280}
        onLongPress={() => setMenuOpen(true)}
        style={({ pressed }) => [styles.bubble, isOwn && styles.ownBubble, pressed && styles.bubblePressed]}
      >
        <View style={styles.head}>
          <Text numberOfLines={1} style={styles.author}>{comment.author.name}</Text>
          {isOwn ? <Text style={styles.youTag}>You</Text> : null}
        </View>
        <Text style={styles.body}>{comment.body}</Text>
      </Pressable>

      <View style={styles.actions}>
        <Text style={styles.time}>{relativeTime(comment.createdAt)}</Text>
        {onReply ? <Pressable
          accessibilityLabel={`Reply to ${comment.author.name}`}
          accessibilityRole="button"
          hitSlop={10}
          onPress={onReply}
        >
          <Text style={styles.action}>Reply</Text>
        </Pressable> : null}
        {canDelete ? <Pressable
          accessibilityLabel={`Actions for ${comment.author.name}'s comment`}
          accessibilityRole="button"
          hitSlop={10}
          onPress={() => setMenuOpen(true)}
        >
          <Text style={styles.action}>More</Text>
        </Pressable> : null}
      </View>
    </View>

    <BottomSheet onClose={() => setMenuOpen(false)} title="Comment" visible={menuOpen}>
      {onReply ? <SheetAction
        icon="arrow-undo-outline"
        label="Reply"
        onPress={() => { setMenuOpen(false); onReply(); }}
      /> : null}
      {canDelete ? <SheetAction
        icon="trash-outline"
        label="Delete comment"
        description={comment.replyCount ? `Also removes ${plural(comment.replyCount, 'reply', 'replies')}` : 'This cannot be undone'}
        tone="danger"
        onPress={() => { setMenuOpen(false); onDelete(); }}
      /> : null}
    </BottomSheet>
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

/** A top-level comment with its replies, which load only when a member asks for them. */
export function Thread({ thread, viewerId, tripOwnerId, isAdmin, onReply, onDelete }: ThreadProps) {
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
      isOwn={thread.comment.author.id === viewerId}
      onDelete={() => onDelete(thread.comment)}
      onReply={() => onReply(thread.comment)}
    />
    {shown.length ? <View style={styles.replies}>
      <View style={styles.threadLine} />
      <View style={styles.repliesList}>
        {shown.map((reply) => <CommentRow
          canDelete={canDelete(reply)}
          comment={reply}
          isOwn={reply.author.id === viewerId}
          isReply
          key={reply.id}
          onDelete={() => onDelete(reply)}
          onReply={() => onReply(thread.comment)}
        />)}
      </View>
    </View> : null}

    {replies.isFetching && expanded
      ? <ActivityIndicator color={colors.primary} style={styles.loader} />
      : null}

    {hidden > 0 ? <Pressable
      accessibilityLabel={`Show ${plural(hidden, 'more reply', 'more replies')}`}
      accessibilityRole="button"
      hitSlop={8}
      onPress={() => {
        if (!expanded) setExpanded(true);
        else if (replies.hasNextPage && !replies.isFetchingNextPage) void replies.fetchNextPage();
      }}
      style={({ pressed }) => [styles.showMore, pressed && styles.showMorePressed]}
    >
      <Ionicons color={colors.primary} name="return-down-forward-outline" size={16} />
      <Text style={styles.showMoreText}>{`Show ${plural(hidden, 'more reply', 'more replies')}`}</Text>
    </Pressable> : null}
  </View>;
}

const AVATAR_GUTTER = 36 + spacing.md;

const styles = StyleSheet.create({
  thread: { paddingVertical: spacing.xs },
  row: { flexDirection: 'row', gap: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.xs },
  replyRow: { paddingHorizontal: 0, paddingRight: spacing.lg },
  copy: { flex: 1, gap: 4 },
  bubble: {
    borderRadius: radii.md, borderTopLeftRadius: radii.xs, backgroundColor: colors.surfaceSunken,
    paddingHorizontal: spacing.md, paddingVertical: spacing.sm, gap: 2,
  },
  ownBubble: { backgroundColor: colors.primaryFaint },
  bubblePressed: { opacity: 0.8 },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  author: { ...type.callout, fontWeight: '700', color: colors.ink, flexShrink: 1 },
  youTag: { ...type.caption, fontSize: 10, fontWeight: '800', color: colors.primary },
  body: { ...type.body, color: colors.inkSoft },
  actions: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg, paddingLeft: spacing.xs },
  time: { ...type.caption, color: colors.faint },
  action: { ...type.caption, fontWeight: '700', color: colors.muted },
  replies: { flexDirection: 'row', marginTop: spacing.xs, paddingLeft: spacing.lg + 17 },
  threadLine: { width: 1.5, borderRadius: 1, backgroundColor: colors.border, marginRight: spacing.md },
  repliesList: { flex: 1, gap: spacing.xs },
  loader: { paddingVertical: spacing.sm },
  showMore: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm, alignSelf: 'flex-start',
    marginLeft: spacing.lg + AVATAR_GUTTER - spacing.md, minHeight: 36, paddingHorizontal: spacing.sm,
    borderRadius: radii.sm,
  },
  showMorePressed: { backgroundColor: colors.surfaceSunken },
  showMoreText: { ...type.caption, fontWeight: '700', color: colors.primary },
});
