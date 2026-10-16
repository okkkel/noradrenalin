import type { FeedRequest, FeedResponse } from '../../../core/types';
import { apiClient } from '../../../core/api-client';

/** Feed ranking mode; matches the backend `FeedMode` (frozen contract). */
export type FeedMode = 'foryou' | 'following';

/**
 * Feed request including the backend `mode` parameter.
 *
 * `FeedRequest` in `core/types` is frozen (wave 0) and has no `mode` field,
 * so the feature widens it locally instead of touching core.
 */
export interface FeedBatchRequest extends FeedRequest {
  mode?: FeedMode;
}

/** API client for feed-related endpoints. */
export const feedApi = {
  /**
   * Loads a video batch for the feed from the backend.
   *
   * Uses cursor-based pagination. Returns a `FeedResponse` containing
   * an array of videos and an optional `nextCursor` for the next page.
   *
   * @param req - Feed request parameters (cursor, limit, mode).
   * @returns Promise resolving to the feed response.
   * @throws Error if the request fails.
   */
  async fetchBatch(req: FeedBatchRequest): Promise<FeedResponse> {
    const params = new URLSearchParams();
    if (req.cursor) params.set('cursor', req.cursor);
    if (req.limit) params.set('limit', req.limit.toString());
    if (req.mode) params.set('mode', req.mode);
    const queryString = params.toString();
    const path = queryString ? `/api/feed?${queryString}` : '/api/feed';

    const result = await apiClient.get<FeedResponse>(path);
    if (result.ok) {
      return result.data;
    }
    throw new Error(result.error.message || `Feed request failed (${result.error.statusCode})`);
  },
};
