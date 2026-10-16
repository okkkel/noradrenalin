/**
 * "Message" button for foreign profiles (friends feature).
 *
 * Klick → idempotentes `POST /api/chat/conversations` → `/messages/{id}`.
 * Fehler (z. B. 403 DM-Policy) werden inline unter dem Button gemeldet; die
 * Props bleiben wie in der Foundation eingefroren
 * (`{ userId, size?: 'sm'|'md', className? }`, CONTRACTS.md §13.4).
 */

import { Button, Icon } from '../../../core/ui';
import { useTranslation } from '../../../core/i18n';
import { useStartConversation } from '../hooks/useStartConversation';

export interface MessageButtonProps {
  userId: string;
  size?: 'sm' | 'md';
  className?: string;
}

export function MessageButton({ userId, size = 'md', className }: MessageButtonProps) {
  const { t } = useTranslation();
  const { start, starting, error } = useStartConversation();

  return (
    <span className="inline-flex flex-col items-stretch gap-1">
      <Button
        variant="primary"
        size={size}
        className={className}
        data-user-id={userId}
        loading={starting}
        leftIcon={<Icon name="chat_bubble" size={size === 'sm' ? 16 : 18} />}
        onClick={() => void start(userId)}
      >
        {t('friends.action.message')}
      </Button>
      {error && (
        <span className="text-caption-sm text-error" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}
