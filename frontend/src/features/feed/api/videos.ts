import { apiClient } from '../../../core/api-client';
import type { Video } from '../../../core/types';
import type { InteractionStats } from '../../interactions/components/InteractionRail';

/** Stats payload of `GET /api/videos/{id}/stats` (agent B). */
export interface VideoStatsResponse extends InteractionStats {
  viewCount: number;
}

/**
 * Feature-local video endpoints.
 *
 * `GET /api/videos/{id}` and `GET /api/videos/{id}/stats` are delivered by
 * agent B in this wave. Until that branch is merged both calls fail with 404
 * and callers fall back to the counters of the feed response.
 */
export const videoApi = {
  /** Loads a single video (public, supports deep links to `/video/:id`). */
  async getById(id: string): Promise<Video> {
    const result = await apiClient.get<Video>(`/api/videos/${encodeURIComponent(id)}`);
    if (!result.ok) {
      throw new Error(result.error.message || `Video request failed (${result.error.statusCode})`);
    }
    return result.data;
  },

  /** Loads the interaction stats for one video. */
  async getStats(id: string): Promise<VideoStatsResponse> {
    const result = await apiClient.get<VideoStatsResponse>(
      `/api/videos/${encodeURIComponent(id)}/stats`
    );
    if (!result.ok) {
      throw new Error(result.error.message || `Stats request failed (${result.error.statusCode})`);
    }
    return result.data;
  },
};
