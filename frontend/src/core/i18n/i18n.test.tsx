// @vitest-environment jsdom
/**
 * Tests of the wave-4 i18n core: fallback chain (bundle → catalog[lang] →
 * catalog.en → key + warning), `{platzhalter}` interpolation, plural
 * selection, provider wiring (language init, instant switching, localStorage
 * persistence, `<html lang>`, bundle caching).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

import { I18nProvider } from './I18nProvider';
import { useTranslation } from './useTranslation';
import {
  interpolate,
  resetWarnedKeysForTests,
  resolveTranslation,
  translate,
  translatePlural,
} from './translate';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.localStorage.clear();
  resetWarnedKeysForTests();
});

describe('translation helpers', () => {
  it('resolves through the fallback chain bundle → catalog[lang] → catalog.en', () => {
    const bundle = { 'settings.language.app': 'DB-Wert' };

    // 1. DB bundle wins (even against a catalog entry of the same language).
    expect(resolveTranslation('settings.language.app', 'de', bundle)).toBe('DB-Wert');
    // 2. Catalog of the active language.
    expect(resolveTranslation('settings.language.app', 'de', null)).toBe('App-Sprache');
    // 3. English catalog fallback for unknown languages.
    expect(resolveTranslation('settings.language.app', 'fr', null)).toBe('App language');
    // 4. Unknown key → undefined (caller appends the dev warning).
    expect(resolveTranslation('does.not.exist', 'de', bundle)).toBeUndefined();
  });

  it('interpolates {platzhalter} and leaves unknown placeholders intact', () => {
    expect(interpolate('Hello {name}, you have {count} messages', { name: 'Ada', count: 3 })).toBe(
      'Hello Ada, you have 3 messages',
    );
    expect(interpolate('Hello {name}')).toBe('Hello {name}');
    expect(interpolate('No placeholders', { name: 'Ada' })).toBe('No placeholders');
  });

  it('returns the key with a one-time dev warning when nothing matches', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    expect(translate('missing.key', 'de', null)).toBe('missing.key');
    expect(warn).toHaveBeenCalledTimes(1);
    // Second call must not warn again (warning memory).
    expect(translate('missing.key', 'de', null)).toBe('missing.key');
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('selects plural forms via key.one / key.other and falls back to the base key', () => {
    const bundle = {
      'chat.unread.one': '{count} new message',
      'chat.unread.other': '{count} new messages',
    };

    expect(translatePlural('chat.unread', 1, 'en', bundle)).toBe('1 new message');
    expect(translatePlural('chat.unread', 4, 'en', bundle)).toBe('4 new messages');
    // No plural entries: the base key is used with {count} interpolation.
    expect(translatePlural('nav.friends', 2, 'de', null)).toBe('Freunde');
  });
});

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

const LANGUAGES = [
  { code: 'en', name: 'English', isDefault: true },
  { code: 'de', name: 'Deutsch', isDefault: false },
];

function bundle(language: string, version: string, appLanguage: string) {
  return {
    language,
    version,
    translations: { 'settings.language.app': appLanguage },
  };
}

function stubFetch() {
  const fetchMock = vi.fn((input: RequestInfo | URL) => {
    const url = String(input);
    if (url === '/api/i18n/languages') return Promise.resolve(jsonResponse(LANGUAGES));
    if (url === '/api/i18n/bundle/de') {
      return Promise.resolve(jsonResponse(bundle('de', 'v-de', 'App-Sprache (DB)')));
    }
    if (url === '/api/i18n/bundle/en') {
      return Promise.resolve(jsonResponse(bundle('en', 'v-en', 'App language (DB)')));
    }
    return Promise.resolve(jsonResponse({ error: 'not found' }, 404));
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function Probe() {
  const { t, tp, language, setLanguage, languages } = useTranslation();
  return (
    <div>
      <span data-testid="language">{language}</span>
      <span data-testid="translated">{t('settings.language.app')}</span>
      <span data-testid="plural">{tp('nav.friends', 2)}</span>
      <span data-testid="count">{languages.length}</span>
      <button type="button" onClick={() => setLanguage('en')}>
        switch-to-en
      </button>
      <button type="button" onClick={() => setLanguage('de')}>
        switch-to-de
      </button>
    </div>
  );
}

describe('I18nProvider', () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.lang = '';
  });

  it('initialises from localStorage, shows the DB value and switches instantly', async () => {
    window.localStorage.setItem('swipe.lang', 'de');
    stubFetch();

    render(
      <I18nProvider>
        <Probe />
      </I18nProvider>,
    );

    // DB bundle wins over the catalog value ('App-Sprache').
    await waitFor(() =>
      expect(screen.getByTestId('translated').textContent).toBe('App-Sprache (DB)'),
    );
    expect(screen.getByTestId('language').textContent).toBe('de');
    expect(screen.getByTestId('count').textContent).toBe('2');
    expect(document.documentElement.lang).toBe('de');
    // Plural keys without dedicated `.one/.other` entries fall back to the
    // base catalog key of the active language.
    expect(screen.getByTestId('plural').textContent).toBe('Freunde');

    // Switch without reload: state, DB bundle, localStorage and <html lang>.
    fireEvent.click(screen.getByRole('button', { name: 'switch-to-en' }));
    await waitFor(() =>
      expect(screen.getByTestId('translated').textContent).toBe('App language (DB)'),
    );
    expect(screen.getByTestId('language').textContent).toBe('en');
    expect(window.localStorage.getItem('swipe.lang')).toBe('en');
    expect(document.documentElement.lang).toBe('en');

    fireEvent.click(screen.getByRole('button', { name: 'switch-to-de' }));
    await waitFor(() => expect(screen.getByTestId('language').textContent).toBe('de'));

    // The fetched bundles are cached versioned in localStorage.
    const cached = JSON.parse(window.localStorage.getItem('swipe.lang.bundle.de') ?? '{}') as {
      version?: string;
    };
    expect(cached.version).toBe('v-de');
  });

  it('falls back to the catalog when the API is unavailable', async () => {
    window.localStorage.setItem('swipe.lang', 'de');
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(jsonResponse({ error: 'offline' }, 503))),
    );

    render(
      <I18nProvider>
        <Probe />
      </I18nProvider>,
    );

    // Catalog[de] keeps the UI readable; no raw keys.
    await waitFor(() =>
      expect(screen.getByTestId('translated').textContent).toBe('App-Sprache'),
    );
    expect(screen.getByTestId('language').textContent).toBe('de');
  });

  it('corrects an unsupported stored language to the API default', async () => {
    window.localStorage.setItem('swipe.lang', 'fr');
    stubFetch();

    render(
      <I18nProvider>
        <Probe />
      </I18nProvider>,
    );

    await waitFor(() => expect(screen.getByTestId('language').textContent).toBe('en'));
    expect(window.localStorage.getItem('swipe.lang')).toBe('en');
  });
});
