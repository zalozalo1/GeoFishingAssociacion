/**
 * The window a map is showing, and how it is turned into a request.
 *
 * The spot map loads what is under the viewport rather than the club's whole archive, so
 * every pan and zoom could in principle become a request. Two things stop that from being
 * one request per frame: the box is widened past the screen edge, so a small nudge is
 * already covered by what was fetched, and it is then snapped to a grid, so a slow drag
 * settles on the same window -- and therefore the same cache entry -- instead of minting a
 * new one continuously.
 */

export interface MapViewport {
  north: number;
  south: number;
  east: number;
  west: number;
}

/** Widen the reported box by this share of its span on each edge before snapping. */
const PAD_RATIO = 0.25;
/** Roughly how many grid cells span the padded viewport; the step is derived from this. */
const GRID_DIVISIONS = 6;
/** Bounds on the snapping step, so a deep zoom still moves and a wide one stays sane. */
const MIN_STEP = 0.0001;
const MAX_STEP = 45;
/** Degrees are compared and keyed at this precision, which is well under a metre. */
const PRECISION = 6;

const clamp = (value: number, low: number, high: number): number => (
  Math.min(high, Math.max(low, value))
);

const round = (value: number): number => Number(value.toFixed(PRECISION));

/** Fold a longitude back into [-180, 180). */
export function wrapLongitude(value: number): number {
  const wrapped = ((value + 180) % 360 + 360) % 360 - 180;
  return round(wrapped);
}

/**
 * The eastward width of a viewport, always positive.
 *
 * A box dragged across the antimeridian has its west edge numerically east of its east
 * edge, which is a real window and not an error: it is measured the way the map draws it.
 */
export function longitudeSpan({ east, west }: MapViewport): number {
  const raw = east - west;
  return raw < 0 ? raw + 360 : raw;
}

/**
 * Quantize the snapping step to a power of two.
 *
 * A step read straight off the span would drift with every pixel of zoom, so panning at a
 * near-constant zoom would still land on a fresh grid each time. Powers of two hold still
 * through the small wobble a pinch leaves behind.
 */
function snapStep(span: number): number {
  const raw = span / GRID_DIVISIONS;
  if (!(raw > 0)) return MIN_STEP;
  return clamp(2 ** Math.round(Math.log2(raw)), MIN_STEP, MAX_STEP);
}

/**
 * Widen and snap a reported viewport into the window that is actually requested.
 *
 * Returns `null` for a box the map could not describe -- an unfinished layout reports
 * non-finite edges -- so the caller can wait rather than ask for a nonsense region.
 */
export function normalizeViewport(viewport: MapViewport): MapViewport | null {
  const { north, south, east, west } = viewport;
  if (![north, south, east, west].every((edge) => Number.isFinite(edge))) return null;
  if (north < south) return null;

  const latitudeSpan = north - south;
  const width = longitudeSpan(viewport);
  const step = snapStep(Math.max(latitudeSpan, width));
  const latitudePad = latitudeSpan * PAD_RATIO;
  const longitudePad = width * PAD_RATIO;

  const snappedSouth = clamp(Math.floor((south - latitudePad) / step) * step, -90, 90);
  const snappedNorth = clamp(Math.ceil((north + latitudePad) / step) * step, -90, 90);

  // Longitude is snapped on an unwrapped number line -- west, then west plus the width --
  // so a window straddling the antimeridian widens as one piece rather than as two.
  const unwrappedWest = Math.floor((west - longitudePad) / step) * step;
  const unwrappedEast = Math.ceil((west + width + longitudePad) / step) * step;
  const covered = unwrappedEast - unwrappedWest >= 360;

  return {
    south: round(snappedSouth),
    north: round(snappedNorth),
    west: covered ? -180 : wrapLongitude(unwrappedWest),
    east: covered ? 180 : wrapLongitude(unwrappedEast),
  };
}

/** A stable identity for a window, used as the query cache key. */
export function viewportKey(viewport: MapViewport | null): string {
  if (!viewport) return 'all';
  const { south, west, north, east } = viewport;
  return `${south},${west},${north},${east}`;
}

/** Whether a coordinate falls inside a window, antimeridian wrap included. */
export function viewportContains(
  viewport: MapViewport,
  point: { latitude: number; longitude: number },
): boolean {
  if (point.latitude < viewport.south || point.latitude > viewport.north) return false;
  const longitude = wrapLongitude(point.longitude);
  return viewport.west > viewport.east
    ? longitude >= viewport.west || longitude <= viewport.east
    : longitude >= viewport.west && longitude <= viewport.east;
}

/** Whether an already-fetched padded window fully covers the map's newly visible window. */
export function viewportCovers(container: MapViewport, candidate: MapViewport): boolean {
  const epsilon = 10 ** -PRECISION;
  if (candidate.south < container.south - epsilon || candidate.north > container.north + epsilon) {
    return false;
  }
  if (longitudeSpan(candidate) > longitudeSpan(container) + epsilon) return false;
  return viewportContains(container, { latitude: candidate.south, longitude: candidate.west })
    && viewportContains(container, { latitude: candidate.north, longitude: candidate.east });
}
