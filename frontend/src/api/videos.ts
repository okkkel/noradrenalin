import type { Video } from '../core/types';
import { apiClient } from '../core/api-client';

export const videosApi = {
  /**
   * Loads a single video by ID.
   */
  async getById(id: string): Promise<Video | null> {
    const result = await apiClient.get<Video>(`/api/videos/${id}`);
    if (result.ok) {
      return result.data;
    }
    return null;
  },
};
