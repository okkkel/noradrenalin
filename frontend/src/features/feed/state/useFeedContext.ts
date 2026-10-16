import { useContext } from 'react';
import { FeedContext, type FeedContextValue } from './FeedContext';

/**
 * Hook for accessing the feed context.
 * Throws a descriptive error when used outside a FeedProvider.
 */
export function useFeedContext(): FeedContextValue {
  const ctx = useContext(FeedContext);
  if (!ctx) {
    throw new Error('useFeedContext must be used within FeedProvider');
  }
  return ctx;
}
