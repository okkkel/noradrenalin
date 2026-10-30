import { apiClient, setAccessToken } from '../../api-client';
import { logger } from '../../logger';
import type { ApiResult } from '../../types';
import type {
  AdminLoginRequest,
  GoogleLoginRequest,
  TokenResponse,
} from '../types/auth.types';
import { TokenResponseSchema } from '../../validation/schemas';

export const authApi = {
  async loginWithAdmin(request: AdminLoginRequest): Promise<ApiResult<TokenResponse>> {
    const result = await apiClient.post<unknown>('/api/auth/admin/login', request);
    return validateTokenResponse(result);
  },

  async loginWithGoogle(request: GoogleLoginRequest): Promise<ApiResult<TokenResponse>> {
    const result = await apiClient.post<unknown>('/api/auth/google', request);
    return validateTokenResponse(result);
  },

  /**
   * Revokes the refresh token server-side (`POST /api/auth/logout`) and clears
   * the local access token. The request is best-effort: the local session is
   * cleared even when the server is unreachable.
   */
  async logout(): Promise<void> {
    setAccessToken(null);
    await apiClient.post<void>('/api/auth/logout', undefined);
  },
};

function validateTokenResponse(result: ApiResult<unknown>): ApiResult<TokenResponse> {
  if (!result.ok) {
    return result as ApiResult<TokenResponse>;
  }

  const parsed = TokenResponseSchema.safeParse(result.data);
  if (!parsed.success) {
    logger.error('AUTH', 'Invalid token response', parsed.error);
    return {
      ok: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Invalid token response from server',
        statusCode: 200,
      },
    };
  }

  const validated: ApiResult<TokenResponse> = { ok: true, data: parsed.data };
  storeToken(validated);
  return validated;
}

function storeToken(result: ApiResult<TokenResponse>): void {
  if (result.ok) {
    setAccessToken(result.data.access_token);
  }
}
