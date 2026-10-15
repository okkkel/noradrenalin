import type { FeedRequest, FeedResponse } from '../../../core/types';
import { apiClient } from '../../../core/api-client';

/** API client for feed-related endpoints. */
export const feedApi = {
  /**
   * Loads a video batch for the feed from the backend.
   *
   * Uses cursor-based pagination. Returns a `FeedResponse` containing
   * an array of videos and an optional `nextCursor` for the next page.
   *
   * @param req - Feed request parameters (cursor, limit).
   * @returns Promise resolving to the feed response.
   * @throws Error if the request fails.
   */
  async fetchBatch(req: FeedRequest): Promise<FeedResponse> {
    const params = new URLSearchParams();
    if (req.cursor) params.set('cursor', req.cursor);
    if (req.limit) params.set('limit', req.limit.toString());
    const queryString = params.toString();
    const path = queryString ? `/api/feed?${queryString}` : '/api/feed';

    const result = await apiClient.get<FeedResponse>(path);
    if (result.ok) {
      return result.data;
    }
    throw new Error(result.error.message || `Feed request failed (${result.error.statusCode})`);
  },
};
