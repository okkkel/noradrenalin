/**
 * Playback preferences shared between the settings screen and every player.
 *
 * The values mirror the playback fields of `GET /api/users/me/settings`
 * (`autoplay`, `autoplayMuted`, `loop`). The window event below lets the
 * settings feature push a successful update to already-mounted screens
 * without a reload (see `features/settings/hooks/useSettings.ts`).
 */

/** Playback preferences that shape how videos start and repeat. */
export interface PlaybackSettings {
  /** Start playing automatically when a video becomes active. */
  autoplay: boolean;
  /** Start playback muted (the user can unmute any time). */
  autoplayMuted: boolean;
  /** Repeat the active video when it ends. */
  loop: boolean;
}

/** Server-side defaults (`user_settings`), used until the first fetch lands. */
export const DEFAULT_PLAYBACK_SETTINGS: PlaybackSettings = {
  autoplay: true,
  autoplayMuted: true,
  loop: true,
};

/** Window event fired after a successful playback-settings update. */
export const PLAYBACK_SETTINGS_CHANGED_EVENT = 'swipe:playback-settings-changed';

/** True when the payload carries all three playback flags. */
function isPlaybackSettings(value: unknown): value is PlaybackSettings {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.autoplay === 'boolean' &&
    typeof candidate.autoplayMuted === 'boolean' &&
    typeof candidate.loop === 'boolean'
  );
}

/** Broadcasts fresh playback settings to every listening screen. */
export function emitPlaybackSettingsChanged(settings: PlaybackSettings): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent<PlaybackSettings>(PLAYBACK_SETTINGS_CHANGED_EVENT, { detail: settings }),
  );
}

/** Subscribes to {@link emitPlaybackSettingsChanged}; returns the unsubscribe fn. */
export function subscribePlaybackSettingsChanged(
  listener: (settings: PlaybackSettings) => void,
): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = (event: Event) => {
    const detail = (event as CustomEvent<unknown>).detail;
    if (isPlaybackSettings(detail)) {
      listener(detail);
    }
  };
  window.addEventListener(PLAYBACK_SETTINGS_CHANGED_EVENT, handler);
  return () => window.removeEventListener(PLAYBACK_SETTINGS_CHANGED_EVENT, handler);
}
