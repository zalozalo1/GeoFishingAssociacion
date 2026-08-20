export type UserStatus = 'pending' | 'active' | 'suspended' | 'rejected';
export type UserRole = 'user' | 'admin';

export interface User {
  id: string;
  name: string;
  email: string;
  status: UserStatus;
  role: UserRole;
}

export type FishingMode = 'shore' | 'boat';

export interface Trip {
  id: string;
  userId: string;
  spotName: string;
  fishingMode: FishingMode;
  participants: string;
  targetSpecies: string;
  equipment: string;
  initialBait: string;
  currentBait: string;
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
  catchCount?: number;
  biteCount?: number;
}

export interface TripFeedItem extends Trip {
  coverPhotoUri: string | null;
  photoCount: number;
}

export interface DeleteTripResult {
  tripId: string;
  catchCount: number;
  eventCount: number;
  photoCount: number;
}

export interface CatchRecord {
  id: string;
  tripId: string;
  species: string;
  weight: number | null;
  length: number | null;
  bait: string;
  equipment: string;
  latitude: number;
  longitude: number;
  photoId: string | null;
  occurredAt: string;
  updatedAt: string;
  version: number;
}

export type TripEventType = 'bite' | 'bait_change' | 'note' | 'photo';

export interface TripEvent {
  id: string;
  tripId: string;
  type: TripEventType;
  value: string;
  latitude: number;
  longitude: number;
  occurredAt: string;
  version: number;
}

export interface PhotoRecord {
  id: string;
  tripId: string;
  catchId: string | null;
  localUri: string;
  mimeType: string;
  byteSize: number | null;
  remoteKey: string | null;
  uploadStatus: 'pending' | 'uploaded';
  createdAt: string;
  version: number;
}

export interface TripDetails {
  trip: Trip;
  catches: CatchRecord[];
  events: TripEvent[];
  photos: PhotoRecord[];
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

export interface AddCatchInput {
  species: string;
  weight?: number | null;
  length?: number | null;
  photoUri?: string | null;
  photoMimeType?: string | null;
}
