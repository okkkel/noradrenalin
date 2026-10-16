/**
 * "Message" button for foreign profiles (friends feature).
 *
 * Foundation stub: a disabled button. Props are frozen
 * (`{ userId, size?: 'sm'|'md', className? }`, wave-2 CONTRACTS.md addendum);
 * agent C1 implements the conversation start + navigation, agent C2 mounts it
 * on foreign profiles.
 */

import { Button } from '../../../core/ui';

export interface MessageButtonProps {
  userId: string;
  size?: 'sm' | 'md';
  className?: string;
}

export function MessageButton({ userId, size = 'md', className }: MessageButtonProps) {
  return (
    <Button variant="primary" size={size} className={className} data-user-id={userId} disabled>
      Message
    </Button>
  );
}
