import type { FeedResponse } from '../../../core/types';
import { apiClient } from '../../../core/api-client';

/** One trending tag with aggregate metadata (`GET /api/feed/discover/trends`). */
export interface TrendItem {
  tag: string;
  videoCount: number;
  viewCount: number;
}

/** Response of `GET /api/feed/discover/trends`. */
export interface TrendsResponse {
  trends: TrendItem[];
}

const DEFAULT_PAGE_SIZE = 20;

/** Builds the `?…` suffix of a query string. */
function querySuffix(params: URLSearchParams): string {
  const query = params.toString();
  return query ? `?${query}` : '';
}

/** Loads a `FeedResponse` and throws on failure. */
async function getFeedResponse(path: string): Promise<FeedResponse> {
  const result = await apiClient.get<FeedResponse>(path);
  if (!result.ok) {
    throw new Error(result.error.message || `Discover request failed (${result.error.statusCode})`);
  }
  return result.data;
}

/** API client for the discover endpoints (server-side search and trends). */
export const contentApi = {
  /** Default discover grid: first page of the score-ranked feed. */
  async browse(cursor?: string | null, limit = DEFAULT_PAGE_SIZE): Promise<FeedResponse> {
    const params = new URLSearchParams({ mode: 'foryou', limit: String(limit) });
    if (cursor) params.set('cursor', cursor);
    return getFeedResponse(`/api/feed${querySuffix(params)}`);
  },

  /** Server-side search across title, description and tags. */
  async search(query: string, cursor?: string | null, limit = DEFAULT_PAGE_SIZE): Promise<FeedResponse> {
    const params = new URLSearchParams({ q: query, limit: String(limit) });
    if (cursor) params.set('cursor', cursor);
    return getFeedResponse(`/api/feed/discover/search${querySuffix(params)}`);
  },

  /** Top trending tags of the given window (default `24h`). */
  async trends(window = '24h'): Promise<TrendsResponse> {
    const params = new URLSearchParams({ window });
    const result = await apiClient.get<TrendsResponse>(`/api/feed/discover/trends${querySuffix(params)}`);
    if (!result.ok) {
      throw new Error(result.error.message || `Trends request failed (${result.error.statusCode})`);
    }
    return result.data;
  },
};
