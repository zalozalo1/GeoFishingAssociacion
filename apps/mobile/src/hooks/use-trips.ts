import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';

import type { PhotoDraft } from '@/services/media';
import { ApiError } from '@/services/api';
import { isSessionCancelled } from '@/services/session-coordinator';
import {
  createTrip,
  deleteTrip,
  getJournalOverview,
  getTripDetails,
  getTripPage,
  getTripPoints,
  updateTrip,
  uploadTripPhoto,
} from '@/services/trips-api';
import type { FeedScope, FinishedTripInput, Trip } from '@/types/models';

export const tripKeys = {
  all: ['trips'] as const,
  overview: ['trips', 'overview'] as const,
  // The community and Mine feeds are separate caches under one prefix, so invalidating
  // the prefix after a write refreshes both without either page reading the other's rows.
  pagesRoot: ['trips', 'pages'] as const,
  pages: (scope: FeedScope) => ['trips', 'pages', scope] as const,
  points: ['trips', 'points'] as const,
  detail: (id: string) => ['trips', 'detail', id] as const,
};

function invalidateTripCollections(client: QueryClient): void {
  void Promise.all([
    client.invalidateQueries({ queryKey: tripKeys.overview }),
    client.invalidateQueries({ queryKey: tripKeys.pagesRoot }),
    client.invalidateQueries({ queryKey: tripKeys.points }),
  ]);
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

export function useTripPointsQuery(enabled = true) {
  return useQuery({
    queryKey: tripKeys.points,
    queryFn: ({ signal }) => getTripPoints(signal),
    enabled,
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
    onSuccess: (trip: Trip) => {
      invalidateTripCollections(client);
      void client.invalidateQueries({ queryKey: tripKeys.detail(trip.id) });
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
      invalidateTripCollections(client);
    },
  });
}

export interface PhotoUploadFailure {
  draft: PhotoDraft;
  message: string;
  status: number | null;
  retryable: boolean;
}

export function useUploadTripPhotosMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ tripId, drafts }: { tripId: string; drafts: PhotoDraft[] }) => {
      const uploadedIds: string[] = [];
      const failures: PhotoUploadFailure[] = [];
      for (let index = 0; index < drafts.length; index += 2) {
        const batch = drafts.slice(index, index + 2);
        const results = await Promise.allSettled(batch.map((draft) => uploadTripPhoto(tripId, draft)));
        results.forEach((result, resultIndex) => {
          const draft = batch[resultIndex];
          if (!draft) return;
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
    onSuccess: (result, variables) => {
      if (!result.uploadedIds.length) return;
      void client.invalidateQueries({ queryKey: tripKeys.pagesRoot });
      void client.invalidateQueries({ queryKey: tripKeys.detail(variables.tripId) });
    },
  });
}
