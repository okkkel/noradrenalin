/**
 * Shared types of the i18n core (wave 4).
 *
 * The DB (`GET /api/i18n/bundle/{code}`) is the runtime master; the bundled
 * `catalog.json` acts as seed and offline fallback (see `translate.ts`).
 */

/** One active language of `GET /api/i18n/languages`. */
export interface LanguageDto {
  code: string;
  name: string;
  isDefault: boolean;
}

/** Response of `GET /api/i18n/bundle/{code}`. */
export interface BundleDto {
  language: string;
  /** Cheap content version (`MAX(updated_at)` + key count). */
  version: string;
  translations: Record<string, string>;
}

/** localStorage shape of one cached bundle. */
export interface CachedBundle {
  version: string;
  translations: Record<string, string>;
}

/** Interpolation parameters for `{platzhalter}` placeholders. */
export type TranslateParams = Record<string, string | number>;

/** Value of the i18n React context (`useTranslation()`). */
export interface I18nContextValue {
  /** Translates a key with `{platzhalter}` interpolation. */
  t: (key: string, params?: TranslateParams) => string;
  /** Plural translation: uses `key.one` / `key.other` with `{count}`. */
  tp: (key: string, count: number, params?: TranslateParams) => string;
  /** Active language code (BCP-47, e.g. `de`). */
  language: string;
  /** Switches the language instantly (no reload). */
  setLanguage: (code: string) => void;
  /** Active languages offered by the API. */
  languages: LanguageDto[];
}

/** Authors' catalog: `{ key: { language: value } }` (e.g. `nav.for_you.de`). */
export type Catalog = Record<string, Record<string, string>>;
