/**
 * Ticket-authenticated reconnecting WebSocket helper.
 *
 * Browser `WebSocket` cannot send an `Authorization` header, so every connect
 * (including reconnects) first requests a short-lived **single-use** ticket via
 * `ticketUrl` and appends it to the socket URL as a query parameter. Frames
 * passed to `send` while the socket is down are queued in an in-memory outbox
 * (bounded) and flushed in order after the next successful connect. Reconnects
 * use exponential backoff with jitter. Tickets are never logged.
 */

import { apiClient } from '../../api/client';
import { logger } from '../../utils/logger';

/** Response body of a WebSocket ticket endpoint. */
export interface WsTicketResponse {
  ticket: string;
  expiresAt: number;
}

/** Connection status surfaced to the UI. */
export type SocketStatus = 'connecting' | 'open' | 'reconnecting' | 'closed';

/** Options for {@link createReconnectingSocket}. */
export interface ReconnectingSocketOptions {
  /** Endpoint that issues a fresh single-use ticket (POST). */
  ticketUrl: string;
  /** WebSocket endpoint; the ticket is appended as `?ticket=…`. */
  url: string;
  /** Called for every successfully parsed JSON frame from the server. */
  onFrame: (frame: unknown) => void;
  /** Called whenever the connection status changes. */
  onStatusChange?: (status: SocketStatus) => void;
  /** First reconnect delay (default 1000 ms). */
  minDelayMs?: number;
  /** Maximum reconnect delay (default 15000 ms). */
  maxDelayMs?: number;
  /** Maximum buffered frames while offline (default 200; oldest are dropped). */
  maxOutbox?: number;
  /** Test seam: WebSocket factory (defaults to the global constructor). */
  webSocketFactory?: (url: string) => WebSocket;
}

/** Handle for a reconnecting socket. */
export interface ReconnectingSocket {
  /** Sends a frame; returns `true` when sent directly, `false` when queued. */
  send: (frame: unknown) => boolean;
  /** Stops reconnecting and closes the socket (queued frames stay unsent). */
  close: () => void;
  /** Current connection status. */
  getStatus: () => SocketStatus;
  /** Number of frames currently waiting in the outbox. */
  outboxSize: () => number;
}

/** WebSocket.OPEN without relying on the global constructor (test environments). */
const READY_STATE_OPEN = 1;

/**
 * Resolves a relative WebSocket path against the current origin, so the Vite
 * dev proxy (`/api`) also works for sockets. Absolute `ws(s)://` URLs pass through.
 */
export function resolveSocketUrl(url: string): string {
  if (/^wss?:\/\//i.test(url)) return url;
  if (typeof window === 'undefined') return url;
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const path = url.startsWith('/') ? url : `/${url}`;
  return `${protocol}//${window.location.host}${path}`;
}

/**
 * Exponential backoff (with ±20 % jitter) for reconnect attempt `attempt` (starting at 0).
 * Pure function so the schedule stays unit-testable.
 */
export function nextBackoffDelay(
  attempt: number,
  minDelayMs: number,
  maxDelayMs: number,
): number {
  const base = Math.min(maxDelayMs, minDelayMs * 2 ** attempt);
  const jitter = 0.8 + Math.random() * 0.4;
  return Math.round(base * jitter);
}

/** Creates a reconnecting socket and starts connecting immediately. */
export function createReconnectingSocket(
  options: ReconnectingSocketOptions,
): ReconnectingSocket {
  const {
    ticketUrl,
    url,
    onFrame,
    onStatusChange,
    minDelayMs = 1_000,
    maxDelayMs = 15_000,
    maxOutbox = 200,
    webSocketFactory = (target: string) => new WebSocket(target),
  } = options;

  let socket: WebSocket | null = null;
  let status: SocketStatus = 'connecting';
  let attempt = 0;
  let closed = false;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  const outbox: string[] = [];

  function setStatus(next: SocketStatus): void {
    if (status === next) return;
    status = next;
    onStatusChange?.(next);
  }

  function flushOutbox(target: WebSocket): void {
    while (outbox.length > 0 && target.readyState === READY_STATE_OPEN) {
      target.send(outbox.shift() as string);
    }
    if (outbox.length > 0) {
      logger.debug('ws: outbox partially flushed', { remaining: outbox.length });
    }
  }

  function scheduleReconnect(): void {
    if (closed || reconnectTimer) return;
    const delay = nextBackoffDelay(attempt, minDelayMs, maxDelayMs);
    attempt += 1;
    setStatus('reconnecting');
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      void connect();
    }, delay);
  }

  async function connect(): Promise<void> {
    if (closed) return;

    const ticketResponse = await apiClient.post<WsTicketResponse>(ticketUrl, {});
    if (closed) return;
    if (!ticketResponse.ok) {
      logger.warn('ws: ticket request failed', { status: ticketResponse.error.statusCode });
      scheduleReconnect();
      return;
    }

    const target = `${resolveSocketUrl(url)}?ticket=${encodeURIComponent(ticketResponse.data.ticket)}`;
    let nextSocket: WebSocket;
    try {
      nextSocket = webSocketFactory(target);
    } catch (error) {
      logger.warn('ws: could not create socket', error);
      scheduleReconnect();
      return;
    }

    socket = nextSocket;
    setStatus(attempt === 0 ? 'connecting' : 'reconnecting');

    nextSocket.onopen = () => {
      attempt = 0;
      setStatus('open');
      logger.debug('ws: connected', { url });
      flushOutbox(nextSocket);
    };

    nextSocket.onmessage = (event: MessageEvent) => {
      try {
        onFrame(JSON.parse(String(event.data)) as unknown);
      } catch (error) {
        logger.warn('ws: malformed server frame', error);
      }
    };

    nextSocket.onclose = () => {
      if (socket === nextSocket) socket = null;
      if (closed) return;
      logger.debug('ws: disconnected, will retry');
      scheduleReconnect();
    };

    nextSocket.onerror = () => {
      logger.warn('ws: transport error');
    };
  }

  function send(frame: unknown): boolean {
    const text = JSON.stringify(frame);
    if (socket && socket.readyState === READY_STATE_OPEN) {
      socket.send(text);
      return true;
    }
    if (outbox.length >= maxOutbox) {
      logger.warn('ws: outbox full, dropping oldest frame');
      outbox.shift();
    }
    outbox.push(text);
    return false;
  }

  function close(): void {
    closed = true;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    socket?.close();
    socket = null;
    setStatus('closed');
    logger.debug('ws: closed');
  }

  void connect();

  return {
    send,
    close,
    getStatus: () => status,
    outboxSize: () => outbox.length,
  };
}
