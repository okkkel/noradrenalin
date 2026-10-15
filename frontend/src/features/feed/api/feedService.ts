import { feedApi } from './feed';
import type { FeedResponse } from '../../../core/types';

export const feedService = {
  /**
   * Loads a batch of videos from the backend.
   * @param cursor Null means the first batch
   * @param limit Number of videos per batch
   */
  async loadBatch(cursor: string | null = null, limit: number = 10): Promise<FeedResponse> {
    const response = await feedApi.fetchBatch({ cursor, limit });
    return response;
  },
};
