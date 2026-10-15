/**
 * Message thread of the messages page: bubbles, video messages and
 * sent → delivered → read check marks for own messages.
 */

import { useEffect, useRef } from 'react';

import { Button } from '../../../components/ui';
import { formatClock } from '../chatFormat';
import { receiptTicks, type ReceiptTicks } from '../chatState';
import type { MessageDto } from '../types';

export interface MessageThreadProps {
  messages: MessageDto[];
  peerName: string;
  selfUserId: string;
  loading: boolean;
  nextCursor: string | null;
  onLoadOlder: () => void;
}

/** Check-mark icons for own messages. */
function Ticks({ ticks }: { ticks: ReceiptTicks }) {
  if (ticks === 'sent') {
    return (
      <span
        className="material-symbols-outlined text-icon-sm opacity-60"
        title="Sent"
        aria-label="Sent"
      >
        check
      </span>
    );
  }
  if (ticks === 'delivered') {
    return (
      <span
        className="material-symbols-outlined text-icon-sm opacity-70"
        title="Delivered"
        aria-label="Delivered"
      >
        done_all
      </span>
    );
  }
  return (
    <span
      className="material-symbols-outlined text-icon-sm"
      title="Read"
      aria-label="Read"
    >
      done_all
    </span>
  );
}

export function MessageThread({
  messages,
  peerName,
  selfUserId,
  loading,
  nextCursor,
  onLoadOlder,
}: MessageThreadProps) {
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [messages.length]);

  if (loading) {
    return (
      <div className="flex flex-1 items-center justify-center text-body-sm text-text-secondary" role="status">
        Loading messages…
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto p-4">
      {nextCursor && (
        <div className="mb-4 flex justify-center">
          <Button variant="ghost" size="sm" onClick={onLoadOlder}>
            Load older messages
          </Button>
        </div>
      )}

      {messages.length === 0 && (
        <p className="py-8 text-center text-body-sm text-text-secondary">
          Say hi to {peerName} — messages are delivered in real time.
        </p>
      )}

      <ul className="space-y-3">
        {messages.map((message) => {
          const own = message.senderId === selfUserId;
          const ticks = receiptTicks(message, selfUserId);
          return (
            <li key={message.id} className={`flex ${own ? 'justify-end' : 'justify-start'}`}>
              <div
                className={`max-w-[75%] rounded-2xl px-3.5 py-2 ${
                  own
                    ? 'bg-primary text-text-inverse'
                    : 'bg-surface-high text-text-primary'
                }`}
              >
                {message.kind === 'video' && message.video && (
                  <div className="mb-1 overflow-hidden rounded-xl bg-black/20">
                    {message.video.thumbnailUrl ? (
                      <img
                        src={message.video.thumbnailUrl}
                        alt={message.video.title}
                        className="aspect-video w-56 object-cover"
                      />
                    ) : (
                      <div className="flex aspect-video w-56 items-center justify-center">
                        <span className="material-symbols-outlined text-3xl">movie</span>
                      </div>
                    )}
                    <p className="truncate px-2 py-1.5 text-caption-md font-medium">
                      {message.video.title}
                    </p>
                  </div>
                )}
                {message.body && (
                  <p className="whitespace-pre-wrap break-words text-body-sm">{message.body}</p>
                )}
                <div
                  className={`mt-1 flex items-center justify-end gap-1 ${
                    own ? 'text-text-inverse/70' : 'text-text-secondary'
                  }`}
                >
                  <span className="text-caption-xs">{formatClock(message.createdAt)}</span>
                  {ticks && <Ticks ticks={ticks} />}
                </div>
              </div>
            </li>
          );
        })}
      </ul>
      <div ref={bottomRef} />
    </div>
  );
}
