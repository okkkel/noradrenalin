import { apiClient } from '../../core/api-client';
import type { ApiResult } from '../../core/types';
import type {
  ReactionResponse,
  ShareResponse,
  VideoStatsResponse,
  ViewCountResponse,
} from './types';

/** API client for the interactions endpoints (all JWT-protected). */
export const interactionsApi = {
  /** Records a like (idempotent; clears a dislike server-side). */
  async like(videoId: string): Promise<ApiResult<ReactionResponse>> {
    return apiClient.post<ReactionResponse>(`/api/videos/${videoId}/like`, {});
  },

  /** Removes the viewer's like (idempotent). */
  async unlike(videoId: string): Promise<ApiResult<ReactionResponse>> {
    return apiClient.delete<ReactionResponse>(`/api/videos/${videoId}/like`);
  },

  /** Records a dislike (idempotent; clears a like server-side). */
  async dislike(videoId: string): Promise<ApiResult<ReactionResponse>> {
    return apiClient.post<ReactionResponse>(`/api/videos/${videoId}/dislike`, {});
  },

  /** Removes the viewer's dislike (idempotent). */
  async undislike(videoId: string): Promise<ApiResult<ReactionResponse>> {
    return apiClient.delete<ReactionResponse>(`/api/videos/${videoId}/dislike`);
  },

  /** Records a share and returns the new count plus the share URL. */
  async share(videoId: string): Promise<ApiResult<ShareResponse>> {
    return apiClient.post<ShareResponse>(`/api/videos/${videoId}/share`, {});
  },

  /** Registers a view (server-side dedup window; safe to call per session). */
  async registerView(videoId: string): Promise<ApiResult<ViewCountResponse>> {
    return apiClient.post<ViewCountResponse>(`/api/videos/${videoId}/view`, {});
  },

  /** Loads the full interaction snapshot for the current viewer. */
  async getStats(videoId: string): Promise<ApiResult<VideoStatsResponse>> {
    return apiClient.get<VideoStatsResponse>(`/api/videos/${videoId}/stats`);
  },
};
