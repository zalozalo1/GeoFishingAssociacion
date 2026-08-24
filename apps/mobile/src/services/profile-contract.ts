import type { ProfileImage } from '@/types/models';

/**
 * How a stored profile image crosses the wire, in every response that carries one.
 *
 * The pointer and its version always travel together: the id alone names an object, but
 * only the version tells a cache that the member replaced what used to be there. Both are
 * optional because an author who has set no picture sends neither.
 */
export function mapProfileImageDto(
  mediaId: string | null | undefined,
  version: string | null | undefined,
): ProfileImage | null {
  return mediaId ? { mediaId, version: version ?? mediaId } : null;
}
