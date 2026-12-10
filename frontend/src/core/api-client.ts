import type { ApiResult } from './types';
import { logger } from './logger';
import { config } from '../config';

// Optional direct API origin (VITE_API_URL), sourced from the central config.
// Empty in dev so Vite's proxy handles /api, and in production so nginx does.
const API_BASE = config.api.baseUrl;
const REFRESH_PATH = `${API_BASE}/api/auth/refresh`;
let refreshPromise: Promise<boolean> | null = null;
let onAuthFailure: (() => void) | null = null;

// Access token is kept in memory only (never persisted to localStorage) to
// reduce XSS exposure. Persistence across reloads relies on the HttpOnly
// refresh cookie via a silent refresh on load.
let accessTokenMemory: string | null = null;

/**
 * Registers a callback invoked when the session can no longer be refreshed
 * (i.e. the refresh cookie is missing/expired/revoked). Pass `null` to clear.
 *
 * `AuthContext` uses this to drop its in-memory user; core stays React-free.
 */
export function setAuthFailureHandler(cb: (() => void) | null): void {
  onAuthFailure = cb;
}

/** Retrieves the in-memory access token. */
export function getAccessToken(): string | null {
  return accessTokenMemory;
}

/** Stores or removes the in-memory access token. */
export function setAccessToken(token: string | null): void {
  accessTokenMemory = token;
}

/** Interface for the API client with automatic token refresh. */
export interface ApiClient {
  /** Performs a GET request. */
  get<T>(path: string, options?: RequestInit): Promise<ApiResult<T>>;
  /** Performs a POST request with JSON body. */
  post<T>(path: string, body: unknown, options?: RequestInit): Promise<ApiResult<T>>;
  /** Performs a PUT request. */
  put<T>(path: string, body: BodyInit, options?: RequestInit): Promise<ApiResult<T>>;
  /** Performs a PATCH request with JSON body. */
  patch<T>(path: string, body: unknown, options?: RequestInit): Promise<ApiResult<T>>;
  /** Performs a DELETE request with an optional JSON body. */
  delete<T>(path: string, body?: unknown, options?: RequestInit): Promise<ApiResult<T>>;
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
  async patch<T>(path: string, body: unknown, options?: RequestInit): Promise<ApiResult<T>> {
    return requestWithRefresh<T>(
      path,
      'PATCH',
      options,
      JSON.stringify(body),
      'application/json',
    );
  },
  async delete<T>(path: string, body?: unknown, options?: RequestInit): Promise<ApiResult<T>> {
    const hasBody = body !== undefined;
    return requestWithRefresh<T>(
      path,
      'DELETE',
      options,
      hasBody ? JSON.stringify(body) : undefined,
      hasBody ? 'application/json' : undefined,
    );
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
  const url = `${API_BASE}${path}`;
  let response = await fetch(url, requestOptions(method, options, body, contentType));

  if (response.status === 401 && canRefresh(path) && await refreshAccessToken()) {
    logger.debug('API retry after token refresh', { method, path });
    response = await fetch(url, requestOptions(method, options, body, contentType));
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
export async function refreshAccessToken(): Promise<boolean> {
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
  let response: Response;
  try {
    response = await fetch(REFRESH_PATH, {
      method: 'POST',
      credentials: 'include',
    });
  } catch (error) {
    logger.auth('Token refresh failed', { error });
    return false;
  }

  if (!response.ok) {
    logger.auth('Token refresh failed', { status: response.status });
    notifyAuthFailure();
    return false;
  }

  const tokenResponse = (await response.json()) as { access_token?: string };
  if (!tokenResponse.access_token) {
    logger.auth('Token refresh failed: no access_token in response');
    notifyAuthFailure();
    return false;
  }

  setAccessToken(tokenResponse.access_token);
  logger.auth('Token refresh successful');
  return true;
}

/**
 * Clears the stored access token and notifies the registered auth-failure
 * handler (if any), so UI state can be reset without core importing React.
 */
function notifyAuthFailure(): void {
  setAccessToken(null);
  onAuthFailure?.();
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

  // The backend returns `{ "error": "...", "code": "..." }`. Extract both so
  // callers can show a human-readable message and branch on the stable code
  // instead of rendering the raw JSON body.
  const raw = await response.text();
  const contentType = response.headers.get('content-type') ?? '';
  let code = response.status.toString();
  let message = raw;

  if (raw && contentType.includes('application/json')) {
    try {
      const body = JSON.parse(raw) as { error?: unknown; code?: unknown };
      if (typeof body.error === 'string' && body.error.trim()) {
        message = body.error;
      }
      if (typeof body.code === 'string' && body.code.trim()) {
        code = body.code;
      }
    } catch {
      // Keep the raw text when the body is not valid JSON.
    }
  }

  return {
    ok: false,
    error: {
      code,
      message,
      statusCode: response.status,
    },
  };
}
