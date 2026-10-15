/* eslint-disable react-refresh/only-export-components */
import { createContext, useReducer, useMemo, type ReactNode } from 'react';
import type { Video } from '../../../core/types';
import { feedReducer, initialState, type FeedState } from './feedReducer';

export interface FeedContextValue extends FeedState {
  appendVideos: (videos: Video[]) => void;
  setCurrentIndex: (index: number) => void;
  setLoading: (loading: boolean) => void;
  setFetchingMore: (fetching: boolean) => void;
  setError: (error: string | null) => void;
  setHasMore: (has: boolean) => void;
  reset: () => void;
}

export const FeedContext = createContext<FeedContextValue | null>(null);

/**
 * Central provider for the video feed state.
 */
export function FeedProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(feedReducer, initialState);

  const value = useMemo<FeedContextValue>(() => ({
    ...state,
    appendVideos: (videos: Video[]) => dispatch({ type: 'APPEND_VIDEOS', payload: videos }),
    setCurrentIndex: (index: number) => dispatch({ type: 'SET_CURRENT_INDEX', payload: index }),
    setLoading: (loading: boolean) => dispatch({ type: 'SET_LOADING', payload: loading }),
    setFetchingMore: (fetching: boolean) => dispatch({ type: 'SET_FETCHING_MORE', payload: fetching }),
    setError: (error: string | null) => dispatch({ type: 'SET_ERROR', payload: error }),
    setHasMore: (has: boolean) => dispatch({ type: 'SET_HAS_MORE', payload: has }),
    reset: () => dispatch({ type: 'RESET' }),
  }), [state]);

  return <FeedContext.Provider value={value}>{children}</FeedContext.Provider>;
}

export { useFeedContext } from './useFeedContext';
export { feedReducer, initialState, type FeedState, type FeedAction } from './feedReducer';
