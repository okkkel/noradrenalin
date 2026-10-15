import type { Video } from '../types';
import { apiClient } from './client';

export const contentApi = {
  async discover(): Promise<Video[]> {
    const result = await apiClient.get<Video[]>('/api/feed/discover');
    if (!result.ok) throw new Error(result.error.message || 'Failed to load discover feed');
    return result.data;
  },
};
