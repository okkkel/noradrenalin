/**
 * React context of the i18n core (wave 4).
 *
 * The default value keeps components renderable without a provider (unit
 * tests): it resolves against the bundled catalog with English as fallback
 * and a no-op `setLanguage`. The real reactive implementation lives in
 * `I18nProvider`.
 */

import { createContext } from 'react';
import { interpolate, resolveTranslation, translatePlural } from './translate';
import type { I18nContextValue, TranslateParams } from './types';

export const I18nContext = createContext<I18nContextValue>({
  t: (key: string, params?: TranslateParams) => {
    const template = resolveTranslation(key, 'en', null);
    return template === undefined ? key : interpolate(template, params);
  },
  tp: (key, count, params) => translatePlural(key, count, 'en', null, params),
  language: 'en',
  setLanguage: () => {},
  languages: [],
});
