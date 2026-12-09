use sqlx::SqlitePool;
use tracing::instrument;

use crate::features::social::error::SocialError;
use crate::features::social::repository;
use crate::features::social::types::UserSearchItem;

use super::common;

/// Searches non-banned users by username or display name.
#[instrument(skip(pool))]
pub async fn search_users(
    pool: &SqlitePool,
    q: &str,
    limit: Option<i64>,
) -> Result<Vec<UserSearchItem>, SocialError> {
    let q = q.trim();
    if q.chars().count() < common::MIN_SEARCH_QUERY_CHARS {
        return Err(SocialError::BadRequest(format!(
            "Search query must be at least {} characters",
            common::MIN_SEARCH_QUERY_CHARS
        )));
    }

    let limit = limit
        .unwrap_or(common::DEFAULT_SEARCH_LIMIT)
        .clamp(1, common::MAX_SEARCH_LIMIT);
    let pattern = format!("%{}%", crate::core::validation::escape_like(q));

    Ok(repository::search_users(pool, &pattern, q, limit).await?)
}
