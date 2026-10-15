/**
 * Composer of the active chat thread: text input, video picker button and
 * connection hint.
 */

import { useState, type FormEvent, type KeyboardEvent } from 'react';

export interface ChatComposerProps {
  disabled: boolean;
  /** Placeholder hint while the socket is reconnecting. */
  socketWarning: string | null;
  onSendText: (body: string) => void;
  onOpenVideoPicker: () => void;
}

export function ChatComposer({
  disabled,
  socketWarning,
  onSendText,
  onOpenVideoPicker,
}: ChatComposerProps) {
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
    <form className="border-t border-border-subtle p-3" onSubmit={handleSubmit}>
      {socketWarning && (
        <p className="mb-2 text-caption-md text-warning" role="status">
          {socketWarning}
        </p>
      )}
      <div className="flex items-end gap-2">
        <button
          type="button"
          onClick={onOpenVideoPicker}
          disabled={disabled}
          className="rounded-xl p-2.5 text-text-secondary transition-colors hover:bg-surface-hover hover:text-text-primary disabled:opacity-50"
          aria-label="Send a video"
          title="Send a video"
        >
          <span className="material-symbols-outlined">movie</span>
        </button>
        <textarea
          value={value}
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={handleKeyDown}
          disabled={disabled}
          rows={1}
          placeholder="Write a message…"
          className="max-h-32 min-h-[42px] flex-1 resize-none rounded-xl border border-border-default bg-surface-high px-3 py-2.5 text-body-sm text-text-primary placeholder:text-text-secondary focus:border-transparent focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-50"
          aria-label="Message"
        />
        <button
          type="submit"
          disabled={disabled || value.trim().length === 0}
          className="rounded-xl bg-primary p-2.5 text-text-inverse transition-colors hover:bg-primary-hover disabled:opacity-50"
          aria-label="Send message"
        >
          <span className="material-symbols-outlined">send</span>
        </button>
      </div>
    </form>
  );
}
