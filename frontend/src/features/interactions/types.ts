/**
 * API DTOs for the interactions feature.
 *
 * Wire shapes are frozen in `CONTRACTS.md` (camelCase, produced by the Rust
 * handlers in `backend/src/features/interactions/types.rs`).
 */

/** The current viewer's own reaction on a video. */
export type MyReaction = 'like' | 'dislike' | null;

/** Reaction slot addressed by the toggle endpoints. */
export type ReactionSlot = 'like' | 'dislike';

/** Response of `POST/DELETE /api/videos/{id}/like` and `.../dislike`. */
export interface ReactionResponse {
  likeCount: number;
  dislikeCount: number;
  liked: boolean;
  disliked: boolean;
}

/** Response of `POST /api/videos/{id}/share`. */
export interface ShareResponse {
  shareCount: number;
  shareUrl: string;
}

/** Response of `POST /api/videos/{id}/view` (server-side dedup window). */
export interface ViewCountResponse {
  viewCount: number;
}

/**
 * Interaction snapshot rendered by the interaction rail.
 *
 * This is the single source for the shared interaction fields; the stats
 * endpoint response below extends it with the view counter.
 */
export interface InteractionStats {
  likeCount: number;
  dislikeCount: number;
  shareCount: number;
  commentCount: number;
  myReaction: MyReaction;
  /** Wave-2 addendum: viewer's bookmark state (`GET /stats`). */
  saved?: boolean;
  /**
   * Total number of saves. Added by the backend alongside `saved`; optional so
   * the rail renders `0` until the field is delivered (no hard dependency).
   */
  savesCount?: number;
}

/** Response of `GET /api/videos/{id}/stats`. */
export interface VideoStatsResponse extends InteractionStats {
  viewCount: number;
}
