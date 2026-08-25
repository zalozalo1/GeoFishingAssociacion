/**
 * Shared date and number wording.
 *
 * The same trip appears on the home screen, the journal, the map and its own page; a
 * single set of formatters keeps it reading the same way in all four places.
 */

import {
  DEFAULT_LANGUAGE,
  LANGUAGE_TAGS,
  translate,
  type AppLanguage,
} from '@/i18n';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "just now", "12m", "3h", "5d", then a plain date once the week is out. */
export function relativeTime(iso: string, language: AppLanguage = DEFAULT_LANGUAGE): string {
  const elapsed = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(elapsed)) return '';
  if (elapsed < MINUTE) return translate(language, 'just now');
  if (elapsed < HOUR) return translate(language, '%{count}m ago', { count: Math.floor(elapsed / MINUTE) });
  if (elapsed < DAY) return translate(language, '%{count}h ago', { count: Math.floor(elapsed / HOUR) });
  const days = Math.floor(elapsed / DAY);
  if (days < 7) return translate(language, '%{count}d ago', { count: days });
  return new Date(iso).toLocaleDateString(LANGUAGE_TAGS[language], { month: 'short', day: 'numeric' });
}

/** "12 Mar" this year, "12 Mar 2024" otherwise. */
export function shortDate(iso: string, language: AppLanguage = DEFAULT_LANGUAGE): string {
  const date = new Date(iso);
  const sameYear = date.getFullYear() === new Date().getFullYear();
  return date.toLocaleDateString(LANGUAGE_TAGS[language], {
    day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }),
  });
}

export function longDate(iso: string, language: AppLanguage = DEFAULT_LANGUAGE): string {
  return new Date(iso).toLocaleDateString(LANGUAGE_TAGS[language], {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  });
}

export function clockTime(iso: string, language: AppLanguage = DEFAULT_LANGUAGE): string {
  return new Date(iso).toLocaleTimeString(LANGUAGE_TAGS[language], { hour: '2-digit', minute: '2-digit' });
}

/** "4h 20m" — how long the member was on the water. */
export function durationLabel(
  startIso: string,
  endIso: string,
  language: AppLanguage = DEFAULT_LANGUAGE,
): string {
  const elapsed = Math.max(0, new Date(endIso).getTime() - new Date(startIso).getTime());
  const hours = Math.floor(elapsed / HOUR);
  const minutes = Math.floor((elapsed % HOUR) / MINUTE);
  return hours
    ? translate(language, '%{hours}h %{minutes}m', { hours, minutes })
    : translate(language, '%{minutes}m', { minutes });
}
