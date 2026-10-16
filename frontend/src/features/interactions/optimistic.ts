import type { ReactionSlot } from './types';

/** Stats snapshot rendered by the interaction rail. */
export interface RailStats {
  likeCount: number;
  dislikeCount: number;
  shareCount: number;
  commentCount: number;
  myReaction: 'like' | 'dislike' | null;
}

/**
 * Pure optimistic reducer: applies one reaction toggle to a stats snapshot.
 *
 * Like and dislike are mutually exclusive (server contract), so activating a
 * slot removes the opposite one; counts never go below zero.
 */
export function applyOptimisticReaction(
  stats: RailStats,
  slot: ReactionSlot,
  nextActive: boolean,
): RailStats {
  let likeCount = stats.likeCount;
  let dislikeCount = stats.dislikeCount;
  let myReaction = stats.myReaction;

  if (slot === 'like') {
    if (nextActive && myReaction !== 'like') {
      likeCount += 1;
      if (myReaction === 'dislike') dislikeCount -= 1;
      myReaction = 'like';
    } else if (!nextActive && myReaction === 'like') {
      likeCount -= 1;
      myReaction = null;
    }
  } else if (nextActive && myReaction !== 'dislike') {
    dislikeCount += 1;
    if (myReaction === 'like') likeCount -= 1;
    myReaction = 'dislike';
  } else if (!nextActive && myReaction === 'dislike') {
    dislikeCount -= 1;
    myReaction = null;
  }

  return {
    ...stats,
    likeCount: Math.max(likeCount, 0),
    dislikeCount: Math.max(dislikeCount, 0),
    myReaction,
  };
}
