export type UserStatus = 'pending' | 'active' | 'suspended' | 'rejected';
export type UserRole = 'user' | 'admin';

export interface User {
  id: string;
  name: string;
  email: string;
  status: UserStatus;
  role: UserRole;
  emailVerified: boolean;
}

export type FishingMode = 'shore' | 'boat';

/** The fixed reaction set. Adding one needs the matching API migration. */
export const REACTIONS = ['like', 'fish', 'fire', 'wow'] as const;
export type Reaction = (typeof REACTIONS)[number];

/** The public identity attached to shared journal content. */
export interface Author {
  id: string;
  name: string;
}

export interface Trip {
  id: string;
  userId: string;
  author: Author;
  spotName: string;
  fishingMode: FishingMode;
  participants: string;
  targetSpecies: string;
  equipment: string;
  bait: string;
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
  reactionCount: number;
  commentCount: number;
  viewerReaction: Reaction | null;
}

export interface TripFeedItem extends Trip {
  coverPhotoId: string | null;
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

export interface PhotoRecord {
  id: string;
  tripId: string;
  contentType: string;
  byteSize: number;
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

export interface TripDetails {
  trip: Trip;
  photos: PhotoRecord[];
  reactionSummary: ReactionCount[];
}

export interface TripInput {
  spotName: string;
  fishingMode: FishingMode;
  participants: string;
  targetSpecies: string;
  equipment: string;
  bait: string;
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
