import { useCallback, useMemo } from 'react';

import {
  LANGUAGE_TAGS,
  translate,
  type Translate,
  type TranslationKey,
  type TranslationOptions,
} from '@/i18n';
import { usePreference } from '@/stores/preferences-store';

/**
 * A small React binding for the synchronous, bundled catalogue.
 *
 * Subscribing to the single language preference makes every consumer rerender
 * immediately after Settings changes it, without remounting navigation or losing forms.
 */
export function useTranslation(): {
  language: ReturnType<typeof usePreference<'language'>>;
  locale: string;
  t: Translate;
} {
  const language = usePreference('language');
  const t = useCallback(
    (key: TranslationKey, options?: TranslationOptions) => translate(language, key, options),
    [language],
  );
  return useMemo(() => ({ language, locale: LANGUAGE_TAGS[language], t }), [language, t]);
}
