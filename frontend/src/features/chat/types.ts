/**
 * Types of the chat feature.
 *
 * Frozen WebSocket contract (see `CONTRACTS.md`):
 * - Client → server: `{type:"send", conversationId, kind, body?, videoId?}`,
 *   `{type:"delivered", messageId}`, `{type:"read", messageId}`, `{type:"ping"}`
 * - Server → client: `{type:"message", message}`, `{type:"receipt", messageId,
 *   userId, status:"delivered"|"read"}`, `{type:"pong"}`, `{type:"error", code, message}`
 *
 * Wave 2 (agent C1) adds one **additive** server frame:
 * `{type:"conversations-changed"}` — the conversation list changed (new 1:1
 * conversation or new message); clients re-fetch `GET /api/chat/conversations`.
 * All existing frames are unchanged.
 */

/** Server-side video info embedded in a video message. */
export interface MessageVideoInfo {
  id: string;
  title: string;
  thumbnailUrl: string | null;
}

/** Receipt state of a message (recipient's receipt for own messages). */
export interface MessageReceipt {
  deliveredAt: number | null;
  readAt: number | null;
}

/** Message DTO (`GET /api/chat/conversations/{id}/messages`, WS `message` frames). */
export interface MessageDto {
  id: string;
  conversationId: string;
  senderId: string;
  kind: string;
  body: string | null;
  video: MessageVideoInfo | null;
  createdAt: number;
  receipt: MessageReceipt;
}

/** The other member of a 1:1 conversation. */
export interface ConversationPeer {
  id: string;
  username: string | null;
  displayName: string;
  avatarUrl: string | null;
}

/** Entry of `GET /api/chat/conversations`. */
export interface ConversationDto {
  id: string;
  peer: ConversationPeer;
  lastMessage: MessageDto | null;
  unreadCount: number;
}

/** Body of `GET /api/chat/conversations/{id}/messages`. */
export interface MessagesPage {
  messages: MessageDto[];
  nextCursor: string | null;
}

/** Receipt transition carried by `receipt` frames. */
export type ReceiptStatus = 'delivered' | 'read';

/** Frames pushed by the server over the WebSocket. */
export type ServerFrame =
  | { type: 'message'; message: MessageDto }
  | { type: 'receipt'; messageId: string; userId: string; status: ReceiptStatus }
  | { type: 'conversations-changed' }
  | { type: 'pong' }
  | { type: 'error'; code: string; message: string };

/** Frames sent by the client over the WebSocket. */
export type ClientFrame =
  | {
      type: 'send';
      conversationId: string;
      kind: 'text' | 'video';
      body?: string;
      videoId?: string;
    }
  | { type: 'delivered'; messageId: string }
  | { type: 'read'; messageId: string }
  | { type: 'ping' };

/** Subset of `GET /api/users/me/videos` used by the video picker. */
export interface MyVideo {
  id: string;
  title: string;
  thumbnailUrl: string | null;
  status: string;
}

/** Response of `GET /api/users/me/videos`. */
export interface MyVideosResponse {
  videos: MyVideo[];
  total: number;
}

/**
 * Response of `GET /api/users/{id}/public-key` (wave 3, E2E).
 *
 * All fields are `null` when the user never published a key; the endpoint
 * itself is 404 for unknown/soft-deleted users.
 */
export interface PublicKeyResponse {
  publicKey: string | null;
  alg: string | null;
  updatedAt: number | null;
}
