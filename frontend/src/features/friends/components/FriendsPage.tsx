import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from '../../../core/i18n';
import { Avatar, Badge, Icon, useToast } from '../../../core/ui';
import { logger } from '../../../core/logger';
import { useDebounce } from '../../../core/utils/hooks/useDebounce';
import type { VideoAuthor } from '../../../core/types';
import { socialApi, type UserSearchItem } from '../api/friends';
import { useFollowRequests, type FollowRequestItem } from '../hooks/useFollowRequests';
import { useFriends } from '../hooks/useFriends';
import { useStartConversation } from '../hooks/useStartConversation';
import { apiErrorMessage } from '../utils/errorMessages';
import { FollowButton } from '../../../core/ui/FollowButton';

const MIN_SEARCH_LENGTH = 2;

const rowClass =
  'flex items-center gap-3 rounded-lg border border-border-subtle bg-surface-low px-3 py-2.5';
const primaryActionClass =
  'px-3 py-1.5 text-caption-md font-semibold rounded-md bg-primary text-on-primary hover:bg-on-primary-container transition-colors disabled:opacity-60';
const secondaryActionClass =
  'px-3 py-1.5 text-caption-md font-semibold rounded-md border border-border-subtle bg-surface-raised text-text-secondary hover:text-text-primary hover:border-border-default transition-colors disabled:opacity-60';
const sectionClass = 'mb-6 rounded-lg border border-border-subtle bg-surface-low p-5';

/** One accepted friend with the one-click DM entry point. */
function FriendRow({ friend, highlight }: { friend: VideoAuthor; highlight: boolean }) {
  const { t } = useTranslation();
  const { start, starting } = useStartConversation();

  return (
    <li className={`${rowClass} ${highlight ? 'animate-scale-in border-primary/40' : ''}`}>
      <Link to={`/profile/${friend.id}`} className="flex min-w-0 flex-1 items-center gap-3">
        <Avatar src={friend.avatarUrl} name={friend.displayName} size="md" />
        <span className="flex min-w-0 flex-col">
          <strong className="truncate text-body-sm text-text-primary">{friend.displayName}</strong>
          {friend.username && (
            <small className="truncate text-caption-sm text-text-secondary">@{friend.username}</small>
          )}
        </span>
      </Link>
      <button
        type="button"
        onClick={() => void start(friend.id)}
        disabled={starting}
        className="icon-btn icon-btn--bordered"
        aria-label={t('friends.action.message_aria', { name: friend.displayName })}
        title={t('friends.action.message')}
      >
        <Icon name={starting ? 'progress_activity' : 'chat_bubble'} className={starting ? 'animate-spin' : ''} />
      </button>
    </li>
  );
}

/**
 * Inbox of incoming follow requests (private accounts): the requester row
 * offers Accept (the requester then follows you) and Decline. Both mutation
 * outcomes surface as toasts; the row disappears optimistically either way.
 */
