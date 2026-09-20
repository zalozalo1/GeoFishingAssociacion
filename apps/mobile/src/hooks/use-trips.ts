import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
} from '@tanstack/react-query';

import { viewportKey, type MapViewport } from '@/services/map-viewport';
import {
  withFirstPageOnly,
  withTripRemoved,
  withTripReplaced,
  type TripFeedPage,
} from '@/services/trip-cache';
import type { MediaDraft } from '@/services/media';
import { ApiError } from '@/services/api';
import { isSessionCancelled } from '@/services/session-coordinator';
import {
  createTrip,
  deleteTrip,
  getJournalOverview,
  getMemberTripPage,
  getTripDetails,
  getTripPage,
  getTripPoints,
  getNearbySpots,
  getSpot,
  getSpotPoints,
  getSpotTripPage,
  updateTrip,
  uploadTripMedia,
} from '@/services/trips-api';
import type { FeedScope, FinishedTripInput, TripDetails, TripFeedItem } from '@/types/models';

export const tripKeys = {
  all: ['trips'] as const,
  overview: ['trips', 'overview'] as const,
  // The community and Mine feeds are separate caches under one prefix, so invalidating
  // the prefix after a write refreshes both without either page reading the other's rows.
  pagesRoot: ['trips', 'pages'] as const,
  pages: (scope: FeedScope) => ['trips', 'pages', scope] as const,
  memberPages: (memberId: string) => ['trips', 'member-pages', memberId] as const,
  // Every window the map has loaded lives under one prefix, so a write invalidates the
  // whole map cache without a screen having to know which windows are in it.
  points: ['trips', 'points'] as const,
  pointsIn: (bounds: MapViewport | null) => ['trips', 'points', viewportKey(bounds)] as const,
  detail: (id: string) => ['trips', 'detail', id] as const,
};

export const spotKeys = {
  all: ['spots'] as const,
  points: ['spots', 'points'] as const,
  pointsIn: (bounds: MapViewport | null) => ['spots', 'points', viewportKey(bounds)] as const,
  detail: (id: string) => ['spots', 'detail', id] as const,
  history: (id: string) => ['spots', 'history', id] as const,
  nearby: (latitude: number, longitude: number) => (
    ['spots', 'nearby', latitude.toFixed(5), longitude.toFixed(5)] as const
  ),
};

export type TripPageData = InfiniteData<TripFeedPage>;

/**
 * Rewrite one trip everywhere it is already cached.
 *
 * Invalidating the feed prefix looks equivalent and is not: a mounted infinite query
 * refetches *every* page it holds, so a member ten pages into the feed pays ten round
 * trips because one trip they can see changed one field. The write already answered with
 * the trip's new state, so nothing has to be asked for again.
 */
function patchCachedTrip(client: QueryClient, trip: TripFeedItem): void {
  client.setQueriesData<TripPageData>(
    { queryKey: tripKeys.pagesRoot },
    (data) => (data ? withTripReplaced(data, trip) : data),
  );
  client.setQueryData<TripDetails>(tripKeys.detail(trip.id), (data) => (
    data ? { ...data, trip } : data
  ));
}

/** Take a deleted trip out of every cached page rather than refetching them all. */
function removeCachedTrip(client: QueryClient, tripId: string): void {
  client.setQueriesData<TripPageData>(
    { queryKey: tripKeys.pagesRoot },
    (data) => (data ? withTripRemoved(data, tripId) : data),
  );
}

/**
 * Drop every page after the first, so the invalidation that follows costs one request per
 * feed instead of one per page the member has scrolled through.
 *
 * Used only where the server decides placement -- a new trip is ordered by its start time,
 * which can put it anywhere -- and the client therefore cannot patch the answer itself.
 */
function trimFeedsToFirstPage(client: QueryClient): void {
  client.setQueriesData<TripPageData>(
    { queryKey: tripKeys.pagesRoot },
    (data) => (data ? withFirstPageOnly(data) : data),
  );
}

/** The two single-row queries every journal write can change, and both are cheap to refetch. */
function invalidateTripSummaries(client: QueryClient): void {
  void client.invalidateQueries({ queryKey: tripKeys.overview });
  void client.invalidateQueries({ queryKey: tripKeys.points });
  void client.invalidateQueries({ queryKey: spotKeys.all });
}

export function useJournalOverviewQuery(enabled = true) {
  return useQuery({
    queryKey: tripKeys.overview,
    queryFn: ({ signal }) => getJournalOverview(signal),
    enabled,
  });
}

