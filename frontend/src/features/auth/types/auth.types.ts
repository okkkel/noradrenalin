export interface TokenResponse {
  access_token: string;
  token_type: 'Bearer';
}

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
}

export interface UserVideosResponse {
  videos: import('../../../types').Video[];
  total: number;
}

export interface AuthState {
  accessToken: string | null;
  isAuthenticated: boolean;
  currentUser: UserProfile | null;
}