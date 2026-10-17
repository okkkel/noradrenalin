import { useEffect, useState } from 'react';

/** True while the tab/document is visible (SSR/tests default to visible). */
function isVisible(): boolean {
  return typeof document === 'undefined' || document.visibilityState !== 'hidden';
}

/**
 * Reactively tracks `document.visibilityState`.
 *
 * Used by the video player to stop streaming (pause + release the media
 * source) while the tab is in the background and to pick playback back up
 * when the user returns.
 */
export function useDocumentVisible(): boolean {
  const [visible, setVisible] = useState<boolean>(isVisible);

  useEffect(() => {
    const update = () => setVisible(isVisible());
    document.addEventListener('visibilitychange', update);
    update();
    return () => document.removeEventListener('visibilitychange', update);
  }, []);

  return visible;
}
