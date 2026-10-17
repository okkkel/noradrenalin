/**
 * Starts (or reuses) a 1:1 conversation and navigates to it.
 *
 * Shared by the profile `MessageButton` and the friends list rows so the DM
 * entry point behaves identically everywhere: idempotent create, backend
 * errors (DM policy, self-conversation) surfaced as a **themed toast** —
 * never as raw JSON inline — with known server texts mapped onto i18n keys.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { useTranslation } from '../../../core/i18n';
import { useToast } from '../../../core/ui';
import { logger } from '../../../core/logger';
import { createConversation } from '../../chat/api';
import { apiErrorMessage } from '../utils/errorMessages';

export interface UseStartConversationResult {
  /** Creates the conversation and navigates to `/messages/:id`. */
  start: (userId: string) => Promise<void>;
  /** True while the request is in flight (button loading state). */
  starting: boolean;
}

export function useStartConversation(): UseStartConversationResult {
  const navigate = useNavigate();
  const toast = useToast();
  const [starting, setStarting] = useState(false);

  // Latest translator for fallback copy; the ref keeps `start` stable.
  const { t } = useTranslation();
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  }, [t]);

  const start = useCallback(
    async (userId: string) => {
      setStarting(true);
      try {
        const conversationId = await createConversation(userId);
        navigate(`/messages/${conversationId}`);
      } catch (reason) {
        const { message, details } = apiErrorMessage(
          tRef.current,
          reason,
          'chat.error.start_conversation'
        );
        toast.error(message, { details });
        logger.warn('[Swipe] useStartConversation', 'Starting conversation failed', reason);
      } finally {
        setStarting(false);
      }
    },
    [navigate, toast]
  );

  return { start, starting };
}
