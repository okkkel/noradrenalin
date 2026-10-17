import { useCallback, useEffect, useState } from 'react';
import { logger } from '../../../core/logger';
import { settingsService } from '../../settings/api/settingsService';
import {
  DEFAULT_PLAYBACK_SETTINGS,
  subscribePlaybackSettingsChanged,
  type PlaybackSettings,
} from '../../../core/playback/playbackSettings';

/**
 * Playback preferences (`autoplay`, `autoplayMuted`, `loop`) for players.
 *
 * The settings are fetched **once per session** and cached at module level so
 * every feed mount shares one request. The cache is refreshed best-effort when
 * the window regains focus, when the tab becomes visible again, and instantly
 * when the settings screen reports a successful update through the
 * `swipe:playback-settings-changed` event (no reload needed).
 */

let cachedSettings: PlaybackSettings | null = null;
let inFlight: Promise<PlaybackSettings | null> | null = null;
const subscribers = new Set<(settings: PlaybackSettings) => void>();

/** Reduces the settings DTO to the playback fields. */
function pickPlaybackSettings(dto: {
  autoplay: boolean;
  autoplayMuted: boolean;
  loop: boolean;
}): PlaybackSettings {
  return { autoplay: dto.autoplay, autoplayMuted: dto.autoplayMuted, loop: dto.loop };
}

/** Stores + broadcasts a fresh snapshot to every mounted hook instance. */
function publish(settings: PlaybackSettings): void {
  cachedSettings = settings;
  for (const listener of subscribers) {
    listener(settings);
  }
}

/** Fetches the settings once, deduplicating concurrent loads. */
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
      // Keep the last known/default values; the feed must keep working.
      logger.warn('[Swipe] usePlaybackSettings', 'Playback settings unavailable', reason);
      return cachedSettings;
    })
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

/** Test helper: drops the module cache (not used by production code). */
export function resetPlaybackSettingsCache(): void {
  cachedSettings = null;
  inFlight = null;
  subscribers.clear();
}

export interface UsePlaybackSettingsReturn {
  /** Current playback preferences (defaults until the first fetch lands). */
  settings: PlaybackSettings;
  /** True once real server values have been applied at least once. */
  loaded: boolean;
  /** Re-fetches the settings (focus/visibility refresh, manual retry). */
  refresh: () => void;
}

/** Loads and subscribes to the user's playback preferences. */
export function usePlaybackSettings(): UsePlaybackSettingsReturn {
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

    // Instant update after a successful PATCH in the settings screen.
    const unsubscribe = subscribePlaybackSettingsChanged((next) => {
      publish(next);
    });

    // Best-effort refresh when the user comes back to the tab/window.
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
