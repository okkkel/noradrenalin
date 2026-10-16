/**
 * `I18nProvider` of the i18n core (wave 4).
 *
 * Responsibility split:
 * * **DB is the runtime master**: `GET /api/i18n/bundle/{code}` supplies the
 *   live translations; the fetched bundle is cached in localStorage
 *   (`swipe.lang.bundle.<code>`) as offline fallback and versioned for
 *   cache-busting.
 * * **Catalog is the fallback**: `catalog[key][language]` →
 *   `catalog[key].en` → key (with a dev warning) — see `translate.ts`.
 * * **Initial language**: `localStorage 'swipe.lang'` → `navigator.language`
 *   → default language of the API.
 *
 * Switching languages is instant (state update, no reload) and also updates
 * `<html lang>`.
 */

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { logger } from '../logger';
import { I18nContext } from './context';
import { translate, translatePlural } from './translate';
import type {
  BundleDto,
  CachedBundle,
  I18nContextValue,
  LanguageDto,
  TranslateParams,
} from './types';

const LANGUAGE_KEY = 'swipe.lang';
const BUNDLE_KEY_PREFIX = 'swipe.lang.bundle.';

function readStoredLanguage(): string | null {
  try {
    return window.localStorage.getItem(LANGUAGE_KEY);
  } catch (error) {
    logger.debug('i18n: localStorage read failed', error);
    return null;
  }
}

function storeLanguage(code: string): void {
  try {
    window.localStorage.setItem(LANGUAGE_KEY, code);
  } catch (error) {
    logger.debug('i18n: localStorage write failed', error);
  }
}

function readCachedBundle(code: string): CachedBundle | null {
  try {
    const raw = window.localStorage.getItem(BUNDLE_KEY_PREFIX + code);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedBundle;
    if (typeof parsed?.version !== 'string' || typeof parsed.translations !== 'object') {
      return null;
    }
    return parsed;
  } catch (error) {
    logger.debug('i18n: could not read the cached bundle', error);
    return null;
  }
}

function writeCachedBundle(code: string, bundle: BundleDto): void {
  try {
    window.localStorage.setItem(
      BUNDLE_KEY_PREFIX + code,
      JSON.stringify({ version: bundle.version, translations: bundle.translations }),
    );
  } catch (error) {
    logger.debug('i18n: could not cache the bundle', error);
  }
}

/** `localStorage 'swipe.lang'` → `navigator.language` → `en`. */
function detectInitialLanguage(): string {
  const stored = readStoredLanguage();
  if (stored) return stored;
  const navigatorLanguage = typeof navigator === 'undefined' ? '' : navigator.language;
  if (navigatorLanguage) return navigatorLanguage.split('-')[0].toLowerCase();
  return 'en';
}

async function fetchLanguages(): Promise<LanguageDto[]> {
  const response = await fetch('/api/i18n/languages');
  if (!response.ok) {
    throw new Error(`languages request failed (${response.status})`);
  }
  return (await response.json()) as LanguageDto[];
}

async function fetchBundle(code: string): Promise<BundleDto> {
  const response = await fetch(`/api/i18n/bundle/${encodeURIComponent(code)}`);
  if (!response.ok) {
    throw new Error(`bundle request failed (${response.status})`);
  }
  return (await response.json()) as BundleDto;
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [language, setLanguageState] = useState<string>(detectInitialLanguage);
  const [fetchedBundle, setFetchedBundle] = useState<{
    language: string;
    translations: Record<string, string>;
  } | null>(null);
  const [languages, setLanguages] = useState<LanguageDto[]>([]);

  // The one-shot language loader below must not re-run when the language
  // changes, so it reads the latest value through a ref. The ref is kept in
  // sync inside an effect (the react-hooks rules forbid ref writes during
  // render).
  const languageRef = useRef(language);
  useEffect(() => {
    languageRef.current = language;
  }, [language]);

  // Cache read during render (memoised per language): keeps `t()` usable
  // offline/until the fetch resolves without a synchronous setState effect.
  const cachedBundle = useMemo(() => readCachedBundle(language), [language]);
  const bundle =
    fetchedBundle && fetchedBundle.language === language
      ? fetchedBundle.translations
      : (cachedBundle?.translations ?? null);

  // Load the active language list once; correct the language when the stored
  // or navigator-derived code is not offered by the API.
  useEffect(() => {
    let cancelled = false;
    void fetchLanguages()
      .then((list) => {
        if (cancelled || list.length === 0) return;
        setLanguages(list);
        if (!list.some((entry) => entry.code === languageRef.current)) {
          const fallback = list.find((entry) => entry.isDefault)?.code ?? list[0].code;
          storeLanguage(fallback);
          setLanguageState(fallback);
        }
      })
      .catch((error) => logger.warn('i18n: could not load the language list', error));
    return () => {
      cancelled = true;
    };
  }, []);

  // Refresh the bundle on every language change (cache first, then network).
  useEffect(() => {
    let cancelled = false;
    document.documentElement.lang = language;

    const cached = readCachedBundle(language);
    void fetchBundle(language)
      .then((fresh) => {
        if (cancelled) return;
        if (!cached || cached.version !== fresh.version) {
          writeCachedBundle(language, fresh);
        }
        setFetchedBundle({ language, translations: fresh.translations });
      })
      .catch((error) =>
        logger.warn(`i18n: could not load the bundle for "${language}"`, error),
      );

    return () => {
      cancelled = true;
    };
  }, [language]);

  const setLanguage = useCallback((code: string) => {
    storeLanguage(code);
    setLanguageState(code);
  }, []);

  const t = useCallback(
    (key: string, params?: TranslateParams) => translate(key, language, bundle, params),
    [language, bundle],
  );
  const tp = useCallback(
    (key: string, count: number, params?: TranslateParams) =>
      translatePlural(key, count, language, bundle, params),
    [language, bundle],
  );

  const value = useMemo<I18nContextValue>(
    () => ({ t, tp, language, setLanguage, languages }),
    [t, tp, language, setLanguage, languages],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}
