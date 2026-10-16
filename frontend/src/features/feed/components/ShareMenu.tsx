import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Avatar, Icon } from '../../../core/ui';
import { useTranslation } from '../../../core/i18n';
import { logger } from '../../../core/logger';
import { fetchConversations, sendMessage } from '../../chat/api';
import type { ConversationDto } from '../../chat/types';
import { canNativeShare, countShare, tryNativeShare } from '../share';

/** Props for {@link ShareMenu}. */
export interface ShareMenuProps {
  /** Absolute URL to share. */
  url: string;
  /** Video title (native share payload, chat message body). */
  title?: string;
  /** Video id for "Send to chat"; when omitted the section is hidden. */
  videoId?: string;
  /** Called when the sheet should close. */
  onClose: () => void;
  /**
   * Called with the fresh share counter after a share action **completed**
   * (link copied, messenger opened, native share resolved, video sent to a
   * chat). Never called for opening/closing the sheet or a cancelled native
   * share. At most once per sheet instance.
   */
  onShared?: (shareCount: number | null) => void;
}

/** Row style shared by every option (design: 8px, hairline, dark hover). */
const optionClass =
  'flex w-full items-center gap-3 rounded-lg border border-hairline px-3 py-2.5 text-left text-body-sm text-text-primary transition-colors hover:border-hairline-strong hover:bg-surface-elevated disabled:opacity-60';

/**
 * Fallback share sheet, aligned with DESIGN(4).md (raised surface, hairline
 * border, 10px modal radius, sage as the only accent — no coloured blocks,
 * no drop shadows).
 *
 * The share counter is persisted exactly once per completed action: copy,
 * WhatsApp/Telegram/Email click, native share or "Send to chat". Merely
 * opening or closing the dialog counts nothing.
 */
