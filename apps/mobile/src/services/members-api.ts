import type { Author, MemberProfile } from '@/types/models';

import { apiFetch } from './api';
import { mapProfileImageDto } from './profile-contract';
import { mapAuthorDto, type AuthorDto } from './trip-contract';

/** What the server will return in one page, and what the picker asks for. */
export const MEMBER_PAGE_LIMIT = 10;

export function buildMemberSearchPath(query: string, limit = MEMBER_PAGE_LIMIT): string {
  const params = new URLSearchParams({ limit: String(limit) });
  const trimmed = query.trim();
  if (trimmed) params.set('q', trimmed);
  return `/api/v1/members?${params.toString()}`;
}

/**
 * Search the association's members so a trip can name who it was fished with.
 *
 * An empty query is a valid search: it opens the picker on the first members
 * alphabetically, so tagging somebody never requires guessing how their name is spelled.
 */
export async function searchMembers(
  query: string,
  limit = MEMBER_PAGE_LIMIT,
  signal?: AbortSignal,
): Promise<Author[]> {
  const dto = await apiFetch<{ items: AuthorDto[] }>(buildMemberSearchPath(query, limit), { signal });
  return dto.items.map(mapAuthorDto);
}

interface MemberProfileDto {
  id: string;
  name: string;
  bio?: string | null;
  avatar_media_id?: string | null;
  avatar_updated_at?: string | null;
  cover_media_id?: string | null;
  cover_updated_at?: string | null;
}

/** Read the information an active member has chosen to share with the association. */
export async function getMemberProfile(id: string, signal?: AbortSignal): Promise<MemberProfile> {
  const dto = await apiFetch<MemberProfileDto>(`/api/v1/members/${encodeURIComponent(id)}`, { signal });
  return {
    id: dto.id,
    name: dto.name,
    bio: dto.bio ?? '',
    avatar: mapProfileImageDto(dto.avatar_media_id, dto.avatar_updated_at),
    cover: mapProfileImageDto(dto.cover_media_id, dto.cover_updated_at),
  };
}