export function useTripsQuery(scope: FeedScope, enabled = true) {
  return useInfiniteQuery({
    queryKey: tripKeys.pages(scope),
    queryFn: ({ pageParam, signal }) => getTripPage(pageParam, 20, scope, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled,
  });
}

/**
 * The spots inside one map window.
 *
 * Each window is its own cache entry, so panning back to somewhere already visited is
 * answered from memory rather than from D1. `keepPreviousData` is what makes a pan feel
 * continuous: the pins from the last window stay on screen while the next one loads,
 * instead of the map blanking between regions.
 */
export function useTripPointsQuery(bounds: MapViewport | null, enabled = true) {
  return useQuery({
    queryKey: tripKeys.pointsIn(bounds),
    queryFn: ({ signal }) => getTripPoints(bounds, signal),
    enabled,
    placeholderData: keepPreviousData,
  });
}

export function useMemberTripsQuery(memberId: string | undefined, enabled = true) {
  return useInfiniteQuery({
    queryKey: tripKeys.memberPages(memberId ?? ''),
    queryFn: ({ pageParam, signal }) => getMemberTripPage(memberId!, pageParam, 20, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: enabled && Boolean(memberId),
  });
}

export function useSpotPointsQuery(bounds: MapViewport | null, enabled = true) {
  return useQuery({
    queryKey: spotKeys.pointsIn(bounds),
    queryFn: ({ signal }) => getSpotPoints(bounds, signal),
    enabled,
    placeholderData: keepPreviousData,
    // Viewport keys are intentionally numerous; discard abandoned map pages promptly while
    // keeping recently visited windows warm enough for a short pan back.
    staleTime: 2 * 60_000,
    gcTime: 2 * 60_000,
  });
}

export function useNearbySpotsQuery(
  latitude: number | null,
  longitude: number | null,
  enabled = true,
) {
  return useQuery({
    queryKey: spotKeys.nearby(latitude ?? 0, longitude ?? 0),
    queryFn: ({ signal }) => getNearbySpots(latitude!, longitude!, signal),
    enabled: enabled && latitude != null && longitude != null,
    staleTime: 30_000,
  });
}

export function useSpotQuery(id: string | undefined, enabled = true) {
  return useQuery({
    queryKey: spotKeys.detail(id ?? ''),
    queryFn: ({ signal }) => getSpot(id!, signal),
    enabled: enabled && Boolean(id),
  });
}

export function useSpotTripsQuery(id: string | undefined, enabled = true) {
  return useInfiniteQuery({
    queryKey: spotKeys.history(id ?? ''),
    queryFn: ({ pageParam, signal }) => getSpotTripPage(id!, pageParam, 20, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: enabled && Boolean(id),
  });
}

export function useTripDetailsQuery(id: string | undefined, enabled = true) {
  return useQuery({
    queryKey: tripKeys.detail(id ?? ''),
    queryFn: ({ signal }) => getTripDetails(id!, signal),
    enabled: enabled && Boolean(id),
  });
}

export function useSaveTripMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, version, input }: { id: string; version?: number; input: FinishedTripInput }) => (
      version == null ? createTrip(id, input) : updateTrip(id, version, input)
    ),
    onSuccess: (trip: TripFeedItem, { version }) => {
      invalidateTripSummaries(client);
      if (version != null) {
        // An edit rewrites one row in place. Nothing is added, removed, or reordered, so
        // the answer the server just gave is the whole update.
        patchCachedTrip(client, trip);
        return;
      }
      // A new trip has to be placed, and only the server knows where its start time puts
      // it: a back-dated trip does not belong at the top. Trimming first is what keeps
      // that to a single page per mounted feed.
      trimFeedsToFirstPage(client);
      void client.invalidateQueries({ queryKey: tripKeys.pagesRoot });
    },
  });
}

export function useDeleteTripMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, version, photoCount }: { id: string; version: number; photoCount: number }) => (
      deleteTrip(id, version, photoCount)
    ),
    onSuccess: (result) => {
      client.removeQueries({ queryKey: tripKeys.detail(result.tripId) });
      // Removal needs no answer from the server: the row is simply no longer there.
      removeCachedTrip(client, result.tripId);
      invalidateTripSummaries(client);
    },
  });
}

export interface MediaUploadFailure {
  draft: MediaDraft;
  message: string;
  status: number | null;
  retryable: boolean;
}

export interface TripMediaUpload {
  draft: MediaDraft;
  purpose: 'gallery' | 'setup';
}

export function useUploadTripMediaMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ tripId, uploads }: { tripId: string; uploads: TripMediaUpload[] }) => {
      const uploadedIds: string[] = [];
      const failures: MediaUploadFailure[] = [];
      for (let index = 0; index < uploads.length; index += 2) {
        const batch = uploads.slice(index, index + 2);
        const results = await Promise.allSettled(
          batch.map(({ draft, purpose }) => uploadTripMedia(tripId, draft, purpose)),
        );
        results.forEach((result, resultIndex) => {
          const upload = batch[resultIndex];
          if (!upload) return;
          const { draft } = upload;
          if (result.status === 'fulfilled') uploadedIds.push(draft.id);
          else if (isSessionCancelled(result.reason)
            || (result.reason instanceof ApiError && (result.reason.status === 401 || result.reason.status === 403))) {
            throw result.reason;
          } else failures.push({
            draft,
            message: result.reason instanceof Error ? result.reason.message : 'Upload failed',
            status: result.reason instanceof ApiError ? result.reason.status : null,
            retryable: result.reason instanceof ApiError
              && (result.reason.status === 0 || result.reason.status >= 500),
          });
        });
      }
      return { uploadedIds, failures };
    },
    onSuccess: async (result, variables) => {
      if (!result.uploadedIds.length) return;
      // Which item becomes the cover is the server's decision -- a still outranks a clip --
      // so this is the one write the client cannot work out for itself. Re-reading the one
      // trip costs a single request; invalidating the feed prefix would cost one per page.
      try {
        const details = await client.fetchQuery({
          queryKey: tripKeys.detail(variables.tripId),
          queryFn: ({ signal }) => getTripDetails(variables.tripId, signal),
          staleTime: 0,
        });
        patchCachedTrip(client, details.trip);
      } catch {
        // The media is stored either way; a card showing yesterday's cover for a moment is
        // not worth turning a successful upload into a failure.
        void client.invalidateQueries({ queryKey: tripKeys.detail(variables.tripId) });
      }
    },
  });
}
