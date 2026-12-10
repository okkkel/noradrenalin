// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  apiClient,
  getAccessToken,
  refreshAccessToken,
  setAccessToken,
  setAuthFailureHandler,
} from './api-client';

const fetchMock = vi.fn<typeof fetch>();
vi.stubGlobal('fetch', fetchMock);

vi.mock('./logger', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    auth: vi.fn(),
    api: vi.fn(),
  },
}));

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function emptyResponse(status: number): Response {
  return new Response(null, { status });
}

function textResponse(body: string, status: number): Response {
  return new Response(body, { status, headers: { 'content-type': 'text/plain' } });
}

describe('api-client token helpers', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    setAccessToken(null);
    setAuthFailureHandler(null);
  });

  it('getAccessToken returns null initially', () => {
    expect(getAccessToken()).toBeNull();
  });

  it('setAccessToken stores a token retrievable via getAccessToken', () => {
    setAccessToken('abc');
    expect(getAccessToken()).toBe('abc');
  });

  it('setAccessToken(null) clears the token', () => {
    setAccessToken('abc');
    setAccessToken(null);
    expect(getAccessToken()).toBeNull();
  });
});

describe('api-client request', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    setAccessToken(null);
    setAuthFailureHandler(null);
  });

  afterEach(() => {
    setAccessToken(null);
    setAuthFailureHandler(null);
  });

  it('calls fetch with the Authorization header when a token is set', async () => {
    setAccessToken('tok-1');
    fetchMock.mockResolvedValue(jsonResponse({ ok: true }));

    const result = await apiClient.get<{ ok: boolean }>('/api/things');

    expect(result.ok).toBe(true);
    expect((result as { ok: true; data: unknown }).data).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, options] = fetchMock.mock.calls[0];
    expect(String(url)).toBe('/api/things');
    const headers = new Headers((options as RequestInit).headers);
    expect(headers.get('Authorization')).toBe('Bearer tok-1');
    expect((options as RequestInit).credentials).toBe('include');
  });

  it('omits Authorization header when no token is set', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ ok: true }));

    await apiClient.get('/api/things');

    const [, options] = fetchMock.mock.calls[0];
    const headers = new Headers((options as RequestInit).headers);
    expect(headers.get('Authorization')).toBeNull();
  });

  it('sets Content-Type for JSON bodies on post', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ id: 1 }));
    await apiClient.post('/api/things', { name: 'x' });

    const [, options] = fetchMock.mock.calls[0];
    const headers = new Headers((options as RequestInit).headers);
    expect(headers.get('Content-Type')).toBe('application/json');
    expect((options as RequestInit).body).toBe(JSON.stringify({ name: 'x' }));
    expect((options as RequestInit).method).toBe('POST');
  });

  it('returns error result on non-ok response', async () => {
    fetchMock.mockResolvedValue(textResponse('boom', 400));
    const result = await apiClient.get('/api/things');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.statusCode).toBe(400);
      expect(result.error.message).toBe('boom');
    }
  });

  it('extracts the stable code and message from a JSON error body', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(
        { error: 'storage quota of 7000 MB is exhausted', code: 'insufficient_storage' },
        507,
      ),
    );

    const result = await apiClient.post('/api/videos/upload/initiate', {});

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.statusCode).toBe(507);
      expect(result.error.code).toBe('insufficient_storage');
      expect(result.error.message).toBe('storage quota of 7000 MB is exhausted');
    }
  });

  it('keeps the raw text for non-JSON error bodies', async () => {
    fetchMock.mockResolvedValue(textResponse('Bad Gateway', 502));

    const result = await apiClient.get('/api/things');

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('502');
      expect(result.error.message).toBe('Bad Gateway');
    }
  });

  it('returns undefined data on 204', async () => {
    fetchMock.mockResolvedValue(emptyResponse(204));
    const result = await apiClient.delete('/api/things/1');
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data).toBeUndefined();
  });
});

describe('api-client 401 refresh flow', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    setAccessToken('old-token');
    setAuthFailureHandler(null);
  });

  afterEach(() => {
    setAccessToken(null);
    setAuthFailureHandler(null);
  });

  it('on 401 refreshes token and retries the original request', async () => {
    fetchMock
      .mockResolvedValueOnce(textResponse('unauthorized', 401))
      .mockResolvedValueOnce(jsonResponse({ access_token: 'new-token' }))
      .mockResolvedValueOnce(jsonResponse({ ok: true }));

    const result = await apiClient.get<{ ok: boolean }>('/api/things');

    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data).toEqual({ ok: true });
    expect(getAccessToken()).toBe('new-token');
    expect(fetchMock).toHaveBeenCalledTimes(3);
    // second call is refresh endpoint
    expect(String(fetchMock.mock.calls[1][0])).toBe('/api/auth/refresh');
    // retry uses new token
    const retryHeaders = new Headers((fetchMock.mock.calls[2][1] as RequestInit).headers);
    expect(retryHeaders.get('Authorization')).toBe('Bearer new-token');
  });

  it('on refresh failure calls onAuthFailure and does not retry', async () => {
    const onAuthFailure = vi.fn();
    setAuthFailureHandler(onAuthFailure);

    fetchMock
      .mockResolvedValueOnce(textResponse('unauthorized', 401))
      .mockResolvedValueOnce(textResponse('nope', 401));

    const result = await apiClient.get('/api/things');

    expect(result.ok).toBe(false);
    expect(getAccessToken()).toBeNull();
    expect(onAuthFailure).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('on refresh returning no access_token calls onAuthFailure', async () => {
    const onAuthFailure = vi.fn();
    setAuthFailureHandler(onAuthFailure);

    fetchMock
      .mockResolvedValueOnce(textResponse('unauthorized', 401))
      .mockResolvedValueOnce(jsonResponse({}));

    const result = await apiClient.get('/api/things');

    expect(result.ok).toBe(false);
    expect(getAccessToken()).toBeNull();
    expect(onAuthFailure).toHaveBeenCalledTimes(1);
  });

  it('does not attempt refresh for auth endpoints', async () => {
    fetchMock.mockResolvedValueOnce(textResponse('unauthorized', 401));

    const result = await apiClient.post('/api/auth/login', { email: 'a', password: 'b' });

    expect(result.ok).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('refreshAccessToken caches concurrent calls', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ access_token: 'cached-token' }));

    const [a, b] = await Promise.all([refreshAccessToken(), refreshAccessToken()]);
    expect(a).toBe(true);
    expect(b).toBe(true);
    // only one refresh request despite two callers
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(getAccessToken()).toBe('cached-token');
  });
});
