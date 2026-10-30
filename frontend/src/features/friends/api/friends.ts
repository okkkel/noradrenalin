import { apiClient } from '../../../core/api-client';
import type { VideoAuthor } from '../../../core/types';

/**
 * Viewer-relative follow state of a profile
 * (`GET /api/users/{id}` → `followStatus`):
 *
 * * `none` — no edge; the viewer does not follow the account.
 * * `following` — the viewer is an approved follower.
 * * `requested` — the viewer has a pending follow request (private account).
 * * `incoming` — the account has a pending follow request towards the viewer.
 */
export type FollowStatus = 'none' | 'following' | 'requested' | 'incoming';

/** Response of `POST/DELETE /api/users/{id}/follow`. */
export interface FollowResponse {
  isFollowing: boolean;
  followersCount: number;
  /** State after the mutation; absent on pre-top-5 servers. */
  followStatus?: FollowStatus;
}

/** Paginated profile-mini list (followers, following, friends). */
export interface UserListResponse {
  users: VideoAuthor[];
  nextCursor: string | null;
}

/** Search result item of `GET /api/users/search` (shape frozen for @-mentions). */
export interface UserSearchItem {
  id: string;
  username: string | null;
  displayName: string;
  avatarUrl: string | null;
}

/** Incoming pending friend request. */
export interface FriendRequestItem {
  user: VideoAuthor;
  createdAt: string;
}

/** Response of `GET /api/friends/requests`. */
export interface FriendRequestsResponse {
  requests: FriendRequestItem[];
}

/** Result of a friendship mutation (request/accept/decline). */
export interface FriendshipStatusResponse {
  userId: string;
  status: string;
}

/** Incoming pending follow request of the current user. */
export interface FollowRequestItem {
  user: VideoAuthor;
  createdAt: string;
}

/** Response of `GET /api/users/me/follow-requests`. */
export interface FollowRequestsResponse {
  requests: FollowRequestItem[];
}

/** Result of an accept/decline mutation on a follow request. */
export interface FollowRequestStatusResponse {
  /** The requester (the other side of the request). */
  userId: string;
  /** `accepted` | `declined` after the mutation. */
  status: string;
}

/** DELETE helper that unwraps `ApiResult` and throws on failure. */
async function deleteJson<T>(path: string): Promise<T> {
  const result = await apiClient.delete<T>(path);
  if (!result.ok) {
    throw new Error(result.error.message || `Request failed (${result.error.statusCode})`);
  }
  return result.data as T;
}

/** GET helper that unwraps `ApiResult` and throws on failure. */
async function getJson<T>(path: string): Promise<T> {
  const result = await apiClient.get<T>(path);
  if (!result.ok) {
    throw new Error(result.error.message || `Request failed (${result.error.statusCode})`);
  }
  return result.data;
}

/** POST helper that unwraps `ApiResult` and throws on failure. */
async function postJson<T>(path: string, body?: unknown): Promise<T> {
  const result = await apiClient.post<T>(path, body);
  if (!result.ok) {
    throw new Error(result.error.message || `Request failed (${result.error.statusCode})`);
  }
  return result.data;
}

/** Builds the `?cursor=` suffix for keyset-paginated lists. */
function cursorQuery(cursor?: string | null): string {
  return cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
}

/** API client for the social graph (follows, friends, user search). */
export const socialApi = {
  /** Follows `userId`; the backend treats repeat calls as idempotent. */
  async follow(userId: string): Promise<FollowResponse> {
    return postJson<FollowResponse>(`/api/users/${encodeURIComponent(userId)}/follow`);
  },

  /** Unfollows `userId` and cancels an open follow request; idempotent. */
  async unfollow(userId: string): Promise<FollowResponse> {
    return deleteJson<FollowResponse>(`/api/users/${encodeURIComponent(userId)}/follow`);
  },

  /** Incoming pending follow requests of the current user (private accounts). */
  async fetchFollowRequests(): Promise<FollowRequestsResponse> {
    return getJson<FollowRequestsResponse>('/api/users/me/follow-requests');
  },

  /** Accepts an incoming follow request; `userId` is the requester. */
  async acceptFollowRequest(userId: string): Promise<FollowRequestStatusResponse> {
    return postJson<FollowRequestStatusResponse>(
      `/api/users/me/follow-requests/${encodeURIComponent(userId)}/accept`
    );
  },

  /** Declines an incoming follow request; `userId` is the requester. */
  async declineFollowRequest(userId: string): Promise<FollowRequestStatusResponse> {
    return postJson<FollowRequestStatusResponse>(
      `/api/users/me/follow-requests/${encodeURIComponent(userId)}/decline`
    );
  },

  /** Followers of `userId` (keyset paginated). */
  async fetchFollowers(userId: string, cursor?: string | null): Promise<UserListResponse> {
    return getJson<UserListResponse>(
      `/api/users/${encodeURIComponent(userId)}/followers${cursorQuery(cursor)}`
    );
  },

  /** Users `userId` follows (keyset paginated). */
  async fetchFollowing(userId: string, cursor?: string | null): Promise<UserListResponse> {
    return getJson<UserListResponse>(
      `/api/users/${encodeURIComponent(userId)}/following${cursorQuery(cursor)}`
    );
  },

  /** Searches users by name/handle; the server requires at least 2 characters. */
  async searchUsers(query: string, limit = 20): Promise<UserSearchItem[]> {
    const params = new URLSearchParams({ q: query, limit: String(limit) });
    return getJson<UserSearchItem[]>(`/api/users/search?${params.toString()}`);
  },

  /** Accepted friends of the current user. */
  async fetchFriends(): Promise<UserListResponse> {
    return getJson<UserListResponse>('/api/friends');
  },

  /** Incoming pending friend requests of the current user. */
  async fetchFriendRequests(): Promise<FriendRequestsResponse> {
    return getJson<FriendRequestsResponse>('/api/friends/requests');
  },

  /** Sends a friend request; idempotent server-side. */
  async sendFriendRequest(userId: string): Promise<FriendshipStatusResponse> {
    return postJson<FriendshipStatusResponse>('/api/friends/requests', { userId });
  },

  /** Accepts an incoming request; `userId` is the requester's user id. */
  async acceptFriendRequest(userId: string): Promise<FriendshipStatusResponse> {
    return postJson<FriendshipStatusResponse>(
      `/api/friends/requests/${encodeURIComponent(userId)}/accept`
    );
  },

  /** Declines an incoming request; `userId` is the requester's user id. */
  async declineFriendRequest(userId: string): Promise<FriendshipStatusResponse> {
    return postJson<FriendshipStatusResponse>(
      `/api/friends/requests/${encodeURIComponent(userId)}/decline`
    );
  },
};
