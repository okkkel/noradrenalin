import { describe, it, expect } from 'vitest';
import { feedReducer, initialState, type FeedState } from './feedReducer';
import { MAX_FEED_VIDEOS_IN_MEMORY } from '../../../constants/feed';
import type { Video } from '../../../core/types';

function createMockVideo(id: string): Video {
  return {
    id,
    title: `Video ${id}`,
    description: null,
    tags: [],
    durationSeconds: 15,
    thumbnailUrl: null,
    streamUrl: `/stream/${id}.m3u8`,
    shareUrl: `/share/${id}`,
    author: {
      id: 'author-1',
      username: 'user1',
      displayName: 'User One',
      avatarUrl: null,
    },
    createdAt: '2026-10-01T00:00:00Z',
    status: 'ready',
  };
}

describe('feedReducer', () => {
  it('should append new upload and ignore duplicate IDs', () => {
    const video1 = createMockVideo('v1');
    const video2 = createMockVideo('v2');

    const state1 = feedReducer(initialState, {
      type: 'APPEND_VIDEOS',
      payload: [video1, video2],
    });

    expect(state1.videos).toHaveLength(2);
    expect(state1.videos.map((v) => v.id)).toEqual(['v1', 'v2']);

    // Append again with v2 (duplicate) and v3 (new)
    const video3 = createMockVideo('v3');
    const state2 = feedReducer(state1, {
      type: 'APPEND_VIDEOS',
      payload: [video2, video3],
    });

    expect(state2.videos).toHaveLength(3);
    expect(state2.videos.map((v) => v.id)).toEqual(['v1', 'v2', 'v3']);
  });

  it('should trim oldest upload when exceeding MAX_FEED_VIDEOS_IN_MEMORY and adjust currentIndex', () => {
    // Generate 45 initial upload
    const initialBatch = Array.from({ length: 45 }, (_, i) => createMockVideo(`v-${i}`));
    let state: FeedState = feedReducer(initialState, {
      type: 'APPEND_VIDEOS',
      payload: initialBatch,
    });

    // Set current index to 20
    state = feedReducer(state, { type: 'SET_CURRENT_INDEX', payload: 20 });
    expect(state.currentIndex).toBe(20);

    // Append 15 more upload -> total 60 (exceeds MAX_FEED_VIDEOS_IN_MEMORY = 50 by 10)
    const secondBatch = Array.from({ length: 15 }, (_, i) => createMockVideo(`v-new-${i}`));
    state = feedReducer(state, {
      type: 'APPEND_VIDEOS',
      payload: secondBatch,
    });

    expect(state.videos).toHaveLength(MAX_FEED_VIDEOS_IN_MEMORY);
    // The oldest 10 uploads (v-0 .. v-9) should have been dropped.
    expect(state.videos[0].id).toBe('v-10');
    expect(state.videos[state.videos.length - 1].id).toBe('v-new-14');

    // Index was 20, dropped 10 -> new index should be 10
    expect(state.currentIndex).toBe(10);
  });

  it('should clamp currentIndex within valid bounds', () => {
    const videos = [createMockVideo('v1'), createMockVideo('v2')];
    let state: FeedState = feedReducer(initialState, {
      type: 'APPEND_VIDEOS',
      payload: videos,
    });

    // Try setting negative index -> clamped to 0
    state = feedReducer(state, { type: 'SET_CURRENT_INDEX', payload: -5 });
    expect(state.currentIndex).toBe(0);

    // Setting an out-of-bounds high index should clamp to length - 1 (1).
    state = feedReducer(state, { type: 'SET_CURRENT_INDEX', payload: 99 });
    expect(state.currentIndex).toBe(1);
  });

  it('should reset state on RESET action', () => {
    let state = feedReducer(initialState, {
      type: 'APPEND_VIDEOS',
      payload: [createMockVideo('v1')],
    });
    state = feedReducer(state, { type: 'SET_ERROR', payload: 'Something went wrong' });
    expect(state.videos).toHaveLength(1);
    expect(state.error).toBe('Something went wrong');

    const resetState = feedReducer(state, { type: 'RESET' });
    expect(resetState).toEqual(initialState);
  });
});
