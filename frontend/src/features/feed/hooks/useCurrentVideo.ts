import type { Video } from '../../../core/types';
import { useFeedContext } from '../state/useFeedContext';

/**
 * Returns the currently visible video from the feed context.
 *
 * Reads the `videos` array and `currentIndex` from the feed context and returns
 * the video at the current index, or `null` if the index is out of bounds or
 * the feed is empty.
 *
 * This is a selector hook - it does not trigger any side effects or loading.
 * The actual feed loading is managed by `useFeed()`.
 */
export function useCurrentVideo(): Video | null {
  const { videos, currentIndex } = useFeedContext();
  if (videos.length === 0 || currentIndex < 0 || currentIndex >= videos.length) {
    return null;
  }
  return videos[currentIndex];
}
