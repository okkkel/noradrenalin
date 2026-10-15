/**
 * Unit tests for the ticket-authenticated SSE helper.
 *
 * `EventSource` and the API client are replaced with fakes so the tests run in
 * the default node environment.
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

import { openSseWithTicket } from '../core/net/sse';

/** Minimal EventSource stand-in with manual event delivery. */
class FakeEventSource {
  static instances: FakeEventSource[] = [];

  readonly url: string;
  readonly listeners = new Map<string, Array<(event: MessageEvent) => void>>();
  onopen: ((event: Event) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  closeCalls = 0;

  constructor(url: string) {
    this.url = url;
    FakeEventSource.instances.push(this);
  }

  addEventListener(type: string, listener: (event: MessageEvent) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  close(): void {
    this.closeCalls += 1;
  }

  // ---- test helpers ----

  emit(type: string, data: string): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener({ data } as MessageEvent);
    }
  }
}

function fakeFactory(url: string): EventSource {
  return new FakeEventSource(url) as unknown as EventSource;
}

describe('openSseWithTicket', () => {
  beforeEach(() => {
    FakeEventSource.instances.length = 0;
    postMock.mockReset();
    postMock.mockResolvedValue({
      ok: true,
      data: { ticket: 'abc 123', expiresAt: 1 },
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('throws when the ticket request fails and opens no stream', async () => {
    postMock.mockResolvedValueOnce({
      ok: false,
      error: { code: '500', message: 'ticket down', statusCode: 500 },
    });

    await expect(
      openSseWithTicket('/api/uploads/x/event-ticket', '/api/uploads/x/events', {
        onMessage: vi.fn(),
      }),
    ).rejects.toThrow('ticket down');
    expect(FakeEventSource.instances).toHaveLength(0);
  });

  it('opens the stream with the encoded ticket and dispatches status events', async () => {
    const events: MessageEvent[] = [];
    const onOpen = vi.fn();

    const connection = await openSseWithTicket('/ticket', '/events', {
      onMessage: (event) => events.push(event),
      onOpen,
      eventSourceFactory: fakeFactory,
    });

    expect(postMock).toHaveBeenCalledWith('/ticket', {});
    const source = FakeEventSource.instances[0];
    expect(source.url).toBe('/events?ticket=abc%20123');

    source.onopen?.(new Event('open'));
    expect(onOpen).toHaveBeenCalledTimes(1);

    source.emit('status', '{"status":"processing"}');
    expect(events).toHaveLength(1);
    expect(events[0].data).toBe('{"status":"processing"}');

    connection.close();
    expect(source.closeCalls).toBe(1);
  });

  it('listens to a custom event name when configured', async () => {
    const onMessage = vi.fn();
    await openSseWithTicket('/ticket', '/events', {
      onMessage,
      eventName: 'progress',
      eventSourceFactory: fakeFactory,
    });

    const source = FakeEventSource.instances[0];
    source.emit('status', 'ignored');
    expect(onMessage).not.toHaveBeenCalled();

    source.emit('progress', 'p1');
    expect(onMessage).toHaveBeenCalledTimes(1);
  });

  it('forwards transport errors to onError', async () => {
    const onError = vi.fn();
    await openSseWithTicket('/ticket', '/events', {
      onMessage: vi.fn(),
      onError,
      eventSourceFactory: fakeFactory,
    });

    FakeEventSource.instances[0].onerror?.(new Event('error'));
    expect(onError).toHaveBeenCalledTimes(1);
  });
});
