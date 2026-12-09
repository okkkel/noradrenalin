/**
 * Left column of the messages page: searchable conversation list.
 *
 * Presentational only (`useChat` owns the data): client-side search over peer
 * name/handle and last-message preview, unread badge per entry and a sage
 * accent hairline for the active entry. The empty state (no conversations at
 * all) points to the thread pane's friend suggestions.
 */

import { useMemo, useState } from 'react';

import { useTranslation } from '../../../core/i18n';
import { Avatar, Button, Icon } from '../../../core/ui';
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
  /** Decrypted plaintexts of `enc:v1:` last messages, keyed by message id. */
  decryptedBodies: ReadonlyMap<string, string | null>;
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
  decryptedBodies,
}: ConversationListProps) {
  const { t, tp } = useTranslation();
  const [query, setQuery] = useState('');
  const term = query.trim().toLowerCase();

  const filtered = useMemo(() => {
    if (!term) return conversations;
    return conversations.filter((conversation) => {
      const peerName = conversation.peer.displayName.toLowerCase();
      const username = (conversation.peer.username ?? '').toLowerCase();
      const preview = previewText(
        conversation.lastMessage,
        selfUserId,
        conversation.lastMessage ? decryptedBodies.get(conversation.lastMessage.id) : undefined,
        t,
      ).toLowerCase();
      return (
        peerName.includes(term) || username.includes(term) || preview.includes(term)
      );
    });
  }, [conversations, term, selfUserId, decryptedBodies, t]);

  return (
    <div className="flex h-full flex-col border-r border-border-subtle bg-surface-low">
      <div className="flex items-center justify-between border-b border-border-subtle px-4 py-3">
        <h2 className="font-serif text-heading-md text-text-primary">{t('chat.list.title')}</h2>
        {onNewMessage && (
          <button
            type="button"
            onClick={onNewMessage}
            className="icon-btn"
            aria-label={t('chat.list.new_message')}
            title={t('chat.list.new_message')}
          >
            <Icon name="edit_square" />
          </button>
        )}
      </div>

      <div className="px-3 py-2.5">
        <label className="relative block">
          <span className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-text-muted">
            <Icon name="search" size={18} />
          </span>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t('chat.list.search')}
            aria-label={t('chat.list.search')}
            className="h-10 w-full rounded-lg border border-border-subtle bg-surface-raised pl-9 pr-3 text-body-sm text-text-primary placeholder:text-text-muted focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
          />
        </label>
      </div>

      <div className="flex-1 overflow-y-auto">
        {loading && (
          <p className="p-4 text-body-sm text-text-secondary" role="status">
            {t('chat.list.loading')}
          </p>
        )}

        {!loading && error && (
          <div className="space-y-3 p-4" role="alert">
            <p className="text-body-sm text-error">{error}</p>
            <Button variant="secondary" size="sm" onClick={onRetry}>
              {t('chat.list.retry')}
            </Button>
          </div>
        )}

        {!loading && !error && conversations.length === 0 && (
          <p className="p-4 text-body-sm text-text-secondary">
            {t('chat.list.empty')}
          </p>
        )}

        {!loading && !error && conversations.length > 0 && filtered.length === 0 && (
          <p className="p-4 text-body-sm text-text-secondary">
            {t('chat.list.no_match', { query: query.trim() })}
          </p>
        )}

        <ul>
          {filtered.map((conversation) => {
            const active = conversation.id === activeConversationId;
            return (
              <li key={conversation.id}>
                <button
                  type="button"
                  onClick={() => onSelect(conversation.id)}
                  className={`relative mx-2 mb-1 flex w-[calc(100%-1rem)] items-center gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors ${
                    active
                      ? 'border-border-subtle bg-surface-raised'
                      : 'border-transparent hover:bg-surface-hover'
                  }`}
                  aria-current={active ? 'true' : undefined}
                >
                  <Avatar
                    src={conversation.peer.avatarUrl}
                    name={conversation.peer.displayName}
                    size="md"
                    className={conversation.unreadCount > 0 ? 'ring-2 ring-primary ring-offset-1 ring-offset-surface-low' : undefined}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline justify-between gap-2">
                      <span className="truncate text-body-sm font-medium text-text-primary">
                        {conversation.peer.displayName}
                      </span>
                      {conversation.lastMessage && (
                        <span
                          className={`flex-shrink-0 text-caption-sm ${
                            conversation.unreadCount > 0 ? 'font-semibold text-primary' : 'text-text-secondary'
                          }`}
                        >
                          {formatListTime(conversation.lastMessage.createdAt, t)}
                        </span>
                      )}
                    </span>
                    <span className="mt-0.5 flex items-center justify-between gap-2">
                      <span className="truncate text-caption-md text-text-secondary">
                        {previewText(
                          conversation.lastMessage,
                          selfUserId,
                          conversation.lastMessage
                            ? decryptedBodies.get(conversation.lastMessage.id)
                            : undefined,
                          t,
                        )}
                      </span>
                      {conversation.unreadCount > 0 && (
                        <span
                          className="h-1.5 w-1.5 flex-shrink-0 rounded-full bg-primary"
                          aria-label={tp('chat.list.unread', conversation.unreadCount)}
                        />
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
