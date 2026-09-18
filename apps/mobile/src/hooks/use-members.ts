import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { getMemberProfile, searchMembers } from '@/services/members-api';

/** One typed word settles before it becomes a request. */
const DEBOUNCE_MS = 300;
/** A member directory changes rarely, so a repeated search is answered from the cache. */
const STALE_MS = 5 * 60 * 1000;

export const memberKeys = {
  all: ['members'] as const,
  search: (query: string) => ['members', 'search', query] as const,
  profile: (id: string) => ['members', 'profile', id] as const,
};

/**
 * Search members for the companion picker.
 *
 * The query is debounced before it reaches the key, so holding a key down produces one
 * request rather than one per character, and every distinct term stays cached for the rest
 * of the form session. `keepPreviousData` leaves the current matches on screen while the
 * next term loads, so the list never blinks empty between keystrokes.
 */
export function useMemberSearchQuery(query: string, enabled = true) {
  const [debounced, setDebounced] = useState(query.trim());

  useEffect(() => {
    const trimmed = query.trim();
    const timer = setTimeout(() => setDebounced(trimmed), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [query]);

  const result = useQuery({
    queryKey: memberKeys.search(debounced),
    queryFn: ({ signal }) => searchMembers(debounced, undefined, signal),
    enabled,
    staleTime: STALE_MS,
    placeholderData: keepPreviousData,
  });

  return { ...result, settled: debounced === query.trim() };
}

/** A public in-club profile, cached separately from the member picker results. */
export function useMemberProfileQuery(id: string | undefined, enabled = true) {
  return useQuery({
    queryKey: memberKeys.profile(id ?? ''),
    queryFn: ({ signal }) => getMemberProfile(id!, signal),
    enabled: enabled && Boolean(id),
    staleTime: STALE_MS,
  });
}
