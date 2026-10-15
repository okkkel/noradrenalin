import { apiClient, setAccessToken } from '../../../api/client';
import type { ApiResult } from '../../../types';
import type {
  AdminLoginRequest,
  GoogleLoginRequest,
  TokenResponse,
} from '../types/auth.types';

export const authApi = {
  async loginWithAdmin(request: AdminLoginRequest): Promise<ApiResult<TokenResponse>> {
    const result = await apiClient.post<TokenResponse>('/api/auth/admin/login', request);
    storeToken(result);
    return result;
  },

  async loginWithGoogle(request: GoogleLoginRequest): Promise<ApiResult<TokenResponse>> {
    const result = await apiClient.post<TokenResponse>('/api/auth/google', request);
    storeToken(result);
    return result;
  },

  logout(): void {
    setAccessToken(null);
  },
};

function storeToken(result: ApiResult<TokenResponse>): void {
  if (result.ok) {
    setAccessToken(result.data.access_token);
  }
}