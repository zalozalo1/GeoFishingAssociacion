import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
} from '@tanstack/react-query';

import {
  clearReaction,
  createComment,
  deleteComment,
  getCommentPage,
  getReactionSummary,
  getReplyPage,
  setReaction,
  type CommentPage,
  type CommentThreadPage,
} from '@/services/social-api';
import type { Reaction, TripDetails, TripFeedItem } from '@/types/models';

import { tripKeys } from './use-trips';

export const socialKeys = {
  comments: (tripId: string) => ['social', 'comments', tripId] as const,
  replies: (commentId: string) => ['social', 'replies', commentId] as const,
  reactions: (tripId: string) => ['social', 'reactions', tripId] as const,
};

type TripPageData = InfiniteData<{ items: TripFeedItem[]; nextCursor: string | null }>;

/**
 * Rewrite one trip's reaction fields everywhere it is already cached.
 *
 * Reactions are the one mutation this app applies before the server answers. Nothing is
 * persisted and nothing is queued: the change lives in the in-memory query cache and is
 * rolled back if the request fails, so the app still never claims a save it has not been
 * given. A heart that hesitates for a round trip reads as broken; a comment that appears
 * and then vanishes reads as lost, which is why comments stay pessimistic.
 */
function patchCachedReaction(client: QueryClient, tripId: string, next: Reaction | null): void {
  const applyDelta = (previous: Reaction | null, count: number): number => {
    if (previous === next) return count;
    if (previous === null) return count + 1;
    if (next === null) return Math.max(0, count - 1);
    return count;
  };

  client.setQueriesData<TripPageData>({ queryKey: tripKeys.pagesRoot }, (data) => (
    data ? {
      ...data,
      pages: data.pages.map((page) => ({
        ...page,
        items: page.items.map((item) => (item.id === tripId ? {
          ...item,
          viewerReaction: next,
          reactionCount: applyDelta(item.viewerReaction, item.reactionCount),
        } : item)),
      })),
    } : data
  ));

  client.setQueryData<TripDetails>(tripKeys.detail(tripId), (data) => (
    data ? {
      ...data,
      trip: {
        ...data.trip,
        viewerReaction: next,
        reactionCount: applyDelta(data.trip.viewerReaction, data.trip.reactionCount),
      },
    } : data
  ));
}

export function useCommentsQuery(tripId: string | undefined, enabled = true) {
  return useInfiniteQuery({
    queryKey: socialKeys.comments(tripId ?? ''),
    queryFn: ({ pageParam, signal }): Promise<CommentThreadPage> => (
      getCommentPage(tripId!, pageParam, 20, signal)
    ),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: enabled && Boolean(tripId),
  });
}

export function useRepliesQuery(commentId: string | undefined, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: socialKeys.replies(commentId ?? ''),
    queryFn: ({ pageParam, signal }): Promise<CommentPage> => (
      getReplyPage(commentId!, pageParam, 20, signal)
    ),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: enabled && Boolean(commentId),
  });
}

export function useSetReactionMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ tripId, reaction }: { tripId: string; reaction: Reaction | null; previous: Reaction | null }) => (
      reaction === null ? clearReaction(tripId) : setReaction(tripId, reaction)
    ),
    onMutate: ({ tripId, reaction }) => {
      patchCachedReaction(client, tripId, reaction);
    },
    onError: (_error, { tripId, previous }) => {
      patchCachedReaction(client, tripId, previous);
    },
    onSuccess: (summary, { tripId }) => {
      // The server's own count replaces the local estimate, which drifts as soon as
      // anyone else reacts between this member's render and their tap.
      client.setQueriesData<TripPageData>({ queryKey: tripKeys.pagesRoot }, (data) => (
        data ? {
          ...data,
          pages: data.pages.map((page) => ({
            ...page,
            items: page.items.map((item) => (item.id === tripId ? {
              ...item, reactionCount: summary.total, viewerReaction: summary.viewerReaction,
            } : item)),
          })),
        } : data
      ));
      client.setQueryData<TripDetails>(tripKeys.detail(tripId), (data) => (
        data ? {
          ...data,
          trip: {
            ...data.trip, reactionCount: summary.total, viewerReaction: summary.viewerReaction,
          },
          reactionSummary: summary.counts,
        } : data
      ));
      // The breakdown sheet reads this key; the answer we just received is the freshest
      // view of it, so it is written rather than refetched.
      client.setQueryData(socialKeys.reactions(tripId), summary);
    },
  });
}

export function useCreateCommentMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ tripId, id, body, parentId }: {
      tripId: string;
      id: string;
      body: string;
      parentId?: string | null;
    }) => createComment(tripId, { id, body, parentId }),
    onSuccess: (comment, { tripId }) => {
      void client.invalidateQueries({ queryKey: socialKeys.comments(tripId) });
      if (comment.parentId) {
        void client.invalidateQueries({ queryKey: socialKeys.replies(comment.parentId) });
      }
      void client.invalidateQueries({ queryKey: tripKeys.pagesRoot });
      void client.invalidateQueries({ queryKey: tripKeys.detail(tripId) });
    },
  });
}

export function useDeleteCommentMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id }: { id: string; tripId: string; parentId: string | null }) => deleteComment(id),
    onSuccess: (_result, { tripId, parentId, id }) => {
      void client.invalidateQueries({ queryKey: socialKeys.comments(tripId) });
      // Deleting a top-level comment cascades to its replies on the server, so drop the
      // thread cache rather than refetching a list that no longer exists.
      client.removeQueries({ queryKey: socialKeys.replies(id) });
      if (parentId) void client.invalidateQueries({ queryKey: socialKeys.replies(parentId) });
      void client.invalidateQueries({ queryKey: tripKeys.pagesRoot });
      void client.invalidateQueries({ queryKey: tripKeys.detail(tripId) });
    },
  });
}

/**
 * The per-reaction breakdown behind a trip's total.
 *
 * Feed rows carry only a total, which is all a scrolling member needs; the breakdown is
 * fetched when one of them actually asks who felt what.
 */
export function useReactionSummaryQuery(tripId: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: socialKeys.reactions(tripId ?? ''),
    queryFn: ({ signal }) => getReactionSummary(tripId!, signal),
    enabled: enabled && Boolean(tripId),
    staleTime: 15_000,
  });
}