export function ShareMenu({ url, title, videoId, onClose, onShared }: ShareMenuProps) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [conversations, setConversations] = useState<ConversationDto[] | null>(null);
  const [chatError, setChatError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [sendingId, setSendingId] = useState<string | null>(null);
  const countedRef = useRef(false);
  const nativeAvailable = useMemo(() => canNativeShare(), []);

  // The conversation loader is an effect dependency; reading `t` through a
  // ref keeps it stable so a language switch does not refetch the list.
  const translateRef = useRef(t);
  useEffect(() => {
    translateRef.current = t;
  }, [t]);

  // Escape closes the sheet.
  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose]);

  // Conversation list for "Send to chat" (loaded once per opened sheet).
  useEffect(() => {
    if (!videoId) return;
    let cancelled = false;
    void fetchConversations()
      .then((items) => {
        if (!cancelled) setConversations(items);
      })
      .catch((reason: unknown) => {
        if (!cancelled) {
          setConversations([]);
          setChatError(translateRef.current('share.error.load_chats'));
          logger.warn('[Swipe] ShareMenu', 'Failed to load conversations', reason);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [videoId]);

  /**
   * Persists the completed share exactly once per sheet instance. Additional
   * actions in the same sheet update the feedback but do not double-count.
   */
  const completeShare = useCallback(
    async (message: string) => {
      setFeedback(message);
      setError(null);
      if (countedRef.current) return;
      countedRef.current = true;
      const count = videoId ? await countShare(videoId) : null;
      onShared?.(count);
    },
    [onShared, videoId],
  );

  const handleCopy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      void completeShare(t('share.feedback.copied'));
    } catch (reason) {
      // Never swallow clipboard failures silently.
      logger.warn('[Swipe] ShareMenu', 'Clipboard write failed', reason);
      setFeedback(null);
      setError(t('share.error.copy'));
    }
  }, [completeShare, t, url]);

  const handleNativeShare = useCallback(async () => {
    const outcome = await tryNativeShare(url, title);
    if (outcome === 'shared') {
      void completeShare(t('share.feedback.shared'));
    } else if (outcome === 'unavailable') {
      setError(t('share.error.native_unavailable'));
    }
  }, [completeShare, t, title, url]);

  const handleSendToChat = useCallback(
    async (conversation: ConversationDto) => {
      if (!videoId || sendingId) return;
      setSendingId(conversation.id);
      setError(null);
      try {
        await sendMessage(conversation.id, { kind: 'video', videoId, body: title });
        void completeShare(t('share.feedback.sent', { name: conversation.peer.displayName }));
      } catch (reason) {
        logger.warn('[Swipe] ShareMenu', 'Sending the video to a chat failed', reason);
        setError(t('share.error.send', { name: conversation.peer.displayName }));
      } finally {
        setSendingId(null);
      }
    },
    [completeShare, sendingId, t, title, videoId],
  );

  const filteredConversations = useMemo(() => {
    if (!conversations) return [];
    const term = query.trim().toLowerCase();
    if (!term) return conversations;
    return conversations.filter((conversation) => {
      const name = conversation.peer.displayName.toLowerCase();
      const username = (conversation.peer.username ?? '').toLowerCase();
      return name.includes(term) || username.includes(term);
    });
  }, [conversations, query]);

  const whatsAppHref = `https://wa.me/?text=${encodeURIComponent(url)}`;
  const telegramHref = `https://t.me/share/url?url=${encodeURIComponent(url)}${
    title ? `&text=${encodeURIComponent(title)}` : ''
  }`;
  const mailHref = `mailto:?subject=${encodeURIComponent(title ?? t('share.mail_subject'))}&body=${encodeURIComponent(url)}`;

  return (
    <div className="fixed inset-0 z-modal flex items-center justify-center p-4" data-purpose="share-menu">
      <div className="absolute inset-0 bg-canvas/80" onClick={onClose} aria-hidden="true" />
      <div
        aria-label={t('share.title')}
        aria-modal="true"
        className="relative flex max-h-[85vh] w-full max-w-modal-sm animate-scale-in flex-col overflow-hidden rounded-modal border border-hairline bg-surface-raised"
        role="dialog"
      >
        <header className="flex shrink-0 items-center justify-between border-b border-hairline px-4 py-3">
          <strong className="text-body-md text-text-primary">{t('share.title')}</strong>
          <button
            aria-label={t('share.a11y.close')}
            className="flex h-9 w-9 items-center justify-center rounded-lg text-text-secondary transition-colors hover:bg-surface-elevated hover:text-text-primary"
            onClick={onClose}
            type="button"
          >
            <Icon name="close" />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto custom-scroll px-4 py-3">
          <p className="mb-3 break-all text-caption-sm text-text-secondary">{url}</p>

          <div className="flex flex-col gap-2">
            <button className={optionClass} onClick={() => void handleCopy()} type="button">
              <Icon name={copied ? 'check' : 'content_copy'} className={copied ? 'text-primary' : ''} />
              {copied ? t('share.copied') : t('share.copy_link')}
            </button>

            <a
              className={optionClass}
              href={whatsAppHref}
              onClick={() => void completeShare(t('share.feedback.whatsapp'))}
              rel="noopener noreferrer"
              target="_blank"
            >
              <Icon name="chat" />
              WhatsApp
            </a>

            <a
              className={optionClass}
              href={telegramHref}
              onClick={() => void completeShare(t('share.feedback.telegram'))}
              rel="noopener noreferrer"
              target="_blank"
            >
              <Icon name="send" />
              Telegram
            </a>

            <a
              className={optionClass}
              href={mailHref}
              onClick={() => void completeShare(t('share.feedback.email'))}
            >
              <Icon name="mail" />
              Email
            </a>

            {nativeAvailable && (
              <button className={optionClass} onClick={() => void handleNativeShare()} type="button">
                <Icon name="ios_share" />
                {t('share.native')}
              </button>
            )}
          </div>

          {videoId && (
            <section className="mt-4 border-t border-hairline pt-3">
              <strong className="text-caption-lg font-medium text-text-secondary">
                {t('share.send_to_chat')}
              </strong>
              <label className="relative mt-2 block">
                <Icon
                  name="search"
                  size={16}
                  className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-secondary"
                />
                <input
                  aria-label={t('share.search_chats')}
                  className="h-9 w-full rounded-lg border border-hairline bg-surface pl-9 pr-3 text-body-sm text-text-primary placeholder:text-text-muted focus:border-primary focus:outline-none"
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={t('share.search_chats')}
                  type="search"
                  value={query}
                />
              </label>

              {conversations === null ? (
                <p className="mt-2 text-caption-sm text-text-secondary">
                  {t('share.loading_chats')}
                </p>
              ) : filteredConversations.length === 0 ? (
                <p className="mt-2 text-caption-sm text-text-secondary">
                  {conversations.length === 0
                    ? t('share.empty.conversations')
                    : t('share.empty.matches')}
                </p>
              ) : (
                <ul className="mt-1 max-h-44 overflow-y-auto custom-scroll">
                  {filteredConversations.map((conversation) => (
                    <li key={conversation.id}>
                      <button
                        className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-surface-elevated disabled:opacity-60"
                        disabled={sendingId === conversation.id}
                        onClick={() => void handleSendToChat(conversation)}
                        type="button"
                      >
                        <Avatar
                          name={conversation.peer.displayName}
                          size="sm"
                          src={conversation.peer.avatarUrl}
                        />
                        <span className="min-w-0 flex-1">
                          <strong className="block truncate text-body-sm text-text-primary">
                            {conversation.peer.displayName}
                          </strong>
                          {conversation.peer.username && (
                            <span className="block truncate text-caption-sm text-text-secondary">
                              @{conversation.peer.username}
                            </span>
                          )}
                        </span>
                        {sendingId === conversation.id && (
                          <span className="shrink-0 text-caption-sm text-text-secondary">
                            {t('share.sending')}
                          </span>
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {chatError && <p className="mt-2 text-caption-sm text-error">{chatError}</p>}
            </section>
          )}
        </div>

        {(feedback || error) && (
          <footer className="shrink-0 border-t border-hairline px-4 py-2">
            {error ? (
              <p className="text-caption-sm text-error" role="alert">
                {error}
              </p>
            ) : (
              <p className="text-caption-sm text-primary" role="status">
                {feedback}
              </p>
            )}
          </footer>
        )}
      </div>
    </div>
  );
}
