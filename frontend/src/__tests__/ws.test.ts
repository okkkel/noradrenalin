/**
 * Unit tests for the ticket-authenticated reconnecting WebSocket helper.
 *
 * The global `WebSocket` and the API client are replaced with fakes, so the
 * tests run in the default node environment and cover the reconnect/outbox
 * behavior deterministically with fake timers.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { postMock } = vi.hoisted(() => ({ postMock: vi.fn() }));

vi.mock('../api/client', () => ({
  apiClient: { post: postMock },
}));

vi.mock('../utils/logger', () => ({
  logger: {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

import {
  createReconnectingSocket,
  nextBackoffDelay,
  resolveSocketUrl,
  type ReconnectingSocketOptions,
  type SocketStatus,
} from '../core/net/ws';

/** Minimal WebSocket stand-in exposing the state transitions used by the helper. */
class FakeWebSocket {
  static instances: FakeWebSocket[] = [];

  readonly url: string;
  readyState = 0;
  readonly sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.readyState = 3;
    this.onclose?.();
  }

  // ---- test helpers ----

  simulateOpen(): void {
    this.readyState = 1;
    this.onopen?.();
  }

  simulateServerClose(): void {
    this.readyState = 3;
    this.onclose?.();
  }

  simulateMessage(payload: unknown): void {
    const data = typeof payload === 'string' ? payload : JSON.stringify(payload);
    this.onmessage?.({ data });
  }
}

function createSocket(overrides: Partial<ReconnectingSocketOptions> = {}) {
  const statuses: SocketStatus[] = [];
  const frames: unknown[] = [];
  const socket = createReconnectingSocket({
    ticketUrl: '/api/chat/ws-ticket',
    url: 'ws://test/api/chat/ws',
    onFrame: (frame) => frames.push(frame),
    onStatusChange: (status) => statuses.push(status),
    maxDelayMs: 1_000,
    webSocketFactory: (url) => new FakeWebSocket(url) as unknown as WebSocket,
    ...overrides,
  });
  return { socket, statuses, frames };
}

/** Lets the pending ticket request settle (microtasks) under fake timers. */
async function flush(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

describe('nextBackoffDelay', () => {
  it('grows exponentially with ±20% jitter and caps at maxDelayMs', () => {
    for (let i = 0; i < 25; i += 1) {
      const first = nextBackoffDelay(0, 1_000, 15_000);
      expect(first).toBeGreaterThanOrEqual(800);
      expect(first).toBeLessThanOrEqual(1_200);
    }

    // Beyond the cap the base delay stays at maxDelayMs (jitter still applies).
    for (let i = 0; i < 25; i += 1) {
      const capped = nextBackoffDelay(10, 1_000, 15_000);
      expect(capped).toBeGreaterThanOrEqual(12_000);
      expect(capped).toBeLessThanOrEqual(18_000);
    }
  });
});

describe('resolveSocketUrl', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('passes absolute ws(s) URLs through unchanged', () => {
    expect(resolveSocketUrl('wss://example.com/ws')).toBe('wss://example.com/ws');
    expect(resolveSocketUrl('ws://example.com/ws')).toBe('ws://example.com/ws');
  });

  it('resolves relative paths against the current origin', () => {
    vi.stubGlobal('window', { location: { protocol: 'https:', host: 'example.com:8443' } });
    expect(resolveSocketUrl('/api/chat/ws')).toBe('wss://example.com:8443/api/chat/ws');
  });

  it('returns the raw path when no window is available', () => {
    expect(resolveSocketUrl('/api/chat/ws')).toBe('/api/chat/ws');
  });
});

describe('createReconnectingSocket', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeWebSocket.instances.length = 0;
    postMock.mockReset();
    postMock.mockResolvedValue({
      ok: true,
      data: { ticket: 'ticket-1', expiresAt: 1 },
    });
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it('requests a fresh ticket and appends it to the socket URL', async () => {
    const { socket } = createSocket();
    await flush();

    expect(postMock).toHaveBeenCalledWith('/api/chat/ws-ticket', {});
    expect(FakeWebSocket.instances).toHaveLength(1);
    expect(FakeWebSocket.instances[0].url).toBe('ws://test/api/chat/ws?ticket=ticket-1');

    socket.close();
  });

  it('parses frames and flushes queued frames in order after a reconnect', async () => {
    const { socket, statuses, frames } = createSocket();
    await flush();

    const first = FakeWebSocket.instances[0];
    first.simulateOpen();
    expect(socket.getStatus()).toBe('open');
    expect(socket.send({ type: 'ping' })).toBe(true);
    expect(first.sent).toEqual([JSON.stringify({ type: 'ping' })]);

    first.simulateMessage({ type: 'pong' });
    first.simulateMessage('not json');
    expect(frames).toEqual([{ type: 'pong' }]);

    // Connection drops: frames go to the outbox.
    first.simulateServerClose();
    expect(socket.getStatus()).toBe('reconnecting');
    expect(socket.send({ type: 'send', body: 'a' })).toBe(false);
    expect(socket.send({ type: 'send', body: 'b' })).toBe(false);
    expect(socket.outboxSize()).toBe(2);

    // After the backoff a new socket is created and the outbox is flushed.
    await vi.advanceTimersByTimeAsync(1_500);
    expect(FakeWebSocket.instances).toHaveLength(2);
    const second = FakeWebSocket.instances[1];
    second.simulateOpen();
    expect(second.sent).toEqual([
      JSON.stringify({ type: 'send', body: 'a' }),
      JSON.stringify({ type: 'send', body: 'b' }),
    ]);
    expect(socket.outboxSize()).toBe(0);
    expect(statuses).toEqual(['open', 'reconnecting', 'open']);

    socket.close();
  });

  it('does not reconnect after close()', async () => {
    const { socket } = createSocket();
    await flush();

    const first = FakeWebSocket.instances[0];
    first.simulateOpen();
    socket.close();

    expect(socket.getStatus()).toBe('closed');
    expect(first.readyState).toBe(3);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it('keeps retrying when the ticket request fails', async () => {
    postMock.mockResolvedValueOnce({
      ok: false,
      error: { code: '500', message: 'ticket endpoint down', statusCode: 500 },
    });

    const { socket } = createSocket();
    await flush();

    expect(FakeWebSocket.instances).toHaveLength(0);
    expect(socket.getStatus()).toBe('reconnecting');

    await vi.advanceTimersByTimeAsync(1_500);
    expect(postMock).toHaveBeenCalledTimes(2);
    expect(FakeWebSocket.instances).toHaveLength(1);

    socket.close();
  });
});
