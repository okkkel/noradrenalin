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
