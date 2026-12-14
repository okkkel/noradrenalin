export type { TokenResponse } from '../../validation/schemas';
export interface AdminLoginRequest {
  email: string;
  password: string;
}

export interface GoogleLoginRequest {
  id_token: string;
}

export interface UserProfile {
  id: string;
  username: string | null;
  displayName: string;
  email: string | null;
  avatarUrl: string | null;
  createdAt: string;
  videosCount: number;
  followersCount: number;
  followingCount: number;
  bio: string | null;
  /** Owner-only admin flag from `/api/users/me`; false/absent for others. */
  isAdmin?: boolean;
}

export interface UserVideosResponse {
  videos: import('../../types').Video[];
  total: number;
}

export interface AuthState {
  accessToken: string | null;
  isAuthenticated: boolean;
  currentUser: UserProfile | null;
}