import { I18n, type TranslateOptions } from 'i18n-js';

import { en } from '@/i18n/en';
import { ka, type TranslationKey } from '@/i18n/ka';
import { ru } from '@/i18n/ru';

export const SUPPORTED_LANGUAGES = ['ka', 'en', 'ru'] as const;
export type AppLanguage = (typeof SUPPORTED_LANGUAGES)[number];

export const DEFAULT_LANGUAGE: AppLanguage = 'ka';

export const LANGUAGE_OPTIONS: readonly {
  value: AppLanguage;
  labelKey: TranslationKey;
}[] = [
  { value: 'ka', labelKey: 'Georgian' },
  { value: 'en', labelKey: 'English' },
  { value: 'ru', labelKey: 'Russian' },
];

/** BCP 47 tags used by Intl for dates, relative time and plural rules. */
export const LANGUAGE_TAGS: Record<AppLanguage, string> = {
  ka: 'ka-GE',
  en: 'en-US',
  ru: 'ru-RU',
};

const i18n = new I18n({
  ka,
  en,
  ru,
}, {
  defaultLocale: DEFAULT_LANGUAGE,
  enableFallback: true,
  // Source-copy keys contain ordinary periods, so use a separator that cannot appear in
  // human text. Count variants remain flat and are selected below.
  defaultSeparator: '\u001f',
});

export type TranslationOptions = Omit<TranslateOptions, 'locale'>;
export type Translate = (key: TranslationKey, options?: TranslationOptions) => string;

export function translate(
  language: AppLanguage,
  key: TranslationKey,
  options: TranslationOptions = {},
): string {
  return String(i18n.t(key, { ...options, locale: language }));
}

export type CountNoun =
  | 'trip'
  | 'visibleTrip'
  | 'spot'
  | 'comment'
  | 'reply'
  | 'moreReply'
  | 'mediaItem'
  | 'item'
  | 'reaction'
  | 'member'
  | 'upload'
  | 'star'
  | 'other';

type SupportedPluralCategory = 'one' | 'few' | 'many' | 'other';

/**
 * Cardinal plural category for the three bundled languages.
 *
 * Hermes does not implement `Intl.PluralRules`, so these compact CLDR-equivalent rules
 * avoid a native-only startup exception and the weight of a general-purpose polyfill.
 */
function pluralCategory(count: number, language: AppLanguage): SupportedPluralCategory {
  const absolute = Math.abs(count);
  if (language !== 'ru') return absolute === 1 ? 'one' : 'other';
  if (!Number.isInteger(absolute)) return 'other';

  const mod10 = absolute % 10;
  const mod100 = absolute % 100;
  if (mod10 === 1 && mod100 !== 11) return 'one';
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return 'few';
  return 'many';
}

/** Locale-aware count wording, including Russian's one/few/many forms. */
export function countLabel(count: number, noun: CountNoun, language: AppLanguage): string {
  const category = pluralCategory(count, language);
  const key = `count.${noun}.${category}` as TranslationKey;
  return translate(language, key, { count });
}

export { type TranslationKey } from '@/i18n/ka';
