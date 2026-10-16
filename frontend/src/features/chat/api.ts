/**
 * Chat REST API layer (WebSocket is the normal path; these calls are the
 * offline fallbacks and the history/list endpoints).
 */

import { apiClient } from '../../core/api-client';
import type {
  ConversationDto,
  MessageDto,
  MessagesPage,
  MyVideo,
  MyVideosResponse,
  PublicKeyResponse,
} from './types';

function fail(message: string): never {
  throw new Error(message);
}

/** `GET /api/chat/conversations` — conversation list with unread counts. */
export async function fetchConversations(): Promise<ConversationDto[]> {
  const response = await apiClient.get<ConversationDto[]>('/api/chat/conversations');
  if (!response.ok) fail(response.error.message || 'Could not load conversations');
  return response.data;
}

/** `POST /api/chat/conversations` — idempotent 1:1 conversation, returns its id. */
export async function createConversation(userId: string): Promise<string> {
  const response = await apiClient.post<{ id: string }>('/api/chat/conversations', { userId });
  if (!response.ok) fail(response.error.message || 'Could not start the conversation');
  return response.data.id;
}

/** `GET /api/chat/conversations/{id}` — single conversation (membership checked). */
export async function getConversation(id: string): Promise<ConversationDto> {
  const response = await apiClient.get<ConversationDto>(
    `/api/chat/conversations/${encodeURIComponent(id)}`,
  );
  if (!response.ok) fail(response.error.message || 'Could not load the conversation');
  return response.data;
}

/** `GET /api/chat/unread` — total unread count across all conversations. */
export async function getUnreadCount(): Promise<{ total: number }> {
  const response = await apiClient.get<{ total: number }>('/api/chat/unread');
  if (!response.ok) fail(response.error.message || 'Could not load the unread count');
  return response.data;
}

/** `GET /api/chat/conversations/{id}/messages?cursor=` — one page of history. */
export async function fetchMessages(
  conversationId: string,
  cursor?: string | null,
): Promise<MessagesPage> {
  const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
  const response = await apiClient.get<MessagesPage>(
    `/api/chat/conversations/${encodeURIComponent(conversationId)}/messages${query}`,
  );
  if (!response.ok) fail(response.error.message || 'Could not load messages');
  return response.data;
}

/** `POST /api/chat/conversations/{id}/messages` — offline send fallback. */
export async function postMessage(
  conversationId: string,
  kind: 'text' | 'video',
  body?: string,
  videoId?: string,
): Promise<MessageDto> {
  const response = await apiClient.post<MessageDto>(
    `/api/chat/conversations/${encodeURIComponent(conversationId)}/messages`,
    { kind, body, videoId },
  );
  if (!response.ok) fail(response.error.message || 'Could not send the message');
  return response.data;
}

/**
 * `POST /api/chat/conversations/{id}/messages` — frozen wave-2 payload wrapper
 * around {@link postMessage} (no duplicated request logic).
 */
export async function sendMessage(
  conversationId: string,
  payload: { kind: 'text' | 'video'; body?: string; videoId?: string },
): Promise<MessageDto> {
  return postMessage(conversationId, payload.kind, payload.body, payload.videoId);
}

/** `POST /api/chat/messages/{id}/delivered` — REST fallback receipt. */
export async function markDelivered(messageId: string): Promise<void> {
  await apiClient.post(`/api/chat/messages/${encodeURIComponent(messageId)}/delivered`, {});
}

/** `POST /api/chat/messages/{id}/read` — REST fallback receipt (implies delivered). */
export async function markRead(messageId: string): Promise<void> {
  await apiClient.post(`/api/chat/messages/${encodeURIComponent(messageId)}/read`, {});
}

/** `GET /api/users/me/videos` — own videos for the chat video picker. */
export async function fetchMyVideos(): Promise<MyVideo[]> {
  const response = await apiClient.get<MyVideosResponse>('/api/users/me/videos');
  if (!response.ok) fail(response.error.message || 'Could not load your videos');
  return response.data.videos;
}

/**
 * `GET /api/users/{id}/public-key` — E2E identity public key of a user
 * (wave 3). Unknown/soft-deleted users answer 404; active users without a
 * published key answer with all-null fields.
 */
export async function fetchUserPublicKey(userId: string): Promise<PublicKeyResponse> {
  const response = await apiClient.get<PublicKeyResponse>(
    `/api/users/${encodeURIComponent(userId)}/public-key`,
  );
  if (!response.ok) fail(response.error.message || 'Could not load the public key');
  return response.data;
}

/**
 * `PUT /api/users/me/public-key` — publishes the local E2E identity public
 * key (wave 3). Idempotent on the server.
 */
export async function publishMyPublicKey(
  publicKey: string,
  alg = 'ecdh-p256',
): Promise<void> {
  const response = await apiClient.put<unknown>(
    '/api/users/me/public-key',
    JSON.stringify({ publicKey, alg }),
    { headers: { 'Content-Type': 'application/json' } },
  );
  if (!response.ok) fail(response.error.message || 'Could not publish the public key');
}
