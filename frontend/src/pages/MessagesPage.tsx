/**
 * Messages page: conversation list plus active thread.
 *
 * All chat state comes from {@link useChat} (WebSocket live updates with REST
 * fallbacks). This page composes the pieces and owns the deep link:
 * `/messages/:conversationId` selects the conversation (fetching it via
 * `getConversation` when the list does not know it yet, e.g. after a fresh
 * start), invalid ids show a notice and fall back to the list.
 */

import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';

import { Avatar, Button, Icon } from '../core/ui';
import { logger } from '../core/logger';
import { useAuth } from '../core/auth/context/AuthContext';
import type { VideoAuthor } from '../core/types';
import { getConversation } from '../features/chat/api';
import { ChatComposer } from '../features/chat/components/ChatComposer';
import { ConversationList } from '../features/chat/components/ConversationList';
import { MessageThread } from '../features/chat/components/MessageThread';
import { NewMessageDialog } from '../features/chat/components/NewMessageDialog';
import { VideoPickerModal } from '../features/chat/components/VideoPickerModal';
import { notEncryptedHint } from '../features/chat/e2e';
import { useChat } from '../features/chat/useChat';
import { socialApi } from '../features/friends/api/friends';
import { useStartConversation } from '../features/friends/hooks/useStartConversation';
import type { SocketStatus } from '../core/net/ws';

function socketWarningFor(status: SocketStatus): string | null {
  if (status === 'open') return null;
  if (status === 'connecting') return 'Connecting…';
  return 'Connection lost — messages are queued and sent once the connection is restored.';
}

/** Small connection indicator for the thread header. */
function SocketBadge({ status }: { status: SocketStatus }) {
  const label =
    status === 'open'
      ? 'Connected'
      : status === 'connecting'
        ? 'Connecting'
        : status === 'reconnecting'
          ? 'Reconnecting'
          : 'Offline';
  const dotClass =
    status === 'open' ? 'bg-success' : status === 'reconnecting' ? 'bg-warning' : 'bg-text-muted';
  return (
    <span className="flex items-center gap-1.5 text-caption-sm text-text-secondary">
      <span className={`h-2 w-2 rounded-full ${dotClass}`} aria-hidden="true" />
      {label}
    </span>
  );
}

