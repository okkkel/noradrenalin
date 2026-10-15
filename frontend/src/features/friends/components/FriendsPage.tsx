import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Avatar } from '../../../core/ui';
import { logger } from '../../../core/logger';
import { useDebounce } from '../../../core/utils/hooks/useDebounce';
import { socialApi, type UserSearchItem } from '../api/friends';
import { useFriends } from '../hooks/useFriends';
import { FollowButton } from './FollowButton';

const MIN_SEARCH_LENGTH = 2;

/**
 * Friends page: user search with friend requests, incoming requests and the
 * accepted friends list. Backed by the social API under `/api/friends` and
 * `/api/users/search`.
 */
export function FriendsPage() {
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
  const debouncedQuery = useDebounce(query, 300);
  const searchTerm = debouncedQuery.trim();

  // Server-side user search once the query is long enough.
  // Deferred to a microtask so the synchronous setState does not run directly
  // inside the effect body (avoids cascading renders).
  useEffect(() => {
    let cancelled = false;

    void Promise.resolve().then(async () => {
      if (cancelled) {
        return;
      }
      if (searchTerm.length < MIN_SEARCH_LENGTH) {
        setResults([]);
        setIsSearching(false);
        return;
      }

      setIsSearching(true);
      try {
        const users = await socialApi.searchUsers(searchTerm);
        if (!cancelled) {
          setResults(users);
        }
      } catch (reason) {
        if (!cancelled) {
          setResults([]);
          logger.warn('[Swipe] FriendsPage', 'User search failed', reason);
        }
      } finally {
        if (!cancelled) {
          setIsSearching(false);
        }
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

  const userRowClass =
    'flex items-center gap-3 rounded-xl border border-border-subtle bg-surface p-3 transition-colors hover:border-border-strong';

  return (
    <section className="w-full max-w-page mx-auto px-4 md:px-10 py-8">
      <div className="mb-8 flex items-start justify-between gap-4">
        <div>
          <h1 className="text-heading-lg text-text-primary font-semibold">Friends</h1>
          <p className="text-body-sm text-text-secondary mt-1">
            Find people, manage requests and keep track of your friends
          </p>
        </div>
        <button
          type="button"
          onClick={() => void refresh()}
          disabled={loading}
          className="px-4 py-2 text-body-sm font-medium rounded-xl border border-border-default text-text-secondary hover:text-text-primary hover:border-border-strong transition-colors disabled:opacity-60"
        >
          Refresh
        </button>
      </div>

      {/* Search */}
      <label className="relative block mb-8">
        <span className="absolute left-3 top-1/2 -translate-y-1/2 material-symbols-outlined text-text-secondary">
          search
        </span>
        <input
          aria-label="Search users"
          placeholder="Search by name or @username (min. 2 characters)"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="w-full h-11 pl-11 pr-3 text-body-sm text-text-primary bg-surface-high border border-border-default rounded-xl focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent placeholder:text-text-secondary"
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
          <h2 className="text-body-md font-semibold text-text-primary mb-3">
            Search results
          </h2>
          {isSearching && results.length === 0 && (
            <p className="text-body-sm text-text-secondary">Searching…</p>
          )}
          {!isSearching && results.length === 0 && (
            <p className="text-body-sm text-text-secondary">No users found.</p>
          )}
          <ul className="flex flex-col gap-2">
            {results.map((user) => (
              <li key={user.id} className={userRowClass}>
                <Link to={`/profile/${user.id}`} className="flex items-center gap-3 flex-1 min-w-0">
                  <Avatar src={user.avatarUrl} name={user.displayName} size="md" />
                  <span className="flex flex-col min-w-0">
                    <strong className="text-body-sm text-text-primary truncate">{user.displayName}</strong>
                    {user.username && (
                      <small className="text-caption-sm text-text-secondary truncate">@{user.username}</small>
                    )}
                  </span>
                </Link>
                <button
                  type="button"
                  disabled={requested[user.id] === true}
                  onClick={() => void handleSendRequest(user.id)}
                  className="px-3 py-1.5 text-caption-md font-semibold rounded-xl border border-primary text-primary hover:bg-primary-muted transition-colors disabled:opacity-60 disabled:border-border-default disabled:text-text-secondary"
                >
                  {requested[user.id] ? 'Requested' : 'Add friend'}
                </button>
                <FollowButton userId={user.id} size="sm" />
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Incoming requests */}
      <div className="mb-8">
        <h2 className="text-body-md font-semibold text-text-primary mb-3">
          Requests {requests.length > 0 && <span className="text-text-secondary">· {requests.length}</span>}
        </h2>
        {requests.length === 0 ? (
          <p className="text-body-sm text-text-secondary">No pending friend requests.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {requests.map((request) => (
              <li key={request.user.id} className={userRowClass}>
                <Link to={`/profile/${request.user.id}`} className="flex items-center gap-3 flex-1 min-w-0">
                  <Avatar src={request.user.avatarUrl} name={request.user.displayName} size="md" />
                  <span className="flex flex-col min-w-0">
                    <strong className="text-body-sm text-text-primary truncate">{request.user.displayName}</strong>
                    {request.user.username && (
                      <small className="text-caption-sm text-text-secondary truncate">@{request.user.username}</small>
                    )}
                  </span>
                </Link>
                <button
                  type="button"
                  onClick={() => void acceptRequest(request.user.id)}
                  className="px-3 py-1.5 text-caption-md font-semibold rounded-xl bg-primary text-text-inverse hover:bg-primary-hover transition-colors"
                >
                  Accept
                </button>
                <button
                  type="button"
                  onClick={() => void declineRequest(request.user.id)}
                  className="px-3 py-1.5 text-caption-md font-semibold rounded-xl border border-border-default text-text-secondary hover:text-text-primary hover:border-border-strong transition-colors"
                >
                  Decline
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Friends */}
      <div>
        <h2 className="text-body-md font-semibold text-text-primary mb-3">
          Your friends {friends.length > 0 && <span className="text-text-secondary">· {friends.length}</span>}
        </h2>
        {loading && friends.length === 0 ? (
          <p className="text-body-sm text-text-secondary">Loading friends…</p>
        ) : friends.length === 0 ? (
          <p className="text-body-sm text-text-secondary">
            No friends yet. Search for people above and send a friend request.
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {friends.map((friend) => (
              <li key={friend.id} className={userRowClass}>
                <Link to={`/profile/${friend.id}`} className="flex items-center gap-3 flex-1 min-w-0">
                  <Avatar src={friend.avatarUrl} name={friend.displayName} size="md" />
                  <span className="flex flex-col min-w-0">
                    <strong className="text-body-sm text-text-primary truncate">{friend.displayName}</strong>
                    {friend.username && (
                      <small className="text-caption-sm text-text-secondary truncate">@{friend.username}</small>
                    )}
                  </span>
                </Link>
                <FollowButton
                  userId={friend.id}
                  initialIsFollowing={friend.isFollowing ?? true}
                  size="sm"
                />
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
