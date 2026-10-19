import { useEffect, useState } from 'react';

/**
 * True when the primary pointer can hover (mouse/trackpad): matches
 * `(hover: hover) and (pointer: fine)`. jsdom and touch-only browsers resolve
 * to `false` — there, engaged items (e.g. the snapped feed item, a tapped
 * profile tile) keep their poster instead of hovering into a preview.
 *
 * Used by the profile grid for hover-gated in-tile previews. The feed streams
 * its snapped item regardless of pointer type.
 */
export function useFinePointer(): boolean {
  const [fine, setFine] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    return window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(hover: hover) and (pointer: fine)');
    const update = () => setFine(query.matches);
    update();
    query.addEventListener?.('change', update);
    return () => query.removeEventListener?.('change', update);
  }, []);

  return fine;
}
