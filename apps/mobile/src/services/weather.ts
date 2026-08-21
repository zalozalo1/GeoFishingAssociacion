const FORECAST_ENDPOINT = 'https://api.open-meteo.com/v1/forecast';
const ARCHIVE_ENDPOINT = 'https://archive-api.open-meteo.com/v1/archive';
const REQUEST_TIMEOUT_MS = 8_000;
const DAY_MS = 24 * 60 * 60 * 1_000;

const WEATHER_FIELDS = [
  'temperature_2m',
  'pressure_msl',
  'wind_speed_10m',
  'weather_code',
  'cloud_cover',
  'precipitation',
] as const;

export interface WeatherSuggestion {
  airPressureHpa: number;
  temperatureC: number;
  windSpeedKph: number;
  weatherSummary: string;
  source: 'Open-Meteo';
  observedAt: string;
  weatherCode?: number;
  cloudCoverPercent?: number;
  precipitationMm?: number;
}

export type WeatherServiceErrorCode =
  | 'invalid-argument'
  | 'timeout'
  | 'network'
  | 'api'
  | 'invalid-response';

export class WeatherServiceError extends Error {
  readonly code: WeatherServiceErrorCode;

  constructor(code: WeatherServiceErrorCode, message: string) {
    super(message);
    this.name = 'WeatherServiceError';
    this.code = code;
  }
}

interface CurrentWeatherResponse {
  current?: {
    time?: unknown;
    temperature_2m?: unknown;
    pressure_msl?: unknown;
    wind_speed_10m?: unknown;
    weather_code?: unknown;
    cloud_cover?: unknown;
    precipitation?: unknown;
  };
  error?: unknown;
  reason?: unknown;
}

interface HourlyWeatherResponse {
  hourly?: {
    time?: unknown;
    temperature_2m?: unknown;
    pressure_msl?: unknown;
    wind_speed_10m?: unknown;
    weather_code?: unknown;
    cloud_cover?: unknown;
    precipitation?: unknown;
  };
  error?: unknown;
  reason?: unknown;
}

function assertCoordinates(latitude: number, longitude: number): void {
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
    throw new WeatherServiceError('invalid-argument', 'Latitude must be between -90 and 90.');
  }
  if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    throw new WeatherServiceError('invalid-argument', 'Longitude must be between -180 and 180.');
  }
}

function asFiniteNumber(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new WeatherServiceError('invalid-response', `Weather data is missing ${field}.`);
  }
  return value;
}

function asOptionalNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function round(value: number, precision = 1): number {
  const scale = 10 ** precision;
  return Math.round(value * scale) / scale;
}

function toUtcIso(value: unknown): string {
  if (typeof value !== 'string' || !value) {
    throw new WeatherServiceError('invalid-response', 'Weather data is missing its observation time.');
  }
  const date = new Date(/[zZ]|[+-]\d{2}:\d{2}$/.test(value) ? value : `${value}Z`);
  if (!Number.isFinite(date.getTime())) {
    throw new WeatherServiceError('invalid-response', 'Weather data returned an invalid observation time.');
  }
  return date.toISOString();
}

export function describeWeatherCode(code: number): string {
  if (code === 0) return 'Clear sky';
  if (code === 1) return 'Mainly clear';
  if (code === 2) return 'Partly cloudy';
  if (code === 3) return 'Overcast';
  if (code === 45 || code === 48) return 'Foggy';
  if (code >= 51 && code <= 55) return 'Drizzle';
  if (code === 56 || code === 57) return 'Freezing drizzle';
  if (code >= 61 && code <= 65) return 'Rain';
  if (code === 66 || code === 67) return 'Freezing rain';
  if (code >= 71 && code <= 75) return 'Snow';
  if (code === 77) return 'Snow grains';
  if (code >= 80 && code <= 82) return 'Rain showers';
  if (code === 85 || code === 86) return 'Snow showers';
  if (code === 95) return 'Thunderstorm';
  if (code === 96 || code === 99) return 'Thunderstorm with hail';
  return 'Weather unavailable';
}

async function fetchJson(url: string): Promise<CurrentWeatherResponse | HourlyWeatherResponse> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    let payload: CurrentWeatherResponse | HourlyWeatherResponse;
    try {
      payload = await response.json() as CurrentWeatherResponse | HourlyWeatherResponse;
    } catch {
      throw new WeatherServiceError('invalid-response', 'The weather service returned unreadable data.');
    }
    if (!response.ok || payload.error === true) {
      const reason = typeof payload.reason === 'string' ? payload.reason : 'Weather data is unavailable.';
      throw new WeatherServiceError('api', reason);
    }
    return payload;
  } catch (error) {
    if (error instanceof WeatherServiceError) throw error;
    if (controller.signal.aborted) {
      throw new WeatherServiceError('timeout', 'The weather lookup took too long. You can still save the trip.');
    }
    throw new WeatherServiceError('network', 'Weather could not be reached. You can still enter conditions manually.');
  } finally {
    clearTimeout(timeout);
  }
}

