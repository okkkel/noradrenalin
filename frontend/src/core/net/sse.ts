/**
 * Ticket-authenticated Server-Sent-Events helper.
 *
 * Browser `EventSource` cannot send an `Authorization` header, so streams are
 * authenticated with a short-lived, scoped ticket: the helper first POSTs to
 * `ticketUrl` (bearer token, automatic refresh via the shared API client) and
 * then opens the `EventSource` on `eventsUrl` with the ticket appended as a
 * query parameter. The server issues **reusable** tickets within their TTL, so
 * the automatic `EventSource` reconnects keep working with the same URL.
 *
 * Tickets are never logged.
 */

import { apiClient } from '../../api/client';
import { logger } from '../../utils/logger';

/** Response body of a ticket endpoint (`expiresAt` is a Unix timestamp in seconds). */
export interface SseTicketResponse {
  ticket: string;
  expiresAt: number;
}

/** Handlers for one ticket-authenticated SSE connection. */
export interface SseHandlers {
  /** Called for every `eventName` event received from the stream. */
  onMessage: (event: MessageEvent) => void;
  /** Called when the transport errors (EventSource reconnects automatically). */
  onError?: (event: Event) => void;
  /** Called once the stream is open. */
  onOpen?: () => void;
  /** SSE event name to listen for (default: `"status"`). */
  eventName?: string;
  /** Test seam: EventSource factory (defaults to the global constructor). */
  eventSourceFactory?: (url: string) => EventSource;
}

/** Handle for an open SSE connection. */
export interface SseConnection {
  close: () => void;
}

/**
 * Requests a ticket from `ticketUrl` and opens `eventsUrl` as a Server-Sent-Events stream.
 *
 * @throws Error when the ticket request fails (no stream is opened then).
 */
export async function openSseWithTicket(
  ticketUrl: string,
  eventsUrl: string,
  handlers: SseHandlers,
): Promise<SseConnection> {
  const ticketResponse = await apiClient.post<SseTicketResponse>(ticketUrl, {});
  if (!ticketResponse.ok) {
    throw new Error(ticketResponse.error.message || 'Could not issue event ticket');
  }

  const url = `${eventsUrl}?ticket=${encodeURIComponent(ticketResponse.data.ticket)}`;
  const factory = handlers.eventSourceFactory ?? ((target: string) => new EventSource(target));
  const source = factory(url);

  source.addEventListener(handlers.eventName ?? 'status', (event) => {
    handlers.onMessage(event as MessageEvent);
  });
  source.onopen = () => {
    logger.debug('sse: stream open', { eventsUrl });
    handlers.onOpen?.();
  };
  source.onerror = (event) => {
    // EventSource reconnects on its own; callers may reconcile via REST here.
    logger.warn('sse: stream error', { eventsUrl });
    handlers.onError?.(event);
  };

  return {
    close: () => {
      logger.debug('sse: closing stream', { eventsUrl });
      source.close();
    },
  };
}
