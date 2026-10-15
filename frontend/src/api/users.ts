import { apiClient } from './client';
import type { ApiResult } from '../types';
import type { UserProfile } from '../features/auth/types/auth.types';
import type { Video } from '../types';

export const usersApi = {
  /**
   * Fetches the current authenticated user's profile.
   */
  async getMe(): Promise<ApiResult<UserProfile>> {
    return apiClient.get<UserProfile>('/api/users/me');
  },

  /**
   * Fetches a user's public profile by ID.
   */
  async getUser(id: string): Promise<ApiResult<UserProfile>> {
    return apiClient.get<UserProfile>(`/api/users/${id}`);
  },

  /**
   * Fetches the current authenticated user's videos.
   */
  async getMyVideos(): Promise<ApiResult<Video[]>> {
    return apiClient.get<Video[]>('/api/users/me/videos');
  },

  /**
   * Fetches a user's public videos by ID.
   */
  async getUserVideos(id: string): Promise<ApiResult<Video[]>> {
    return apiClient.get<Video[]>(`/api/users/${id}/videos`);
  },
};