function makeSuggestion(values: {
  time: unknown;
  temperature: unknown;
  pressure: unknown;
  windSpeed: unknown;
  weatherCode: unknown;
  cloudCover: unknown;
  precipitation: unknown;
}): WeatherSuggestion {
  const weatherCode = asOptionalNumber(values.weatherCode);
  const cloudCover = asOptionalNumber(values.cloudCover);
  const precipitation = asOptionalNumber(values.precipitation);
  return {
    airPressureHpa: round(asFiniteNumber(values.pressure, 'air pressure')),
    temperatureC: round(asFiniteNumber(values.temperature, 'air temperature')),
    windSpeedKph: round(asFiniteNumber(values.windSpeed, 'wind speed')),
    weatherSummary: weatherCode === undefined ? 'Weather unavailable' : describeWeatherCode(weatherCode),
    source: 'Open-Meteo',
    observedAt: toUtcIso(values.time),
    ...(weatherCode === undefined ? {} : { weatherCode }),
    ...(cloudCover === undefined ? {} : { cloudCoverPercent: round(cloudCover) }),
    ...(precipitation === undefined ? {} : { precipitationMm: round(precipitation) }),
  };
}

function currentWeatherUrl(latitude: number, longitude: number): string {
  const params = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    current: WEATHER_FIELDS.join(','),
    timezone: 'UTC',
    cell_selection: 'nearest',
  });
  return `${FORECAST_ENDPOINT}?${params.toString()}`;
}

function historicalWeatherUrl(latitude: number, longitude: number, at: Date): string {
  const date = at.toISOString().slice(0, 10);
  const daysAgo = (Date.now() - at.getTime()) / DAY_MS;
  const endpoint = daysAgo > 5 ? ARCHIVE_ENDPOINT : FORECAST_ENDPOINT;
  const params = new URLSearchParams({
    latitude: String(latitude),
    longitude: String(longitude),
    start_date: date,
    end_date: date,
    hourly: WEATHER_FIELDS.join(','),
    timezone: 'UTC',
    cell_selection: 'nearest',
  });
  return `${endpoint}?${params.toString()}`;
}

function arrayValue(values: unknown, index: number): unknown {
  return Array.isArray(values) ? values[index] : undefined;
}

function nearestHourlyIndex(times: unknown, target: Date): number {
  if (!Array.isArray(times) || times.length === 0) {
    throw new WeatherServiceError('invalid-response', 'No weather observations were found for that date.');
  }
  let nearestIndex = -1;
  let nearestDistance = Number.POSITIVE_INFINITY;
  times.forEach((value, index) => {
    if (typeof value !== 'string') return;
    const date = new Date(/[zZ]|[+-]\d{2}:\d{2}$/.test(value) ? value : `${value}Z`);
    const distance = Math.abs(date.getTime() - target.getTime());
    if (Number.isFinite(distance) && distance < nearestDistance) {
      nearestDistance = distance;
      nearestIndex = index;
    }
  });
  if (nearestIndex < 0) {
    throw new WeatherServiceError('invalid-response', 'The weather service returned invalid observation times.');
  }
  return nearestIndex;
}

/**
 * Returns optional form suggestions from Open-Meteo. Callers should catch errors and keep saving enabled.
 * Passing a date uses the closest hourly observation; omitting it returns current 15-minute conditions.
 */
export async function getWeatherSuggestion(
  latitude: number,
  longitude: number,
  at?: Date,
): Promise<WeatherSuggestion> {
  assertCoordinates(latitude, longitude);
  if (at && !Number.isFinite(at.getTime())) {
    throw new WeatherServiceError('invalid-argument', 'Choose a valid date for the weather lookup.');
  }
  if (at && at.getTime() > Date.now() + 16 * DAY_MS) {
    throw new WeatherServiceError('invalid-argument', 'Forecast suggestions are available up to 16 days ahead.');
  }
  if (at && at.getUTCFullYear() < 1940) {
    throw new WeatherServiceError('invalid-argument', 'Historical weather suggestions are available from 1940.');
  }

  if (!at || Math.abs(Date.now() - at.getTime()) <= 90 * 60 * 1_000) {
    const payload = await fetchJson(currentWeatherUrl(latitude, longitude)) as CurrentWeatherResponse;
    const current = payload.current;
    if (!current) throw new WeatherServiceError('invalid-response', 'Current weather data is unavailable.');
    return makeSuggestion({
      time: current.time,
      temperature: current.temperature_2m,
      pressure: current.pressure_msl,
      windSpeed: current.wind_speed_10m,
      weatherCode: current.weather_code,
      cloudCover: current.cloud_cover,
      precipitation: current.precipitation,
    });
  }

  const payload = await fetchJson(historicalWeatherUrl(latitude, longitude, at)) as HourlyWeatherResponse;
  const hourly = payload.hourly;
  if (!hourly) throw new WeatherServiceError('invalid-response', 'Historical weather data is unavailable.');
  const index = nearestHourlyIndex(hourly.time, at);
  return makeSuggestion({
    time: arrayValue(hourly.time, index),
    temperature: arrayValue(hourly.temperature_2m, index),
    pressure: arrayValue(hourly.pressure_msl, index),
    windSpeed: arrayValue(hourly.wind_speed_10m, index),
    weatherCode: arrayValue(hourly.weather_code, index),
    cloudCover: arrayValue(hourly.cloud_cover, index),
    precipitation: arrayValue(hourly.precipitation, index),
  });
}
