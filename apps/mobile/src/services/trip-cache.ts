/**
 * How a cached feed is corrected after a write, without asking for it again.
 *
 * A mounted infinite query refetches *every* page it holds when its key is invalidated,
 * so a member ten pages into the feed paid ten round trips for any write that touched any
 * trip they could see -- a comment, a reaction, an edit. Almost none of those writes need
 * an answer from the server: the row that changed is already in hand, or the change is a
 * number the client knows the size of.
 *
 * These are the transforms that apply such a change. They are pure so the arithmetic can
 * be tested directly; the hooks hand them to the query cache.
 */

import type { TripFeedItem } from '@/types/models';

export interface TripFeedPage {
  items: TripFeedItem[];
  nextCursor: string | null;
}

/** The cached shape of an infinite feed query, named here so the transforms stay pure. */
export interface TripFeedPages {
  pages: TripFeedPage[];
  pageParams: unknown[];
}

function mapPages(
  data: TripFeedPages,
  transform: (items: TripFeedItem[]) => TripFeedItem[],
): TripFeedPages {
  return { ...data, pages: data.pages.map((page) => ({ ...page, items: transform(page.items) })) };
}

/** Put a trip's new state wherever the feed already holds that trip. */
export function withTripReplaced(data: TripFeedPages, trip: TripFeedItem): TripFeedPages {
  return mapPages(data, (items) => items.map((item) => (item.id === trip.id ? trip : item)));
}

/** Take a deleted trip out of the feed. Nothing needs to be refetched to know it is gone. */
export function withTripRemoved(data: TripFeedPages, tripId: string): TripFeedPages {
  return mapPages(data, (items) => items.filter((item) => item.id !== tripId));
}

/**
 * Move one trip's comment total by a known amount.
 *
 * The floor matters: a member can be looking at a page fetched before someone else's
 * comment was deleted, and a count must never render as a negative number because of it.
 */
export function withCommentCountMoved(
  data: TripFeedPages,
  tripId: string,
  delta: number,
): TripFeedPages {
  return mapPages(data, (items) => items.map((item) => (item.id === tripId ? {
    ...item, commentCount: Math.max(0, item.commentCount + delta),
  } : item)));
}

/**
 * Drop every page after the first.
 *
 * Used only before an invalidation that cannot be avoided -- a new trip is ordered by its
 * start time, and a back-dated one does not belong at the top, so only the server can
 * place it. Trimming first turns "refetch every page the member has scrolled" into
 * "refetch one page", and scrolling on rebuilds the rest as it always did.
 */
export function withFirstPageOnly(data: TripFeedPages): TripFeedPages {
  if (data.pages.length <= 1) return data;
  return { ...data, pages: data.pages.slice(0, 1), pageParams: data.pageParams.slice(0, 1) };
}
