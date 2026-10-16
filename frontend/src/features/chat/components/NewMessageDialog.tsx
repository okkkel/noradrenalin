/**
 * "New message" dialog: user search (`GET /api/users/search`, min. 2 chars)
 * instead of the old UUID input. Selecting a person creates the 1:1
 * conversation (idempotent) and hands the id to the page.
 *
 * DM-policy rejections (403) of the backend are surfaced inline.
 *
 * The dialog holds no cross-open state: callers mount it with a fresh `key`
 * per open/close cycle (see MessagesPage), so the search resets on reopen.
 */

import { useEffect, useState } from 'react';

import { useTranslation } from '../../../core/i18n';
import { Avatar, Icon, Modal } from '../../../core/ui';
import { logger } from '../../../core/logger';
import { useDebounce } from '../../../core/utils/hooks/useDebounce';
import { socialApi, type UserSearchItem } from '../../friends/api/friends';
import { createConversation } from '../api';

export interface NewMessageDialogProps {
  open: boolean;
  onClose: () => void;
  /** Called with the conversation id after a successful create/select. */
  onStarted: (conversationId: string) => void;
}

/** Minimum query length enforced by the search endpoint. */
export const MIN_USER_SEARCH_LENGTH = 2;

export function NewMessageDialog({ open, onClose, onStarted }: NewMessageDialogProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<UserSearchItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [startingId, setStartingId] = useState<string | null>(null);

  const debouncedQuery = useDebounce(query, 300);
  const term = debouncedQuery.trim();
  const canSearch = term.length >= MIN_USER_SEARCH_LENGTH;

  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    // Deferred to a microtask so the synchronous loading state update does not
    // run directly inside the effect body.
    void Promise.resolve().then(async () => {
      if (cancelled) return;
      if (!canSearch) {
        setResults([]);
        setSearching(false);
        return;
      }

      setSearching(true);
      try {
        const users = await socialApi.searchUsers(term);
        if (!cancelled) setResults(users);
      } catch (reason) {
        if (!cancelled) {
          setResults([]);
          logger.warn('[Swipe] NewMessageDialog', 'User search failed', reason);
        }
      } finally {
        if (!cancelled) setSearching(false);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [open, canSearch, term]);

  async function handleSelect(user: UserSearchItem) {
    if (startingId) return;
    setStartingId(user.id);
    setError(null);
    try {
      const conversationId = await createConversation(user.id);
      onStarted(conversationId);
    } catch (reason) {
      setError(
        reason instanceof Error && reason.message
          ? reason.message
          : t('chat.error.start_conversation'),
      );
    } finally {
      setStartingId(null);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={t('chat.list.new_message')} size="sm" closeLabel={t('common.close')}>
      <label className="relative block">
        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-muted">
          <Icon name="search" size={18} />
        </span>
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('chat.new_message.search_placeholder')}
          aria-label={t('chat.new_message.search_aria')}
          autoFocus
          className="h-10 w-full rounded-lg border border-hairline bg-surface-raised pl-10 pr-3 text-body-sm text-text-primary placeholder:text-text-muted focus:border-transparent focus:outline-none focus:ring-1 focus:ring-primary"
        />
      </label>

      {error && (
        <p className="mt-3 text-body-sm text-error" role="alert">
          {error}
        </p>
      )}

      <div className="mt-3 max-h-72 overflow-y-auto">
        {!canSearch && (
          <p className="py-4 text-center text-caption-md text-text-muted">
            {t('chat.new_message.min_chars', { count: MIN_USER_SEARCH_LENGTH })}
          </p>
        )}

        {canSearch && searching && results.length === 0 && (
          <p className="py-4 text-center text-caption-md text-text-secondary" role="status">
            {t('chat.new_message.searching')}
          </p>
        )}

        {canSearch && !searching && results.length === 0 && (
          <p className="py-4 text-center text-caption-md text-text-secondary">
            {t('chat.new_message.no_results')}
          </p>
        )}

        <ul className="space-y-1">
          {results.map((user) => (
            <li key={user.id}>
              <button
                type="button"
                disabled={startingId !== null}
                onClick={() => void handleSelect(user)}
                className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-surface-hover disabled:opacity-60"
              >
                <Avatar src={user.avatarUrl} name={user.displayName} size="md" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-body-sm font-medium text-text-primary">
                    {user.displayName}
                  </span>
                  {user.username && (
                    <span className="block truncate text-caption-sm text-text-secondary">
                      @{user.username}
                    </span>
                  )}
                </span>
                {user.id === startingId ? (
                  <Icon name="progress_activity" className="animate-spin text-text-secondary" />
                ) : (
                  <Icon name="chat_bubble" className="text-text-muted" />
                )}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </Modal>
  );
}
