/**
 * `useTranslation()` — the app-wide i18n hook (wave 4).
 *
 * Returns `{ t, tp, language, setLanguage, languages }`; renders work without
 * a provider through the catalog-based default context (unit tests).
 */

import { useContext } from 'react';
import { I18nContext } from './context';
import type { I18nContextValue } from './types';

export function useTranslation(): I18nContextValue {
  return useContext(I18nContext);
}
