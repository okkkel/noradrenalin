/**
 * Composer of the active chat thread: text input, video picker button and
 * send button.
 *
 * Enter sends, Shift+Enter inserts a line break. The reconnect state is a
 * discreet caption above the controls (no banner).
 */

import { useState, type FormEvent, type KeyboardEvent } from 'react';

import { useTranslation } from '../../../core/i18n';
import { Icon } from '../../../core/ui';

export interface ChatComposerProps {
  disabled: boolean;
  /** Discreet hint while the socket is reconnecting (`null` when connected). */
  socketWarning: string | null;
  /**
   * Discreet hint while the peer has no E2E key and messages are sent as
   * plaintext (`null` when the thread is encrypted or the state is unknown).
   */
  encryptionWarning: string | null;
  onSendText: (body: string) => void;
  onOpenVideoPicker: () => void;
}

export function ChatComposer({
  disabled,
  socketWarning,
  encryptionWarning,
  onSendText,
  onOpenVideoPicker,
}: ChatComposerProps) {
  const { t } = useTranslation();
  const [value, setValue] = useState('');

  function submit() {
    const text = value.trim();
    if (!text || disabled) return;
    onSendText(text);
    setValue('');
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    submit();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      submit();
    }
  }

  return (
    <form className="border-t border-border-subtle bg-surface-low px-3 py-2.5" onSubmit={handleSubmit}>
      {socketWarning && (
        <p className="mb-1.5 px-1 text-caption-sm text-text-muted" role="status">
          {socketWarning}
        </p>
      )}
      {encryptionWarning && (
        <p
          className="mb-1.5 flex items-center gap-1 px-1 text-caption-sm text-text-muted"
          role="status"
        >
          <Icon name="lock_open" size={14} />
          {encryptionWarning}
        </p>
      )}
      <div className="flex items-end gap-2">
        <button
          type="button"
          onClick={onOpenVideoPicker}
          disabled={disabled}
          className="icon-btn icon-btn--md"
          aria-label={t('chat.composer.send_video')}
          title={t('chat.composer.send_video')}
        >
          <Icon name="movie" />
        </button>
        <textarea
          value={value}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={handleKeyDown}
          disabled={disabled}
          rows={1}
          placeholder={t('chat.composer.placeholder')}
          className="max-h-32 min-h-10 flex-1 resize-none rounded-lg border border-border-subtle bg-surface-raised px-3 py-2.5 text-body-sm text-text-primary placeholder:text-text-muted focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary disabled:opacity-50"
          aria-label={t('chat.composer.aria')}
        />
        <button
          type="submit"
          disabled={disabled || value.trim().length === 0}
          className="inline-flex h-10 items-center gap-1.5 rounded-md bg-primary px-4 text-caption-md font-semibold text-on-primary transition-colors hover:bg-on-primary-container disabled:opacity-50"
          aria-label={t('chat.composer.send')}
          title={t('chat.composer.send')}
        >
          <Icon name="send" size={18} />
          {t('chat.composer.send')}
        </button>
      </div>
    </form>
  );
}
