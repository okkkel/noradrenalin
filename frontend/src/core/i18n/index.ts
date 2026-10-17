/**
 * Public surface of the i18n core (wave 4).
 *
 * Usage: `import { useTranslation } from '<path>/core/i18n';`
 */

export { I18nProvider } from './I18nProvider';
export { useTranslation } from './useTranslation';
export { I18nContext } from './context';
export {
  interpolate,
  missingKeyFallback,
  resetWarnedKeysForTests,
  resolveTranslation,
  translate,
  translatePlural,
} from './translate';
export type {
  BundleDto,
  CachedBundle,
  Catalog,
  I18nContextValue,
  LanguageDto,
  TranslateParams,
} from './types';
