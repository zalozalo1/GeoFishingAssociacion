export type UserStatus = 'pending' | 'active' | 'suspended' | 'rejected';
export type UserRole = 'user' | 'admin';

export interface User {
  id: string;
  name: string;
  email: string;
  status: UserStatus;
  role: UserRole;
  emailVerified: boolean;
  /** A short self-description shown under the name on the profile screen. */
  bio: string;
  /** The member's own profile images. `null` in either slot draws the fallback. */
  avatar: ProfileImage | null;
  cover: ProfileImage | null;
}

/**
 * A stored profile image.
 *
 * `version` is the moment it was last replaced. It is what the image cache is keyed on,
 * because a member who swaps their picture keeps neither the bytes nor the previous id,
 * and a cache that only knew the id would keep drawing the picture they replaced.
 */
export interface ProfileImage {
  mediaId: string;
  version: string;
}

/** The two slots a member can fill with an image of their own. */
export type ProfileImageKind = 'avatar' | 'cover';

export type FishingMode = 'shore' | 'boat';

/** The fixed reaction set. Adding one needs the matching API migration. */
export const REACTIONS = ['like', 'fish', 'fire', 'wow'] as const;
export type Reaction = (typeof REACTIONS)[number];

/**
 * The public identity attached to shared journal content.
 *
 * `avatar` is absent for a companion tagged on a trip: that list is a name snapshot taken
 * when the trip was written, so it carries no live pointer and those chips draw initials.
 */
export interface Author {
  id: string;
  name: string;
  avatar: ProfileImage | null;
}

/** The shareable member data shown after tapping an author in the app. */
export interface MemberProfile extends Author {
  bio: string;
  cover: ProfileImage | null;
}

/** The association-owned location a trip currently belongs to. */
export interface Spot {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  version: number;
}

export interface SpotSummary extends Spot {
  tripCount: number;
  latestTripAt: string;
}

export interface NearbySpot extends SpotSummary {
  distanceM: number;
}

/** One canonical map point, aggregated across its visible trip history. */
export type SpotPoint = SpotSummary;

export interface Trip {
  id: string;
  userId: string;
  author: Author;
  spotName: string;
  /** Live canonical metadata; name and coordinates above remain the historical snapshot. */
  spot: Spot | null;
  fishingMode: FishingMode;
  /** Companions written as free text, for guests who have no member account. */
  participants: string;
  /** Companions tagged from the member directory, with the name each had when saved. */
  participantMembers: Author[];
  targetSpecies: string;
  equipment: string;
  baits: string[];
  waterTemperature: number | null;
  airTemperatureC: number | null;
  windSpeedKph: number | null;
  airPressureHpa: number | null;
  weatherSummary: string | null;
  weatherDescription: string | null;
  weatherSource: string | null;
  weatherObservedAt: string | null;
  catchRating: number | null;
  catchReview: string | null;
  notes: string;
  latitude: number;
  longitude: number;
  startedAt: string;
  endedAt: string;
  updatedAt: string;
  version: number;
  photoCount: number;
  /** Story media only; the small bait/setup reference photo is not part of the feed. */
  galleryMediaCount: number;
  reactionCount: number;
  commentCount: number;
  viewerReaction: Reaction | null;
}

export interface TripFeedItem extends Trip {
  coverPhotoId: string | null;
  /** The cover's media type. A clip cover is badged rather than played in the feed. */
  coverMediaKind: MediaKind;
}

/** Which slice of the shared journal a feed screen is showing. */
export type FeedScope = 'community' | 'mine';

export interface TripPoint {
  id: string;
  author: Author;
  spotName: string;
  latitude: number;
  longitude: number;
  startedAt: string;
  isOwn: boolean;
}

export interface DeleteTripResult {
  tripId: string;
}

/** How a stored media item is rendered: a still frame, or a clip that needs a player. */
export type MediaKind = 'image' | 'video';
export type PhotoPurpose = 'gallery' | 'setup';

export function mediaKindOf(contentType: string): MediaKind {
  return contentType.toLowerCase().startsWith('video/') ? 'video' : 'image';
}

export interface PhotoRecord {
  id: string;
  tripId: string;
  contentType: string;
  byteSize: number;
  purpose: PhotoPurpose;
  capturedAt: string;
  updatedAt: string;
  version: number;
}

export interface ReactionCount {
  reaction: Reaction;
  count: number;
}

export interface ReactionSummary {
  tripId: string;
  counts: ReactionCount[];
  total: number;
  viewerReaction: Reaction | null;
}

export interface Comment {
  id: string;
  tripId: string;
  parentId: string | null;
  author: Author;
  body: string;
  createdAt: string;
  updatedAt: string;
  replyCount: number;
}

/** A top-level comment plus the opening replies written under it. */
export interface CommentThread {
  comment: Comment;
  replies: Comment[];
}

export type NotificationKind = 'trip_reaction' | 'trip_comment' | 'comment_reply';

export interface ActivityNotification {
  id: number;
  kind: NotificationKind;
  actor: Author;
  tripId: string;
  tripSpotName: string;
  commentId: string | null;
  reaction: Reaction | null;
  version: number;
  readAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TripDetails {
  /**
   * The trip in the same shape a feed card holds it.
   *
   * The detail response already carries the cover and the counts, so re-reading one trip
   * is how a card is corrected after a write that only the server can resolve -- a photo
   * upload, where a still outranks a clip -- without refetching the pages around it.
   */
  trip: TripFeedItem;
  photos: PhotoRecord[];
  reactionSummary: ReactionCount[];
}

export interface TripInput {
  spotName: string;
  /** Both are present only after the member explicitly chooses an existing spot. */
  spotId?: string | null;
  spotVersion?: number | null;
  fishingMode: FishingMode;
  participants: string;
  participantIds: string[];
  targetSpecies: string;
  equipment: string;
  baits: string[];
  waterTemperature?: number | null;
  airTemperatureC?: number | null;
  windSpeedKph?: number | null;
  airPressureHpa?: number | null;
  weatherSummary?: string | null;
  weatherDescription?: string | null;
  weatherSource?: string | null;
  weatherObservedAt?: string | null;
  catchRating?: number | null;
  catchReview?: string | null;
  notes: string;
  latitude: number;
  longitude: number;
}

export interface FinishedTripInput extends TripInput {
  startedAt: string;
  endedAt: string;
}
