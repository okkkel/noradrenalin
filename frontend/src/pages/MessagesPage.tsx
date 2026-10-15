/**
 * Messages page: conversation list plus active thread.
 *
 * All chat state comes from {@link useChat} (WebSocket live updates with REST
 * fallbacks). This page only composes the pieces: two-pane layout, the
 * "new message" entry (idempotent `POST /api/chat/conversations`) and the
 * video picker. Route wiring lives in `App.tsx`.
 */

import { useState, type FormEvent } from 'react';

import { Avatar, Button, Input, Modal } from '../components/ui';
import { useAuth } from '../features/auth/context/AuthContext';
import { createConversation } from '../features/chat/api';
import { ChatComposer } from '../features/chat/components/ChatComposer';
import { ConversationList } from '../features/chat/components/ConversationList';
import { MessageThread } from '../features/chat/components/MessageThread';
import { VideoPickerModal } from '../features/chat/components/VideoPickerModal';
import { useChat } from '../features/chat/useChat';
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

export function MessagesPage() {
  const { currentUser } = useAuth();
  const selfUserId = currentUser?.id ?? '';

  const chat = useChat(selfUserId);

  const [videoPickerOpen, setVideoPickerOpen] = useState(false);
  const [newMessageOpen, setNewMessageOpen] = useState(false);
  const [newMessageUserId, setNewMessageUserId] = useState('');
  const [newMessageError, setNewMessageError] = useState<string | null>(null);
  const [newMessageSubmitting, setNewMessageSubmitting] = useState(false);

  if (!currentUser) {
    return (
      <div className="flex h-page items-center justify-center text-body-md text-text-secondary">
        Loading profile…
      </div>
    );
  }

  const activeConversation =
    chat.conversations.find((conversation) => conversation.id === chat.activeConversationId) ?? null;
  const peerName = activeConversation?.peer.displayName ?? 'Conversation';
  const socketWarning = socketWarningFor(chat.socketStatus);

  async function handleStartConversation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const userId = newMessageUserId.trim();
    if (!userId || newMessageSubmitting) return;

    setNewMessageSubmitting(true);
    setNewMessageError(null);
    try {
      const conversationId = await createConversation(userId);
      setNewMessageOpen(false);
      setNewMessageUserId('');
      await chat.refreshConversations();
      await chat.openConversation(conversationId);
    } catch (error) {
      setNewMessageError(
        error instanceof Error && error.message ? error.message : 'Could not start the conversation',
      );
    } finally {
      setNewMessageSubmitting(false);
    }
  }

  function closeNewMessageDialog() {
    setNewMessageOpen(false);
    setNewMessageError(null);
  }

  return (
    <div className="flex h-page bg-surface">
      {/* Conversation list — full width on mobile, fixed column on md+ */}
      <aside
        className={`w-full flex-shrink-0 border-r border-border-subtle bg-surface-low md:flex md:w-80 ${
          chat.activeConversationId ? 'hidden' : 'flex'
        }`}
      >
        <div className="h-full w-full">
          <ConversationList
            conversations={chat.conversations}
            activeConversationId={chat.activeConversationId}
            selfUserId={selfUserId}
            loading={chat.conversationsLoading}
            error={chat.conversationsError}
            onSelect={(conversationId) => {
              void chat.openConversation(conversationId);
            }}
            onRetry={() => {
              void chat.refreshConversations();
            }}
            onNewMessage={() => setNewMessageOpen(true)}
          />
        </div>
      </aside>

      {/* Active thread — full width on mobile, fills the rest on md+ */}
      <section
        className={`min-w-0 flex-1 flex-col ${chat.activeConversationId ? 'flex' : 'hidden md:flex'}`}
      >
        {chat.activeConversationId ? (
          <>
            <header className="flex items-center gap-3 border-b border-border-subtle px-4 py-3">
              <button
                type="button"
                onClick={chat.closeConversation}
                className="rounded-lg p-1.5 text-text-secondary transition-colors hover:bg-surface-hover hover:text-text-primary md:hidden"
                aria-label="Back to conversations"
              >
                <span className="material-symbols-outlined">arrow_back</span>
              </button>
              <Avatar src={activeConversation?.peer.avatarUrl ?? null} name={peerName} size="md" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-body-md font-medium text-text-primary">{peerName}</p>
                <SocketBadge status={chat.socketStatus} />
              </div>
            </header>

            {chat.lastError && (
              <div
                className="flex items-center gap-2 border-b border-border-subtle bg-error-bg px-4 py-2"
                role="alert"
              >
                <p className="min-w-0 flex-1 text-body-sm text-error">{chat.lastError}</p>
                <button
                  type="button"
                  onClick={chat.clearLastError}
                  className="rounded-lg p-1 text-error transition-colors hover:bg-error/10"
                  aria-label="Dismiss error"
                >
                  <span className="material-symbols-outlined text-icon-sm">close</span>
                </button>
              </div>
            )}

            <MessageThread
              messages={chat.messages}
              peerName={peerName}
              selfUserId={selfUserId}
              loading={chat.messagesLoading}
              nextCursor={chat.nextCursor}
              onLoadOlder={() => {
                void chat.loadOlder();
              }}
            />

            <ChatComposer
              disabled={false}
              socketWarning={socketWarning}
              onSendText={(body) => {
                void chat.sendText(body);
              }}
              onOpenVideoPicker={() => setVideoPickerOpen(true)}
            />
          </>
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
            <span className="material-symbols-outlined text-icon-3xl text-text-muted">forum</span>
            <p className="text-heading-sm text-text-primary">Select a conversation</p>
            <p className="max-w-modal-sm text-body-sm text-text-secondary">
              Choose a chat on the left or start a new one with “New message”.
            </p>
          </div>
        )}
      </section>

      <VideoPickerModal
        open={videoPickerOpen}
        onClose={() => setVideoPickerOpen(false)}
        onPick={(video) => {
          void chat.sendVideo(video);
        }}
      />

      <Modal
        open={newMessageOpen}
        onClose={closeNewMessageDialog}
        title="New message"
        size="sm"
      >
        <form onSubmit={handleStartConversation}>
          <Input
            label="User ID"
            value={newMessageUserId}
            onChange={(event) => setNewMessageUserId(event.target.value)}
            placeholder="e.g. 1f2e3d4c-…"
            hint="The user id is part of the profile URL (/profile/<user id>)."
            autoFocus
          />
          {newMessageError && (
            <p className="mt-2 text-body-sm text-error" role="alert">
              {newMessageError}
            </p>
          )}
          <div className="mt-6 flex justify-end gap-3">
            <Button variant="ghost" onClick={closeNewMessageDialog}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant="primary"
              loading={newMessageSubmitting}
              disabled={newMessageUserId.trim().length === 0}
            >
              Start chat
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
