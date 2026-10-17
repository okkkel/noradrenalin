/**
 * Pure translation helpers of the i18n core (wave 4).
 *
 * Fallback chain (the app never shows raw keys without a dev warning):
 * `DB bundle[key]` → `catalog[key][language]` → `catalog[key].en` → key.
 *
 * Kept free of React so tests and non-component code can reuse it.
 */

import catalogJson from '../../i18n/catalog.json';
import { logger } from '../logger';
import type { Catalog, TranslateParams } from './types';

const catalog = catalogJson as Catalog;

/** Keys already warned about (dev only, avoids console spam). */
const warnedKeys = new Set<string>();

/**
 * Resolves a key through the fallback chain above; `undefined` when even the
 * English catalog has no entry.
 */
export function resolveTranslation(
  key: string,
  language: string,
  bundle: Record<string, string> | null,
): string | undefined {
  if (bundle && Object.prototype.hasOwnProperty.call(bundle, key)) {
    return bundle[key];
  }
  const entry = catalog[key];
  if (!entry) return undefined;
  const localized = entry[language];
  if (localized !== undefined) return localized;
  const fallback = entry.en;
  if (fallback !== undefined) return fallback;
  return undefined;
}

/** Replaces `{platzhalter}` with string values; unknown placeholders stay. */
export function interpolate(template: string, params?: TranslateParams): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name];
    return value === undefined || value === null ? match : String(value);
  });
}

/** Last stage of the fallback chain: key + dev warning (once per key). */
export function missingKeyFallback(key: string): string {
  if (import.meta.env.DEV && !warnedKeys.has(key)) {
    warnedKeys.add(key);
    logger.warn(`i18n: missing translation for "${key}"`);
  }
  return key;
}

/**
 * Full `t()` implementation against an explicit language/bundle pair
 * (the provider binds the reactive state).
 */
export function translate(
  key: string,
  language: string,
  bundle: Record<string, string> | null,
  params?: TranslateParams,
): string {
  const template = resolveTranslation(key, language, bundle);
  if (template === undefined) return missingKeyFallback(key);
  return interpolate(template, params);
}

/**
 * Full `tp()` implementation: `key.one` for `count === 1`, `key.other`
 * otherwise (en/de both use two plural forms); a plain `key` entry is the
 * last resort before the dev warning.
 */
export function translatePlural(
  key: string,
  count: number,
  language: string,
  bundle: Record<string, string> | null,
  params?: TranslateParams,
): string {
  const pluralKey = count === 1 ? `${key}.one` : `${key}.other`;
  const template =
    resolveTranslation(pluralKey, language, bundle) ??
    resolveTranslation(key, language, bundle);
  if (template === undefined) return missingKeyFallback(pluralKey);
  return interpolate(template, { count, ...params });
}

/** Resets the dev warning memory (tests only). */
export function resetWarnedKeysForTests(): void {
  warnedKeys.clear();
}
