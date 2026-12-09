use sqlx::SqlitePool;

use crate::features::social::error::SocialError;
use crate::features::social::repository::{self, FollowListEntry};

/// Default/maximum page size for the profile-mini lists.
pub const DEFAULT_LIST_LIMIT: i64 = 20;
pub const MAX_LIST_LIMIT: i64 = 50;

/// Default/maximum page size for the user search.
pub const DEFAULT_SEARCH_LIMIT: i64 = 10;
pub const MAX_SEARCH_LIMIT: i64 = 25;

/// Minimum length (after trimming) of a user search query.
pub const MIN_SEARCH_QUERY_CHARS: usize = 2;

/// 404s when the target user does not exist.
pub async fn ensure_user_exists(pool: &SqlitePool, user_id: &str) -> Result<(), SocialError> {
    if repository::user_exists(pool, user_id).await? {
        Ok(())
    } else {
        Err(SocialError::NotFound("User not found".to_string()))
    }
}

/// Parses a `"<created_at>:<user_id>"` keyset cursor.
pub fn parse_cursor(cursor: Option<&str>) -> Result<Option<(i64, &str)>, SocialError> {
    let Some(raw) = cursor else {
        return Ok(None);
    };

    let invalid = || SocialError::BadRequest("Invalid cursor".to_string());
    let (created_at, user_id) = raw.split_once(':').ok_or_else(invalid)?;
    let created_at = created_at.parse::<i64>().map_err(|_| invalid())?;

    if user_id.is_empty() {
        return Err(invalid());
    }

    Ok(Some((created_at, user_id)))
}

/// Pops the look-ahead row and derives the next page cursor from the last
/// returned entry.
pub fn maybe_next_cursor(entries: &mut Vec<FollowListEntry>, limit: i64) -> Option<String> {
    if entries.len() as i64 <= limit {
        return None;
    }

    entries.pop();
    entries
        .last()
        .map(|entry| format!("{}:{}", entry.created_at, entry.id))
}

/// Canonical friendship pair: `user_low < user_high` (schema CHECK).
pub fn ordered_pair(a: &str, b: &str) -> (String, String) {
    if a < b {
        (a.to_string(), b.to_string())
    } else {
        (b.to_string(), a.to_string())
    }
}