function FollowRequestsSection() {
  const { t, tp } = useTranslation();
  const toast = useToast();
  const { requests, loading, error, refresh, accept, decline } = useFollowRequests();
  const [busyId, setBusyId] = useState<string | null>(null);

  const handle = useCallback(
    async (request: FollowRequestItem, action: 'accept' | 'decline') => {
      const name = request.user.displayName;
      setBusyId(request.user.id);
      const outcome = action === 'accept' ? await accept(request.user.id) : await decline(request.user.id);
      setBusyId(null);
      if (outcome.ok) {
        toast.success(
          action === 'accept'
            ? t('friends.follow_requests.accepted', { name })
            : t('friends.follow_requests.declined', { name })
        );
        return;
      }
      const { message, details } = apiErrorMessage(t, outcome.error, 'friends.follow_requests.error');
      toast.error(message, { details });
    },
    [accept, decline, t, toast]
  );

  const countLabel = tp('friends.follow_requests.count', requests.length);

  return (
    <div className={sectionClass}>
      <div className="mb-3 flex items-center gap-3">
        <h2 className="text-body-md font-semibold text-text-primary">
          {t('friends.follow_requests.title')}
        </h2>
        {requests.length > 0 && (
          <span className="flex items-center gap-2" role="status" aria-label={countLabel}>
            <Badge variant="primary" size="sm">{requests.length}</Badge>
            <span className="sr-only">{countLabel}</span>
          </span>
        )}
        <button
          type="button"
          onClick={() => void refresh()}
          disabled={loading}
          className={`${secondaryActionClass} ml-auto`}
        >
          {t('friends.action.refresh')}
        </button>
      </div>
      <p className="mb-3 text-body-sm text-text-secondary">
        {t('friends.follow_requests.hint')}
      </p>
      {error && (
        <p className="mb-3 text-body-sm text-error" role="alert">
          {error}
        </p>
      )}
      {requests.length === 0 ? (
        <p className="text-body-sm text-text-secondary">
          {loading ? t('common.loading') : t('friends.follow_requests.empty')}
        </p>
      ) : (
        <ul className="flex flex-col gap-2">
          {requests.map((request) => (
            <li key={request.user.id} className={rowClass}>
              <Link
                to={`/profile/${request.user.id}`}
                className="flex min-w-0 flex-1 items-center gap-3"
              >
                <Avatar src={request.user.avatarUrl} name={request.user.displayName} size="md" />
                <span className="flex min-w-0 flex-col">
                  <strong className="truncate text-body-sm text-text-primary">
                    {request.user.displayName}
                  </strong>
                  {request.user.username && (
                    <small className="truncate text-caption-sm text-text-secondary">
                      @{request.user.username}
                    </small>
                  )}
                  <small className="truncate text-caption-sm text-text-muted">
                    {t('friends.follow_requests.wants')}
                  </small>
                </span>
              </Link>
              <button
                type="button"
                disabled={busyId === request.user.id}
                onClick={() => void handle(request, 'accept')}
                className={primaryActionClass}
              >
                {t('friends.action.accept')}
              </button>
              <button
                type="button"
                disabled={busyId === request.user.id}
                onClick={() => void handle(request, 'decline')}
                className={secondaryActionClass}
              >
                {t('friends.action.decline')}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Friends page: user search with friend requests, incoming follow requests
 * (private accounts), incoming friend requests and the accepted friends list
 * (each with a one-click message button). Backed by the social API under
 * `/api/friends` and `/api/users`.
 *
 * The follow-request inbox lives here (next to the friend Requests section)
 * with a live count badge; errors of both flows surface as themed toasts.
 */
export function FriendsPage() {
  const { t } = useTranslation();
  const {
    friends,
    requests,
    loading,
    error,
    refresh,
    sendRequest,
    acceptRequest,
    declineRequest,
  } = useFriends();

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<UserSearchItem[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [requested, setRequested] = useState<Record<string, boolean>>({});
  const [justAccepted, setJustAccepted] = useState<Set<string>>(new Set());
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const debouncedQuery = useDebounce(query, 300);
  const searchTerm = debouncedQuery.trim();

  // Server-side user search once the query is long enough.
  useEffect(() => {
    let cancelled = false;

    // Deferred to a microtask so the synchronous setState does not run directly
    // inside the effect body (avoids cascading renders).
    void Promise.resolve().then(async () => {
      if (cancelled) return;
      if (searchTerm.length < MIN_SEARCH_LENGTH) {
        setResults([]);
        setIsSearching(false);
        return;
      }

      setIsSearching(true);
      try {
        const users = await socialApi.searchUsers(searchTerm);
        if (!cancelled) setResults(users);
      } catch (reason) {
        if (!cancelled) {
          setResults([]);
          logger.warn('[Swipe] FriendsPage', 'User search failed', reason);
        }
      } finally {
        if (!cancelled) setIsSearching(false);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [searchTerm]);

  const handleSendRequest = useCallback(
    async (userId: string) => {
      const success = await sendRequest(userId);
      if (success) {
        setRequested((prev) => ({ ...prev, [userId]: true }));
      }
    },
    [sendRequest]
  );

  const handleAccept = useCallback(
    async (userId: string) => {
      const success = await acceptRequest(userId);
      if (success) {
        // Dezent hervorheben, dass der Freund jetzt sofort in der Liste steht.
        setJustAccepted((prev) => new Set(prev).add(userId));
      }
    },
    [acceptRequest]
  );

  const focusSearch = useCallback(() => {
    searchInputRef.current?.focus();
    searchInputRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, []);

  return (
    <section className="mx-auto w-full max-w-3xl px-8 py-8">
      <div className="mb-8 flex items-start justify-between gap-4">
        <div>
          <h1 className="font-serif text-heading-lg text-text-primary">{t('friends.title')}</h1>
          <p className="mt-1 text-body-sm text-text-secondary">
            {t('friends.subtitle')}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void refresh()}
          disabled={loading}
          className={secondaryActionClass}
        >
          {t('friends.action.refresh')}
        </button>
      </div>

      {/* Search */}
      <label className="relative mb-6 block">
        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-muted">
          <Icon name="search" size={18} />
        </span>
        <input
          ref={searchInputRef}
          aria-label={t('friends.search.aria')}
          placeholder={t('friends.search.placeholder')}
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="h-11 w-full rounded-lg border border-border-subtle bg-surface-raised pl-10 pr-3 text-body-sm text-text-primary placeholder:text-text-muted focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary"
        />
      </label>

      {error && (
        <p className="mb-6 text-body-sm text-error" role="alert">
          {error}
        </p>
      )}

      {/* Search results */}
      {searchTerm.length >= MIN_SEARCH_LENGTH && (
        <div className="mb-8">
          <h2 className="mb-3 text-body-md font-semibold text-text-primary">
            {t('friends.search.results')}
          </h2>
          {isSearching && results.length === 0 && (
            <p className="text-body-sm text-text-secondary" role="status">
              {t('friends.search.searching')}
            </p>
          )}
          {!isSearching && results.length === 0 && (
            <p className="text-body-sm text-text-secondary">{t('friends.search.no_results')}</p>
          )}
          <ul className="flex flex-col gap-2">
            {results.map((user) => (
              <li key={user.id} className={rowClass}>
                <Link to={`/profile/${user.id}`} className="flex min-w-0 flex-1 items-center gap-3">
                  <Avatar src={user.avatarUrl} name={user.displayName} size="md" />
                  <span className="flex min-w-0 flex-col">
                    <strong className="truncate text-body-sm text-text-primary">
                      {user.displayName}
                    </strong>
                    {user.username && (
                      <small className="truncate text-caption-sm text-text-secondary">
                        @{user.username}
                      </small>
                    )}
                  </span>
                </Link>
                <button
                  type="button"
                  disabled={requested[user.id] === true}
                  onClick={() => void handleSendRequest(user.id)}
                  className={`${primaryActionClass} disabled:border disabled:border-hairline disabled:bg-transparent disabled:text-text-secondary`}
                >
                  {requested[user.id] ? t('friends.action.requested') : t('friends.action.add')}
                </button>
                <FollowButton userId={user.id} size="sm" displayName={user.displayName} />
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Incoming follow requests (private accounts) */}
      <FollowRequestsSection />

      {/* Incoming friend requests */}
      <div className={sectionClass}>
        <h2 className="mb-3 text-body-md font-semibold text-text-primary">
          {t('friends.requests.title')}
          {requests.length > 0 && <span className="text-text-secondary"> · {requests.length}</span>}
        </h2>
        {requests.length === 0 ? (
          <p className="text-body-sm text-text-secondary">{t('friends.requests.empty')}</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {requests.map((request) => (
              <li key={request.user.id} className={rowClass}>
                <Link
                  to={`/profile/${request.user.id}`}
                  className="flex min-w-0 flex-1 items-center gap-3"
                >
                  <Avatar
                    src={request.user.avatarUrl}
                    name={request.user.displayName}
                    size="md"
                  />
                  <span className="flex min-w-0 flex-col">
                    <strong className="truncate text-body-sm text-text-primary">
                      {request.user.displayName}
                    </strong>
                    {request.user.username && (
                      <small className="truncate text-caption-sm text-text-secondary">
                        @{request.user.username}
                      </small>
                    )}
                  </span>
                </Link>
                <button
                  type="button"
                  onClick={() => void handleAccept(request.user.id)}
                  className={primaryActionClass}
                >
                  {t('friends.action.accept')}
                </button>
                <button
                  type="button"
                  onClick={() => void declineRequest(request.user.id)}
                  className={secondaryActionClass}
                >
                  {t('friends.action.decline')}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Friends */}
      <div className={sectionClass}>
        <h2 className="mb-3 text-body-md font-semibold text-text-primary">
          {t('friends.friends.title')}
          {friends.length > 0 && <span className="text-text-secondary"> · {friends.length}</span>}
        </h2>
        {loading && friends.length === 0 ? (
          <p className="text-body-sm text-text-secondary" role="status">
            {t('friends.friends.loading')}
          </p>
        ) : friends.length === 0 ? (
          <div className="flex flex-col items-center gap-3 py-4 text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-primary-container text-primary">
              <Icon name="group" size={24} />
            </span>
            <span className="text-body-md font-semibold text-text-primary">
              {t('friends.friends.empty.title')}
            </span>
            <p className="max-w-sm text-body-sm text-text-secondary">
              {t('friends.friends.empty.hint')}
            </p>
            <button type="button" onClick={focusSearch} className={primaryActionClass}>
              {t('friends.action.find_people')}
            </button>
          </div>
        ) : (
          <ul className="flex flex-col gap-2">
            {friends.map((friend) => (
              <FriendRow
                key={friend.id}
                friend={friend}
                highlight={justAccepted.has(friend.id)}
              />
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
