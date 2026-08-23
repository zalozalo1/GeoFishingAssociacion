import { useCallback } from 'react';
import { Alert } from 'react-native';

import { useSetReactionMutation } from '@/hooks/use-social';
import { useDeleteTripMutation } from '@/hooks/use-trips';
import type { Reaction, TripFeedItem } from '@/types/models';

/**
 * The delete and react handlers shared by every screen that renders a `TripPostCard`.
 *
 * The journal feed and the profile show the same card, so the confirmation wording and
 * the reaction failure path live here rather than being copied per screen.
 */
export function useTripCardActions() {
  const deleteMutation = useDeleteTripMutation();
  const reactionMutation = useSetReactionMutation();

  const confirmDelete = useCallback((item: TripFeedItem) => Alert.alert(
    `Delete ${item.spotName}?`,
    `This removes the trip, ${item.catchCount ?? 0} catches, ${item.photoCount} photos and every comment on it.`,
    [{ text: 'Keep trip', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: async () => {
      try { await deleteMutation.mutateAsync({ id: item.id, version: item.version, photoCount: item.photoCount }); }
      catch (error) { Alert.alert('Could not delete trip', error instanceof Error ? error.message : 'Try again'); }
    } }],
  ), [deleteMutation]);

  const react = useCallback(async (item: TripFeedItem, reaction: Reaction | null) => {
    try {
      await reactionMutation.mutateAsync({ tripId: item.id, reaction, previous: item.viewerReaction });
    } catch (error) {
      // The optimistic change has already been rolled back by the mutation.
      Alert.alert('Could not save your reaction', error instanceof Error ? error.message : 'Try again');
    }
  }, [reactionMutation]);

  return { confirmDelete, react };
}