/** Friend suggestions shown when the user has no conversations yet. */
function FriendSuggestions({
  friends,
  onStart,
  startingId,
  error,
}: {
  friends: VideoAuthor[];
  onStart: (userId: string) => void;
  startingId: string | null;
  error: string | null;
}) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
      <span className="flex h-14 w-14 items-center justify-center rounded-full bg-surface-raised">
        <Icon name="waving_hand" size={28} className="text-sage" />
      </span>
      <div>
        <p className="text-heading-sm text-text-primary">Start a chat with your friends</p>
        <p className="mt-1 max-w-modal-sm text-body-sm text-text-secondary">
          {friends.length > 0
            ? 'Pick a friend below — the conversation opens right away.'
            : 'Add friends first, then start chatting here.'}
        </p>
      </div>
      {error && (
        <p className="text-body-sm text-error" role="alert">
          {error}
        </p>
      )}
      {friends.length > 0 && (
        <ul className="flex w-full max-w-modal-md flex-col gap-2">
          {friends.map((friend) => (
            <li
              key={friend.id}
              className="flex items-center gap-3 rounded-lg border border-hairline bg-surface-raised p-3"
            >
              <Avatar src={friend.avatarUrl} name={friend.displayName} size="md" />
              <span className="min-w-0 flex-1 text-left">
                <span className="block truncate text-body-sm font-medium text-text-primary">
                  {friend.displayName}
                </span>
                {friend.username && (
                  <span className="block truncate text-caption-sm text-text-secondary">
                    @{friend.username}
                  </span>
                )}
              </span>
              <Button
                variant="primary"
                size="sm"
                loading={startingId === friend.id}
                onClick={() => onStart(friend.id)}
                leftIcon={<Icon name="chat_bubble" size={16} />}
              >
                Message
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function MessagesPage() {
  const { currentUser } = useAuth();
  const selfUserId = currentUser?.id ?? '';
  const chat = useChat(selfUserId);
  const navigate = useNavigate();
  const { conversationId: routeConversationId } = useParams<{ conversationId?: string }>();

  const [videoPickerOpen, setVideoPickerOpen] = useState(false);
  const [newMessageOpen, setNewMessageOpen] = useState(false);
  const [deepLinkFailure, setDeepLinkFailure] = useState<{
    conversationId: string;
    message: string;
  } | null>(null);
  const [suggestedFriends, setSuggestedFriends] = useState<VideoAuthor[]>([]);
  const [startingFriendId, setStartingFriendId] = useState<string | null>(null);
  const deepLinkAttemptRef = useRef<string | null>(null);

  // A recorded failure only counts for the id it belongs to: switching the
  // route (or leaving it) hides the notice without extra state writes.
  const deepLinkError =
    deepLinkFailure && deepLinkFailure.conversationId === routeConversationId
      ? deepLinkFailure.message
      : null;

  const {
    conversations,
    conversationsLoading,
    conversationsError,
    refreshConversations,
    adoptConversation,
    activeConversationId,
    openConversation,
    closeConversation,
    messages,
    messagesLoading,
    loadingOlder,
    nextCursor,
    loadOlder,
    sendText,
    sendVideo,
    socketStatus,
    lastError,
    clearLastError,
    decryptedBodies,
    peerEncryptionAvailable,
  } = chat;

  const { start: startChat, error: startChatError } = useStartConversation();

  const activeConversation =
    conversations.find((conversation) => conversation.id === activeConversationId) ?? null;
  const peerName = activeConversation?.peer.displayName ?? 'Conversation';
  const socketWarning = socketWarningFor(socketStatus);
  const encryptionWarning =
    peerEncryptionAvailable === false ? notEncryptedHint(peerName) : null;

  // Deep link: the route param is the single source of truth for the open thread.
  useEffect(() => {
    if (conversationsLoading) return;

    if (!routeConversationId) {
      deepLinkAttemptRef.current = null;
      if (activeConversationId) closeConversation();
      return;
    }

    if (routeConversationId === activeConversationId) return;

    if (conversations.some((conversation) => conversation.id === routeConversationId)) {
      void openConversation(routeConversationId);
      return;
    }

    // Unknown id: fetch it once (e.g. a fresh deep link) or show the notice.
    if (deepLinkAttemptRef.current === routeConversationId) return;
    deepLinkAttemptRef.current = routeConversationId;
    void (async () => {
      try {
        const conversation = await getConversation(routeConversationId);
        setDeepLinkFailure(null);
        adoptConversation(conversation);
      } catch (reason) {
        logger.warn('[Swipe] MessagesPage', 'Deep link could not be resolved', reason);
        setDeepLinkFailure({
          conversationId: routeConversationId,
          message:
            reason instanceof Error && reason.message
              ? reason.message
              : 'This conversation is not available.',
        });
      }
    })();
  }, [
    routeConversationId,
    conversationsLoading,
    activeConversationId,
    conversations,
    openConversation,
    closeConversation,
    adoptConversation,
  ]);

  // Friend suggestions for the "no conversations yet" empty state.
  useEffect(() => {
    if (conversationsLoading || conversations.length > 0) return;
    let cancelled = false;

    void Promise.resolve().then(async () => {
      try {
        const response = await socialApi.fetchFriends();
        if (!cancelled) setSuggestedFriends(response.users.slice(0, 8));
      } catch (reason) {
        logger.warn('[Swipe] MessagesPage', 'Could not load friend suggestions', reason);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [conversationsLoading, conversations.length]);

  if (!currentUser) {
    return (
      <div className="flex h-page items-center justify-center text-body-md text-text-secondary">
        Loading profile…
      </div>
    );
  }

  function handleSelectConversation(conversationId: string) {
    navigate(`/messages/${conversationId}`);
  }

  function handleConversationStarted(conversationId: string) {
    setNewMessageOpen(false);
    navigate(`/messages/${conversationId}`);
  }

  async function handleSuggestFriend(userId: string) {
    setStartingFriendId(userId);
    await startChat(userId);
    setStartingFriendId(null);
  }

  const showSuggestions =
    !activeConversationId && conversations.length === 0 && !deepLinkError;

  return (
    <div className="flex h-page bg-surface">
      {/* Conversation list — full width on mobile, fixed column on md+ */}
      <aside
        className={`w-full flex-shrink-0 border-r border-hairline md:flex md:w-80 ${
          activeConversationId || deepLinkError ? 'hidden md:block' : 'block'
        }`}
      >
        <ConversationList
          conversations={conversations}
          activeConversationId={activeConversationId}
          selfUserId={selfUserId}
          loading={conversationsLoading}
          error={conversationsError}
          onSelect={handleSelectConversation}
          onRetry={() => {
            void refreshConversations();
          }}
          onNewMessage={() => setNewMessageOpen(true)}
          decryptedBodies={decryptedBodies}
        />
      </aside>

      {/* Active thread / empty state — full width on mobile */}
      <section
        className={`min-w-0 flex-1 flex-col ${
          activeConversationId || deepLinkError ? 'flex' : 'hidden md:flex'
        }`}
      >
        {activeConversationId ? (
          <>
            <header className="flex items-center gap-3 border-b border-hairline px-4 py-3">
              <button
                type="button"
                onClick={() => navigate('/messages')}
                className="rounded-lg p-1.5 text-text-secondary transition-colors hover:bg-surface-hover hover:text-text-primary md:hidden"
                aria-label="Back to conversations"
              >
                <Icon name="arrow_back" />
              </button>
              <Avatar src={activeConversation?.peer.avatarUrl ?? null} name={peerName} size="md" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-body-md font-medium text-text-primary">{peerName}</p>
                <span className="flex items-center gap-2">
                  {activeConversation?.peer.username && (
                    <span className="truncate text-caption-sm text-text-secondary">
                      @{activeConversation.peer.username}
                    </span>
                  )}
                  <SocketBadge status={socketStatus} />
                </span>
              </div>
            </header>

            {lastError && (
              <div
                className="flex items-center gap-2 border-b border-hairline bg-error-bg px-4 py-2"
                role="alert"
              >
                <p className="min-w-0 flex-1 text-body-sm text-error">{lastError}</p>
                <button
                  type="button"
                  onClick={clearLastError}
                  className="rounded-lg p-1 text-error transition-colors hover:bg-error/10"
                  aria-label="Dismiss error"
                >
                  <Icon name="close" size={16} />
                </button>
              </div>
            )}

            <MessageThread
              messages={messages}
              peerName={peerName}
              selfUserId={selfUserId}
              loading={messagesLoading}
              loadingOlder={loadingOlder}
              nextCursor={nextCursor}
              onLoadOlder={() => {
                void loadOlder();
              }}
              decryptedBodies={decryptedBodies}
            />

            <ChatComposer
              disabled={false}
              socketWarning={socketWarning}
              encryptionWarning={encryptionWarning}
              onSendText={(body) => {
                void sendText(body);
              }}
              onOpenVideoPicker={() => setVideoPickerOpen(true)}
            />
          </>
        ) : deepLinkError ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
            <Icon name="error" size={36} className="text-text-muted" />
            <p className="text-heading-sm text-text-primary">Conversation not available</p>
            <p className="max-w-modal-sm text-body-sm text-text-secondary" role="alert">
              {deepLinkError}
            </p>
            <Button variant="secondary" size="sm" onClick={() => navigate('/messages')}>
              Back to conversations
            </Button>
          </div>
        ) : showSuggestions ? (
          <FriendSuggestions
            friends={suggestedFriends}
            onStart={(userId) => void handleSuggestFriend(userId)}
            startingId={startingFriendId}
            error={startChatError}
          />
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
            <Icon name="forum" size={36} className="text-text-muted" />
            <p className="text-heading-sm text-text-primary">Select a conversation</p>
            <p className="max-w-modal-sm text-body-sm text-text-secondary">
              Choose a chat on the left or start a new one with “New message”.
            </p>
          </div>
        )}
      </section>

      <NewMessageDialog
        key={newMessageOpen ? 'open' : 'closed'}
        open={newMessageOpen}
        onClose={() => setNewMessageOpen(false)}
        onStarted={handleConversationStarted}
      />

      <VideoPickerModal
        open={videoPickerOpen}
        onClose={() => setVideoPickerOpen(false)}
        onPick={(video) => {
          void sendVideo(video);
        }}
      />
    </div>
  );
}
