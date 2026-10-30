/* eslint-disable react-refresh/only-export-components */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import { logger } from '../logger';
import { settingsService } from '../../features/settings/api/settingsService';
import {
  DEFAULT_PLAYBACK_SETTINGS,
  subscribePlaybackSettingsChanged,
  type PlaybackSettings,
} from './playbackSettings';

/**
 * Playback preferences context.
 *
 * Replaces the previous module-level cache in `usePlaybackSettings` with a
 * React context so session-scoped playback settings have a single source of
 * truth. The implementation keeps an internal module cache so consumers
 * rendered outside of a provider (and unit tests) keep working; the provider
 * shares one instance across the subtree.
 */

let cachedSettings: PlaybackSettings | null = null;
let inFlight: Promise<PlaybackSettings | null> | null = null;
const subscribers = new Set<(settings: PlaybackSettings) => void>();

function pickPlaybackSettings(dto: {
  autoplay: boolean;
  autoplayMuted: boolean;
  loop: boolean;
}): PlaybackSettings {
  return { autoplay: dto.autoplay, autoplayMuted: dto.autoplayMuted, loop: dto.loop };
}

function publish(settings: PlaybackSettings): void {
  cachedSettings = settings;
  for (const listener of subscribers) {
    listener(settings);
  }
}

function loadPlaybackSettings(): Promise<PlaybackSettings | null> {
  if (inFlight) return inFlight;
  inFlight = settingsService
    .fetchSettings()
    .then((dto) => {
      const fresh = pickPlaybackSettings(dto);
      publish(fresh);
      return fresh;
    })
    .catch((reason: unknown) => {
      logger.warn('[Swipe] usePlaybackSettings', 'Playback settings unavailable', reason);
      return cachedSettings;
    })
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

/** Test helper: drops the module cache. */
export function resetPlaybackSettingsCache(): void {
  cachedSettings = null;
  inFlight = null;
  subscribers.clear();
}

export interface UsePlaybackSettingsReturn {
  settings: PlaybackSettings;
  loaded: boolean;
  refresh: () => void;
}

function usePlaybackSettingsState(): UsePlaybackSettingsReturn {
  const [settings, setSettings] = useState<PlaybackSettings>(
    cachedSettings ?? DEFAULT_PLAYBACK_SETTINGS,
  );
  const [loaded, setLoaded] = useState<boolean>(cachedSettings !== null);

  const refresh = useCallback(() => {
    void loadPlaybackSettings();
  }, []);

  useEffect(() => {
    const listener = (next: PlaybackSettings) => {
      setSettings(next);
      setLoaded(true);
    };
    subscribers.add(listener);

    const unsubscribe = subscribePlaybackSettingsChanged((next) => {
      publish(next);
    });

    const onFocus = () => {
      void loadPlaybackSettings();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void loadPlaybackSettings();
      }
    };

    if (cachedSettings === null) {
      void loadPlaybackSettings();
    }
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      subscribers.delete(listener);
      unsubscribe();
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  return { settings, loaded, refresh };
}

export interface PlaybackSettingsContextValue extends UsePlaybackSettingsReturn {}

export const PlaybackSettingsContext = createContext<PlaybackSettingsContextValue | null>(null);

export function PlaybackSettingsProvider({ children }: { children: ReactNode }) {
  const value = usePlaybackSettingsState();
  return (
    <PlaybackSettingsContext.Provider value={value}>{children}</PlaybackSettingsContext.Provider>
  );
}

export function usePlaybackSettings(): UsePlaybackSettingsReturn {
  const ctx = useContext(PlaybackSettingsContext);
  const fallback = usePlaybackSettingsState();
  return ctx ?? fallback;
}

// Re-export context object under a friendlier name for consumers expecting
// `usePlaybackSettingsContext`.
export function usePlaybackSettingsContext(): UsePlaybackSettingsReturn {
  const ctx = useContext(PlaybackSettingsContext);
  const fallback = usePlaybackSettingsState();
  return ctx ?? fallback;
}
