import { feedApi, type FeedMode } from './feed';
import type { FeedResponse } from '../../../core/types';
import { FEED_BATCH_SIZE } from '../../../constants/feed';

export const feedService = {
  /**
   * Loads a batch of videos from the backend.
   * @param cursor Null means the first batch
   * @param limit Number of videos per batch
   * @param mode Ranking mode (`foryou` score feed or `following` filter)
   */
  async loadBatch(
    cursor: string | null = null,
    limit: number = FEED_BATCH_SIZE,
    mode: FeedMode = 'foryou'
  ): Promise<FeedResponse> {
    const response = await feedApi.fetchBatch({ cursor, limit, mode });
    return response;
  },
};
