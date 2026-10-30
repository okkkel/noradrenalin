//! Content repository facade (re-exports `common`/`discover`/`feed`/`lists`/
//! `trends` submodules).
//!
//! # TODO (audit B18 — "No DI / mockability")
//! Repositories are currently free functions over `SqlitePool`. The intended
//! design is a single `ContentRepository` trait (documentation-only for now;
//! no refactor yet) that the Sqlite-backed implementation implements. Pure
//! helpers (`split_tags`, `resolve_public_base_url`, `build_share_url`) stay
//! free functions — they have no DB dependency.
//!
//! ```rust,ignore
//! use async_trait::async_trait;
//!
//! #[async_trait]
//! pub trait ContentRepository: Send + Sync {
//!     async fn get_ranked_feed(
//!         &self, viewer_id: &str, following_only: bool, weights: FeedWeights,
//!         ref_ts: i64, cursor: Option<&ScoreCursor>, share_base: &str, limit: i64,
//!     ) -> Result<Vec<ScoredFeedVideo>, sqlx::Error>;
//!     async fn search_videos(
//!         &self, viewer_id: &str, pattern: &str, cursor: Option<(i64, &str)>,
//!         share_base: &str, limit: i64,
//!     ) -> Result<Vec<FeedVideo>, sqlx::Error>;
//!     async fn get_trending_tags(
//!         &self, since_ts: i64, limit: i64,
//!     ) -> Result<Vec<TrendItem>, sqlx::Error>;
//!     async fn list_saved_videos(
//!         &self, user_id: &str, cursor: Option<(i64, String)>,
//!         share_base: &str, limit: i64,
//!     ) -> Result<Vec<ListedVideo>, sqlx::Error>;
//!     async fn list_liked_videos(
//!         &self, user_id: &str, cursor: Option<(i64, String)>,
//!         share_base: &str, limit: i64,
//!     ) -> Result<Vec<ListedVideo>, sqlx::Error>;
//! }
//!
//! // pub struct SqliteContentRepository { pool: SqlitePool }
//! // impl ContentRepository for SqliteContentRepository { ... }
//! ```
//!
//! Migration is deliberately deferred. See `ARCHITECTURE_AUDIT.md` (B18,
//! "documented, deferred").

mod common;
mod discover;
mod feed;
mod lists;
mod trends;

pub use common::*;
pub use discover::*;
pub use feed::*;
pub use lists::*;
pub use trends::*;

use sqlx::SqlitePool;

#[cfg(test)]
mod tests;
