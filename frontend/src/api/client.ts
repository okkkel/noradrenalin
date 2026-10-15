import type { ApiResult } from '../types';
import { logger } from '../utils/logger';

const ACCESS_TOKEN_KEY = 'swipe.access_token';
const REFRESH_PATH = '/api/auth/refresh';
let refreshPromise: Promise<boolean> | null = null;

/** Retrieves the stored access token from localStorage. */
export function getAccessToken(): string | null {
  return window.localStorage.getItem(ACCESS_TOKEN_KEY);
}

/** Stores or removes the access token in localStorage. */
export function setAccessToken(token: string | null): void {
  if (token) {
    window.localStorage.setItem(ACCESS_TOKEN_KEY, token);
  } else {
    window.localStorage.removeItem(ACCESS_TOKEN_KEY);
  }
}

/** Interface for the API client with automatic token refresh. */
export interface ApiClient {
  /** Performs a GET request. */
  get<T>(path: string, options?: RequestInit): Promise<ApiResult<T>>;
  /** Performs a POST request with JSON body. */
  post<T>(path: string, body: unknown, options?: RequestInit): Promise<ApiResult<T>>;
  /** Performs a PUT request. */
  put<T>(path: string, body: BodyInit, options?: RequestInit): Promise<ApiResult<T>>;
}

/** Main API client with automatic access token refresh on 401 responses. */
export const apiClient: ApiClient = {
  async get<T>(path: string, options?: RequestInit): Promise<ApiResult<T>> {
    return requestWithRefresh<T>(path, 'GET', options);
  },
  async post<T>(path: string, body: unknown, options?: RequestInit): Promise<ApiResult<T>> {
    return requestWithRefresh<T>(
      path,
      'POST',
      options,
      JSON.stringify(body),
      'application/json',
    );
  },
  async put<T>(path: string, body: BodyInit, options?: RequestInit): Promise<ApiResult<T>> {
    return requestWithRefresh<T>(path, 'PUT', options, body);
  },
};

/**
 * Executes a request with automatic access token refresh on 401.
 *
 * If a 401 is received and the path is not an auth endpoint, attempts to
 * refresh the access token via the refresh endpoint (using the HttpOnly
 * refresh cookie). On successful refresh, retries the original request once.
 */
async function requestWithRefresh<T>(
  path: string,
  method: string,
  options?: RequestInit,
  body?: BodyInit,
  contentType?: string,
): Promise<ApiResult<T>> {
  logger.debug('API request', { method, path });
  let response = await fetch(path, requestOptions(method, options, body, contentType));

  if (response.status === 401 && canRefresh(path) && await refreshAccessToken()) {
    logger.debug('API retry after token refresh', { method, path });
    response = await fetch(path, requestOptions(method, options, body, contentType));
  }

  const result = await parseResponse<T>(response);
  logger.api(method, path, response.status, result.ok ? undefined : result.error);
  return result;
}

/** Determines if a request path is eligible for token refresh. */
function canRefresh(path: string): boolean {
  return path !== REFRESH_PATH && !path.startsWith('/api/auth/');
}

/**
 * Refreshes the access token using the refresh cookie.
 *
 * Uses a promise cache to prevent multiple simultaneous refresh attempts.
 * Returns true if refresh succeeded, false otherwise.
 */
async function refreshAccessToken(): Promise<boolean> {
  if (!refreshPromise) {
    refreshPromise = performRefresh().finally(() => {
      refreshPromise = null;
    });
  }
  return refreshPromise;
}

/** Performs the actual token refresh request. */
async function performRefresh(): Promise<boolean> {
  logger.auth('Attempting token refresh');
  const response = await fetch(REFRESH_PATH, {
    method: 'POST',
    credentials: 'include',
  });

  if (!response.ok) {
    logger.auth('Token refresh failed', { status: response.status });
    setAccessToken(null);
    return false;
  }

  const tokenResponse = (await response.json()) as { access_token?: string };
  if (!tokenResponse.access_token) {
    logger.auth('Token refresh failed: no access_token in response');
    setAccessToken(null);
    return false;
  }

  setAccessToken(tokenResponse.access_token);
  logger.auth('Token refresh successful');
  return true;
}

/** Builds request options with auth headers and credentials. */
function requestOptions(
  method: string,
  options?: RequestInit,
  body?: BodyInit,
  contentType?: string,
): RequestInit {
  const headers = new Headers(options?.headers);
  const accessToken = getAccessToken();

  if (contentType && !headers.has('Content-Type')) {
    headers.set('Content-Type', contentType);
  }
  if (accessToken && !headers.has('Authorization')) {
    headers.set('Authorization', 'Bearer ' + accessToken);
  }

  return {
    ...options,
    method,
    headers,
    credentials: options?.credentials ?? 'include',
    ...(body === undefined ? {} : { body }),
  };
}

/** Parses HTTP response into typed ApiResult. */
async function parseResponse<T>(response: Response): Promise<ApiResult<T>> {
  if (response.ok) {
    const contentType = response.headers.get('content-type') ?? '';
    if (!contentType.includes('application/json') || response.status === 204) {
      return { ok: true, data: undefined as T };
    }
    return { ok: true, data: (await response.json()) as T };
  }
  const message = await response.text();
  return {
    ok: false,
    error: {
      code: response.status.toString(),
      message,
      statusCode: response.status,
    },
  };
}
