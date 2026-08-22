const PHOTON_ENDPOINT = 'https://photon.komoot.io/api/';
const NOMINATIM_ENDPOINT = 'https://nominatim.openstreetmap.org/search';
const REQUEST_TIMEOUT_MS = 8_000;
const USER_AGENT = 'GeoFishingAssociacion/1.0 (fishing trip journal)';

export const MIN_PLACE_QUERY_LENGTH = 2;
export const DEFAULT_PLACE_LIMIT = 6;

export interface PlaceBounds {
  north: number;
  south: number;
  east: number;
  west: number;
}

export interface PlaceResult {
  id: string;
  name: string;
  description: string;
  latitude: number;
  longitude: number;
  bounds: PlaceBounds | null;
}

export interface PlaceSearchOptions {
  latitude?: number | null;
  longitude?: number | null;
  limit?: number;
  signal?: AbortSignal;
}

export type GeocodingErrorCode = 'aborted' | 'timeout' | 'network' | 'api' | 'invalid-response';

export class GeocodingError extends Error {
  readonly code: GeocodingErrorCode;

  constructor(code: GeocodingErrorCode, message: string) {
    super(message);
    this.name = 'GeocodingError';
    this.code = code;
  }
}

function isLatitude(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= -90 && value <= 90;
}

function isLongitude(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= -180 && value <= 180;
}

function asNumber(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function asText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** Joins the place context into one line, dropping blanks and anything already shown as the title. */
function describe(parts: (string | undefined)[], title: string): string {
  const seen = new Set([title.toLocaleLowerCase()]);
  const kept: string[] = [];
  for (const part of parts) {
    const text = asText(part);
    const key = text.toLocaleLowerCase();
    if (!text || seen.has(key)) continue;
    seen.add(key);
    kept.push(text);
  }
  return kept.join(', ');
}

function makeBounds(north: number | null, south: number | null, east: number | null, west: number | null): PlaceBounds | null {
  if (!isLatitude(north) || !isLatitude(south) || !isLongitude(east) || !isLongitude(west)) return null;
  if (north === south && east === west) return null;
  return { north: Math.max(north, south), south: Math.min(north, south), east, west };
}

export function buildPhotonUrl(query: string, options: PlaceSearchOptions = {}): string {
  const params = new URLSearchParams({
    q: query,
    limit: String(options.limit ?? DEFAULT_PLACE_LIMIT),
    lang: 'en',
  });
  if (isLatitude(options.latitude) && isLongitude(options.longitude)) {
    params.set('lat', String(options.latitude));
    params.set('lon', String(options.longitude));
  }
  return `${PHOTON_ENDPOINT}?${params.toString()}`;
}

export function buildNominatimUrl(query: string, options: PlaceSearchOptions = {}): string {
  const params = new URLSearchParams({
    q: query,
    format: 'jsonv2',
    limit: String(options.limit ?? DEFAULT_PLACE_LIMIT),
    'accept-language': 'en',
  });
  return `${NOMINATIM_ENDPOINT}?${params.toString()}`;
}

/** Photon answers with GeoJSON; `extent` is `[west, north, east, south]` when the place covers an area. */
export function mapPhotonResults(payload: unknown): PlaceResult[] {
  if (!isRecord(payload) || !Array.isArray(payload.features)) return [];
  const places: PlaceResult[] = [];
  payload.features.forEach((feature: unknown, index: number) => {
    if (!isRecord(feature)) return;
    const geometry = isRecord(feature.geometry) ? feature.geometry : null;
    const coordinates = geometry && Array.isArray(geometry.coordinates) ? geometry.coordinates : [];
    const longitude = asNumber(coordinates[0]);
    const latitude = asNumber(coordinates[1]);
    if (!isLatitude(latitude) || !isLongitude(longitude)) return;

    const properties = isRecord(feature.properties) ? feature.properties : {};
    const street = asText(properties.street);
    const houseNumber = asText(properties.housenumber);
    const address = street && houseNumber ? `${street} ${houseNumber}` : street;
    const name = asText(properties.name) || address || asText(properties.city) || asText(properties.state)
      || asText(properties.country) || `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`;
    const extent = Array.isArray(properties.extent) ? properties.extent : [];

    places.push({
      id: `photon:${asText(properties.osm_type)}${asText(properties.osm_id)}:${index}`,
      name,
      description: describe([
        address,
        asText(properties.locality),
        asText(properties.district),
        asText(properties.city),
        asText(properties.county),
        asText(properties.state),
        asText(properties.country),
      ], name),
      latitude,
      longitude,
      bounds: makeBounds(asNumber(extent[1]), asNumber(extent[3]), asNumber(extent[2]), asNumber(extent[0])),
    });
  });
  return places;
}

/** Nominatim answers with a flat array; `boundingbox` is `[south, north, west, east]` as strings. */
export function mapNominatimResults(payload: unknown): PlaceResult[] {
  if (!Array.isArray(payload)) return [];
  const places: PlaceResult[] = [];
  payload.forEach((entry: unknown, index: number) => {
    if (!isRecord(entry)) return;
    const latitude = asNumber(entry.lat);
    const longitude = asNumber(entry.lon);
    if (!isLatitude(latitude) || !isLongitude(longitude)) return;

    const displayParts = asText(entry.display_name).split(',').map((part) => part.trim()).filter(Boolean);
    const name = asText(entry.name) || displayParts[0] || `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`;
    const box = Array.isArray(entry.boundingbox) ? entry.boundingbox : [];

    places.push({
      id: `nominatim:${asText(entry.osm_type)}${asText(entry.osm_id)}:${index}`,
      name,
      description: describe(displayParts, name),
      latitude,
      longitude,
      bounds: makeBounds(asNumber(box[1]), asNumber(box[0]), asNumber(box[3]), asNumber(box[2])),
    });
  });
  return places;
}

async function fetchPlaces(url: string, signal: AbortSignal | undefined): Promise<unknown> {
  if (signal?.aborted) throw new GeocodingError('aborted', 'The place search was cancelled.');
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timeout = setTimeout(abort, REQUEST_TIMEOUT_MS);
  signal?.addEventListener('abort', abort);
  try {
    const response = await fetch(url, {
      headers: { Accept: 'application/json', 'User-Agent': USER_AGENT },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new GeocodingError('api', `Place search is unavailable right now (${response.status}).`);
    }
    try {
      return await response.json() as unknown;
    } catch {
      throw new GeocodingError('invalid-response', 'The place search returned unreadable data.');
    }
  } catch (error) {
    if (error instanceof GeocodingError) throw error;
    if (signal?.aborted) throw new GeocodingError('aborted', 'The place search was cancelled.');
    if (controller.signal.aborted) throw new GeocodingError('timeout', 'The place search took too long. Try again.');
    throw new GeocodingError('network', 'Place search could not be reached. Check your connection.');
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
  }
}

/**
 * Looks a place up by name. Photon is built for search-as-you-type; Nominatim covers its outages.
 * Coordinates, when known, only bias the ranking towards nearby matches.
 */
export async function searchPlaces(query: string, options: PlaceSearchOptions = {}): Promise<PlaceResult[]> {
  const trimmed = query.trim();
  if (trimmed.length < MIN_PLACE_QUERY_LENGTH) return [];

  try {
    return mapPhotonResults(await fetchPlaces(buildPhotonUrl(trimmed, options), options.signal));
  } catch (error) {
    if (error instanceof GeocodingError && error.code === 'aborted') throw error;
    return mapNominatimResults(await fetchPlaces(buildNominatimUrl(trimmed, options), options.signal));
  }
}
