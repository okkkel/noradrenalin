import type { Video } from '../../../core/types';
import { MAX_FEED_VIDEOS_IN_MEMORY } from '../../../constants/feed';

export interface FeedState {
  videos: Video[];
  currentIndex: number;
  isLoading: boolean;
  isFetchingMore: boolean;
  error: string | null;
  hasMore: boolean;
}

export type FeedAction =
  | { type: 'APPEND_VIDEOS'; payload: Video[] }
  | { type: 'SET_CURRENT_INDEX'; payload: number }
  | { type: 'SET_LOADING'; payload: boolean }
  | { type: 'SET_FETCHING_MORE'; payload: boolean }
  | { type: 'SET_ERROR'; payload: string | null }
  | { type: 'SET_HAS_MORE'; payload: boolean }
  | { type: 'RESET' };

export const initialState: FeedState = {
  videos: [],
  currentIndex: 0,
  isLoading: false,
  isFetchingMore: false,
  error: null,
  hasMore: true,
};

/**
 * Pure reducer function for the feed state.
 * Filters duplicates by video ID and removes the oldest videos when
 * MAX_FEED_VIDEOS_IN_MEMORY is exceeded.
 */
export function feedReducer(state: FeedState, action: FeedAction): FeedState {
  switch (action.type) {
    case 'APPEND_VIDEOS': {
      const existingIds = new Set(state.videos.map((v) => v.id));
      const freshVideos = action.payload.filter((v) => !existingIds.has(v.id));

      if (freshVideos.length === 0) {
        return state;
      }

      const combined = [...state.videos, ...freshVideos];

      if (combined.length > MAX_FEED_VIDEOS_IN_MEMORY) {
        const overflow = combined.length - MAX_FEED_VIDEOS_IN_MEMORY;
        const trimmedVideos = combined.slice(overflow);
        const adjustedIndex = Math.max(0, state.currentIndex - overflow);

        return {
          ...state,
          videos: trimmedVideos,
          currentIndex: adjustedIndex,
        };
      }

      return {
        ...state,
        videos: combined,
      };
    }

    case 'SET_CURRENT_INDEX': {
      const maxIndex = Math.max(0, state.videos.length - 1);
      const clampedIndex = Math.max(0, Math.min(action.payload, maxIndex));
      return {
        ...state,
        currentIndex: clampedIndex,
      };
    }

    case 'SET_LOADING':
      return {
        ...state,
        isLoading: action.payload,
      };

    case 'SET_FETCHING_MORE':
      return {
        ...state,
        isFetchingMore: action.payload,
      };

    case 'SET_ERROR':
      return {
        ...state,
        error: action.payload,
      };

    case 'SET_HAS_MORE':
      return {
        ...state,
        hasMore: action.payload,
      };

    case 'RESET':
      return initialState;

    default:
      return state;
  }
}
