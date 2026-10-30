import { apiClient } from '../../../core/api-client';
import type { ApiResult } from '../../../core/types';

/**
 * Feature-local save endpoints (`POST`/`DELETE /api/videos/{id}/save`).
 *
 * `features/interactions/api.ts` is out of this agent's ownership scope, so
 * the delete helper mirrors its behaviour (Bearer token, one refresh retry on
 * 401) in a small dedicated module for the rail's save toggle.
 */

/** Response of `POST/DELETE /api/videos/{id}/save` (idempotent). */
export interface SaveResponse {
  saved: boolean;
  /**
   * Total number of saves, when the backend delivers it (camelCase, integer).
   * Optional: the rail keeps its optimistic counter when the field is absent.
   */
  savesCount?: number;
}

/** API client for the bookmark/save endpoints (all JWT-protected). */
export const saveApi = {
  /** Saves a video (idempotent). */
  async save(videoId: string): Promise<ApiResult<SaveResponse>> {
    return apiClient.post<SaveResponse>(`/api/videos/${encodeURIComponent(videoId)}/save`, {});
  },

  /** Removes the viewer's save (idempotent). */
  async unsave(videoId: string): Promise<ApiResult<SaveResponse>> {
    return apiClient.delete<SaveResponse>(`/api/videos/${encodeURIComponent(videoId)}/save`);
  },
};