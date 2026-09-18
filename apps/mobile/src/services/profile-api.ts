import type { ProfileImageKind, User } from '@/types/models';

import { apiFetch, mapUser, uploadApiForm, type ApiUser } from './api';
import type { ProfileImageDraft } from './media';

/** Mirrors the server's `MAX_BIO_LENGTH`, so an over-long bio is caught before the trip. */
export const MAX_BIO_LENGTH = 280;

export interface ProfileEdit {
  name?: string;
  bio?: string;
}

/**
 * Save a member's display name and bio.
 *
 * A field left out is left alone by the API, so the settings form can save what changed
 * without resending -- and without risking clobbering -- what did not.
 */
export async function updateProfile(edit: ProfileEdit): Promise<User> {
  const dto = await apiFetch<ApiUser>('/api/v1/me', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(edit),
  });
  return mapUser(dto);
}

/**
 * Replace the member's profile picture or cover image.
 *
 * The draft's id is named in the path, as trip media is: it is what the server shards the
 * upload on, and it makes a retry after a lost response land on the same object instead of
 * leaving a second copy in storage.
 */
export async function uploadProfileImage(
  kind: ProfileImageKind,
  draft: ProfileImageDraft,
): Promise<User> {
  // A fresh form per attempt: a consumed FormData cannot be replayed, and the upload's
  // own id makes a second attempt land on the same object rather than a second copy.
  const buildForm = () => {
    const form = new FormData();
    form.append('file', {
      uri: draft.uri,
      name: draft.fileName,
      type: draft.mimeType,
    } as unknown as Blob);
    return form;
  };
  const dto = await uploadApiForm<ApiUser>(
    `/api/v1/me/media/${kind}/${encodeURIComponent(draft.id)}`,
    buildForm,
  );
  return mapUser(dto);
}

/** Remove one of the member's images, restoring the drawn fallback in its place. */
export async function deleteProfileImage(kind: ProfileImageKind): Promise<User> {
  const dto = await apiFetch<ApiUser>(`/api/v1/me/media/${kind}`, { method: 'DELETE' });
  return mapUser(dto);
}

/** Permanently remove the signed-in account after the member confirms their password. */
export async function deleteAccount(currentPassword: string): Promise<void> {
  await apiFetch<{ message: string }>('/api/v1/me', {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ current_password: currentPassword }),
  });
}
