import type { UnitSystem } from '@/stores/preferences-store';

/**
 * How a stored measurement is worded for the member reading it.
 *
 * Every value in the journal is stored metric, because that is what the association fishes
 * in and what the weather service returns. Imperial is a rendering choice made on one
 * device: nothing here is ever fed back into a trip, so converting for display can never
 * drift the stored number, and two members looking at the same trip see the same fish in
 * the units each of them thinks in.
 */

export function celsiusTo(value: number, units: UnitSystem): number {
  return units === 'imperial' ? value * 9 / 5 + 32 : value;
}

export function kphTo(value: number, units: UnitSystem): number {
  return units === 'imperial' ? value * 0.621371 : value;
}

export function hpaTo(value: number, units: UnitSystem): number {
  // Inches of mercury is what an imperial barometer is marked in, and pressure is the
  // reading anglers compare between trips, so it is worth converting rather than leaving
  // as the one metric number on the card.
  return units === 'imperial' ? value * 0.02953 : value;
}

function round(value: number, decimals: number): string {
  const fixed = value.toFixed(decimals);
  // Trim a trailing ".0" so a whole number reads as one.
  return fixed.replace(/\.0+$/, '');
}

export function temperatureLabel(celsius: number, units: UnitSystem): string {
  return `${round(celsiusTo(celsius, units), 1)}°${units === 'imperial' ? 'F' : 'C'}`;
}

export function windLabel(kph: number, units: UnitSystem): string {
  return `${round(kphTo(kph, units), 1)} ${units === 'imperial' ? 'mph' : 'km/h'}`;
}

export function pressureLabel(hpa: number, units: UnitSystem): string {
  return units === 'imperial'
    ? `${round(hpaTo(hpa, units), 2)} inHg`
    : `${Math.round(hpa)} hPa`;
}

/** What a trip form asks for. Entry stays metric: it is what the API stores. */
export const METRIC_ENTRY_HINT = {
  temperature: '°C',
  wind: 'km/h',
  pressure: 'hPa',
} as const;
