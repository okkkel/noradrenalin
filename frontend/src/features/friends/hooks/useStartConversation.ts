/**
 * Starts (or reuses) a 1:1 conversation and navigates to it.
 *
 * Shared by the profile `MessageButton` and the friends list rows so the DM
 * entry point behaves identically everywhere (idempotent create, 403
 * DM-policy errors surfaced inline, no token/PII logging).
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { useTranslation } from '../../../core/i18n';
import { logger } from '../../../core/logger';
import { createConversation } from '../../chat/api';

export interface UseStartConversationResult {
  /** Creates the conversation and navigates to `/messages/:id`. */
  start: (userId: string) => Promise<void>;
  /** True while the request is in flight (button loading state). */
  starting: boolean;
  /** Human-readable error of the last failed attempt. */
  error: string | null;
  clearError: () => void;
}

export function useStartConversation(): UseStartConversationResult {
  const navigate = useNavigate();
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Latest translator for fallback copy; the ref keeps `start` stable.
  const { t } = useTranslation();
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  }, [t]);

  const start = useCallback(
    async (userId: string) => {
      setStarting(true);
      setError(null);
      try {
        const conversationId = await createConversation(userId);
        navigate(`/messages/${conversationId}`);
      } catch (reason) {
        const message =
          reason instanceof Error && reason.message
            ? reason.message
            : tRef.current('chat.error.start_conversation');
        setError(message);
        logger.warn('[Swipe] useStartConversation', 'Starting conversation failed', reason);
      } finally {
        setStarting(false);
      }
    },
    [navigate],
  );

  const clearError = useCallback(() => setError(null), []);

  return { start, starting, error, clearError };
}
