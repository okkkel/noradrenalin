/**
 * Left column of the messages page: conversation list with unread badges.
 */

import { Avatar, Button } from '../../../components/ui';
import { formatListTime, previewText } from '../chatFormat';
import type { ConversationDto } from '../types';

export interface ConversationListProps {
  conversations: ConversationDto[];
  activeConversationId: string | null;
  selfUserId: string;
  loading: boolean;
  error: string | null;
  onSelect: (conversationId: string) => void;
  onRetry: () => void;
  /** Opens the "new message" dialog (optional). */
  onNewMessage?: () => void;
}

export function ConversationList({
  conversations,
  activeConversationId,
  selfUserId,
  loading,
  error,
  onSelect,
  onRetry,
  onNewMessage,
}: ConversationListProps) {
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-border-subtle p-4">
        <h2 className="text-heading-sm font-semibold text-text-primary">Messages</h2>
        {onNewMessage && (
          <button
            type="button"
            onClick={onNewMessage}
            className="rounded-lg p-1.5 text-text-secondary transition-colors hover:bg-surface-hover hover:text-text-primary"
            aria-label="New message"
            title="New message"
          >
            <span className="material-symbols-outlined">edit_square</span>
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto">
        {loading && (
          <p className="p-4 text-body-sm text-text-secondary" role="status">
            Loading conversations…
          </p>
        )}

        {!loading && error && (
          <div className="space-y-3 p-4" role="alert">
            <p className="text-body-sm text-error">{error}</p>
            <Button variant="secondary" size="sm" onClick={onRetry}>
              Retry
            </Button>
          </div>
        )}

        {!loading && !error && conversations.length === 0 && (
          <p className="p-4 text-body-sm text-text-secondary">
            No conversations yet. Start one from a video author&apos;s profile or with “New
            message”.
          </p>
        )}

        <ul>
          {conversations.map((conversation) => {
            const active = conversation.id === activeConversationId;
            return (
              <li key={conversation.id}>
                <button
                  type="button"
                  onClick={() => onSelect(conversation.id)}
                  className={`flex w-full items-center gap-3 px-4 py-3 text-left transition-colors ${
                    active ? 'bg-surface-high' : 'hover:bg-surface-hover'
                  }`}
                  aria-current={active ? 'true' : undefined}
                >
                  <Avatar src={conversation.peer.avatarUrl} name={conversation.peer.displayName} size="md" />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline justify-between gap-2">
                      <span className="truncate text-body-sm font-medium text-text-primary">
                        {conversation.peer.displayName}
                      </span>
                      {conversation.lastMessage && (
                        <span className="flex-shrink-0 text-caption-sm text-text-secondary">
                          {formatListTime(conversation.lastMessage.createdAt)}
                        </span>
                      )}
                    </span>
                    <span className="mt-0.5 flex items-center justify-between gap-2">
                      <span className="truncate text-caption-md text-text-secondary">
                        {previewText(conversation.lastMessage, selfUserId)}
                      </span>
                      {conversation.unreadCount > 0 && (
                        <span
                          className="flex-shrink-0 rounded-full bg-primary px-2 py-0.5 text-caption-xs font-semibold text-text-inverse"
                          aria-label={`${conversation.unreadCount} unread messages`}
                        >
                          {conversation.unreadCount}
                        </span>
                      )}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
