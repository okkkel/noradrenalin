use sqlx::SqlitePool;
use tracing::instrument;

use crate::features::content::types::VideoAuthor;
use crate::features::social::error::SocialError;
use crate::features::social::repository::{self, FollowListEntry};
use crate::features::social::types::{
    FollowResponse, FriendRequestsResponse, FriendshipStatusResponse, UserListQuery, UserListResponse,
    UserSearchItem,
};

/// Default/maximum page size for the profile-mini lists.
const DEFAULT_LIST_LIMIT: i64 = 20;
const MAX_LIST_LIMIT: i64 = 50;

/// Default/maximum page size for the user search.
const DEFAULT_SEARCH_LIMIT: i64 = 10;
const MAX_SEARCH_LIMIT: i64 = 25;

/// Minimum length (after trimming) of a user search query.
const MIN_SEARCH_QUERY_CHARS: usize = 2;

/// Follows `target_id` on behalf of `viewer_id`. Idempotent: following twice
/// yields the same response; the `follows` CHECK forbids self-follows, so that
/// case is rejected early with a 400.
#[instrument(skip(pool))]
pub async fn follow_user(
    pool: &SqlitePool,
    viewer_id: &str,
    target_id: &str,
) -> Result<FollowResponse, SocialError> {
    if viewer_id == target_id {
        return Err(SocialError::BadRequest(
            "You cannot follow yourself".to_string(),
        ));
    }
    ensure_user_exists(pool, target_id).await?;

    repository::follow(pool, viewer_id, target_id).await?;
    let followers_count = repository::count_followers(pool, target_id).await?;

    Ok(FollowResponse {
        is_following: true,
        followers_count,
    })
}

/// Unfollows `target_id` on behalf of `viewer_id`. Idempotent: unfollowing
/// again (or without an existing edge) yields the same response.
#[instrument(skip(pool))]
pub async fn unfollow_user(
    pool: &SqlitePool,
    viewer_id: &str,
    target_id: &str,
) -> Result<FollowResponse, SocialError> {
    if viewer_id == target_id {
        return Err(SocialError::BadRequest(
            "You cannot unfollow yourself".to_string(),
        ));
    }
    ensure_user_exists(pool, target_id).await?;

    repository::unfollow(pool, viewer_id, target_id).await?;
    let followers_count = repository::count_followers(pool, target_id).await?;

    Ok(FollowResponse {
        is_following: false,
        followers_count,
    })
}

/// Lists followers of `user_id` with `(created_at, id)` keyset pagination.
#[instrument(skip(pool, query))]
pub async fn list_followers(
    pool: &SqlitePool,
    viewer_id: &str,
    user_id: &str,
    query: UserListQuery,
) -> Result<UserListResponse, SocialError> {
    ensure_user_exists(pool, user_id).await?;

    let cursor = parse_cursor(query.cursor.as_deref())?;
    let limit = query.limit.unwrap_or(DEFAULT_LIST_LIMIT).clamp(1, MAX_LIST_LIMIT);

    let mut entries =
        repository::list_followers(pool, viewer_id, user_id, cursor, limit + 1).await?;
    let next_cursor = maybe_next_cursor(&mut entries, limit);

    Ok(UserListResponse {
        users: entries
            .into_iter()
            .map(FollowListEntry::into_author)
            .collect(),
        next_cursor,
    })
}

/// Lists the users that `user_id` follows (same pagination contract).
#[instrument(skip(pool, query))]
pub async fn list_following(
    pool: &SqlitePool,
    viewer_id: &str,
    user_id: &str,
    query: UserListQuery,
) -> Result<UserListResponse, SocialError> {
    ensure_user_exists(pool, user_id).await?;

    let cursor = parse_cursor(query.cursor.as_deref())?;
    let limit = query.limit.unwrap_or(DEFAULT_LIST_LIMIT).clamp(1, MAX_LIST_LIMIT);

    let mut entries =
        repository::list_following(pool, viewer_id, user_id, cursor, limit + 1).await?;
    let next_cursor = maybe_next_cursor(&mut entries, limit);

    Ok(UserListResponse {
        users: entries
            .into_iter()
            .map(FollowListEntry::into_author)
            .collect(),
        next_cursor,
    })
}

/// Searches non-banned users by username or display name.
///
/// Frozen shape (`[{ id, username, displayName, avatarUrl }]`) — consumed by
/// @-mentions. Queries shorter than 2 characters are rejected with a 400.
#[instrument(skip(pool))]
pub async fn search_users(
    pool: &SqlitePool,
    q: &str,
    limit: Option<i64>,
) -> Result<Vec<UserSearchItem>, SocialError> {
    let q = q.trim();
    if q.chars().count() < MIN_SEARCH_QUERY_CHARS {
        return Err(SocialError::BadRequest(format!(
            "Search query must be at least {MIN_SEARCH_QUERY_CHARS} characters"
        )));
    }

    let limit = limit.unwrap_or(DEFAULT_SEARCH_LIMIT).clamp(1, MAX_SEARCH_LIMIT);
    let pattern = format!("%{}%", escape_like(q));

    Ok(repository::search_users(pool, &pattern, q, limit).await?)
}

/// Lists the accepted friends of the viewer.
#[instrument(skip(pool))]
pub async fn list_friends(
    pool: &SqlitePool,
    viewer_id: &str,
) -> Result<UserListResponse, SocialError> {
    let users: Vec<VideoAuthor> = repository::list_friends(pool, viewer_id).await?;
    Ok(UserListResponse {
        users,
        next_cursor: None,
    })
}

/// Lists incoming pending friend requests for the viewer.
#[instrument(skip(pool))]
pub async fn list_friend_requests(
    pool: &SqlitePool,
    viewer_id: &str,
) -> Result<FriendRequestsResponse, SocialError> {
    Ok(FriendRequestsResponse {
        requests: repository::list_incoming_requests(pool, viewer_id).await?,
    })
}

/// Sends a friend request. Idempotent: a pending request stays pending, an
/// accepted friendship stays accepted; only a declined request is re-opened.
#[instrument(skip(pool))]
pub async fn request_friend(
    pool: &SqlitePool,
    viewer_id: &str,
    target_id: &str,
) -> Result<FriendshipStatusResponse, SocialError> {
    if viewer_id == target_id {
        return Err(SocialError::BadRequest(
            "You cannot send a friend request to yourself".to_string(),
        ));
    }
    ensure_user_exists(pool, target_id).await?;

    let (user_low, user_high) = ordered_pair(viewer_id, target_id);
    let status = match repository::find_friendship(pool, &user_low, &user_high).await? {
        Some(row) if row.status == "accepted" => "accepted",
        Some(row) if row.status == "pending" => "pending",
        _ => {
            repository::open_friend_request(pool, &user_low, &user_high, viewer_id).await?;
            "pending"
        }
    };

    Ok(FriendshipStatusResponse {
        user_id: target_id.to_string(),
        status: status.to_string(),
    })
}

/// Accepts an incoming request. `requester_id` is the user id of the requester
/// (the `{id}` path parameter). Only the recipient may accept; repeated
/// accepts are idempotent.
#[instrument(skip(pool))]
pub async fn accept_friend_request(
    pool: &SqlitePool,
    viewer_id: &str,
    requester_id: &str,
) -> Result<FriendshipStatusResponse, SocialError> {
    if viewer_id == requester_id {
        return Err(SocialError::Forbidden(
            "Only the recipient can accept a friend request".to_string(),
        ));
    }

    let (user_low, user_high) = ordered_pair(viewer_id, requester_id);
    let row = repository::find_friendship(pool, &user_low, &user_high)
        .await?
        .ok_or_else(|| SocialError::NotFound("Friend request not found".to_string()))?;

    if row.requested_by != requester_id {
        return Err(SocialError::Forbidden(
            "Only the recipient can accept a friend request".to_string(),
        ));
    }

    match row.status.as_str() {
        "accepted" => {} // Idempotent re-accept.
        "pending" => {
            repository::set_friendship_status(pool, &user_low, &user_high, "accepted").await?
        }
        _ => {
            return Err(SocialError::Conflict(
                "Friend request is no longer pending".to_string(),
            ));
        }
    }

    Ok(FriendshipStatusResponse {
        user_id: requester_id.to_string(),
        status: "accepted".to_string(),
    })
}

/// Declines an incoming request. Only the recipient may decline; repeated
/// declines are idempotent. Declining an accepted friendship is a 409.
#[instrument(skip(pool))]
pub async fn decline_friend_request(
    pool: &SqlitePool,
    viewer_id: &str,
    requester_id: &str,
) -> Result<FriendshipStatusResponse, SocialError> {
    if viewer_id == requester_id {
        return Err(SocialError::Forbidden(
            "Only the recipient can decline a friend request".to_string(),
        ));
    }

    let (user_low, user_high) = ordered_pair(viewer_id, requester_id);
    let row = repository::find_friendship(pool, &user_low, &user_high)
        .await?
        .ok_or_else(|| SocialError::NotFound("Friend request not found".to_string()))?;

    if row.requested_by != requester_id {
        return Err(SocialError::Forbidden(
            "Only the recipient can decline a friend request".to_string(),
        ));
    }

    match row.status.as_str() {
        "declined" => {} // Idempotent re-decline.
        "accepted" => {
            return Err(SocialError::Conflict(
                "You are already friends with this user".to_string(),
            ));
        }
        _ => {
            repository::set_friendship_status(pool, &user_low, &user_high, "declined").await?
        }
    }

    Ok(FriendshipStatusResponse {
        user_id: requester_id.to_string(),
        status: "declined".to_string(),
    })
}

/// 404s when the target user does not exist.
async fn ensure_user_exists(pool: &SqlitePool, user_id: &str) -> Result<(), SocialError> {
    if repository::user_exists(pool, user_id).await? {
        Ok(())
    } else {
        Err(SocialError::NotFound("User not found".to_string()))
    }
}

/// Parses a `"<created_at>:<user_id>"` keyset cursor.
fn parse_cursor(cursor: Option<&str>) -> Result<Option<(i64, &str)>, SocialError> {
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
fn maybe_next_cursor(entries: &mut Vec<FollowListEntry>, limit: i64) -> Option<String> {
    if entries.len() as i64 <= limit {
        return None;
    }

    entries.pop();
    entries
        .last()
        .map(|entry| format!("{}:{}", entry.created_at, entry.id))
}

/// Canonical friendship pair: `user_low < user_high` (schema CHECK).
fn ordered_pair(a: &str, b: &str) -> (String, String) {
    if a < b {
        (a.to_string(), b.to_string())
    } else {
        (b.to_string(), a.to_string())
    }
}

/// Escapes LIKE wildcards so user input matches literally (`ESCAPE '\'`).
fn escape_like(input: &str) -> String {
    input
        .replace('\\', "\\\\")
        .replace('%', "\\%")
        .replace('_', "\\_")
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn seed_user(pool: &SqlitePool, id: &str, name: &str, username: Option<&str>) {
        sqlx::query!(
            r#"
            INSERT INTO users (id, google_id, email, name, username)
            VALUES (?, ?, ?, ?, ?)
            "#,
            id,
            format!("google-{id}"),
            format!("{id}@example.com"),
            name,
            username
        )
        .execute(pool)
        .await
        .expect("seed user");
    }

    /// Inserts a follow edge with an explicit timestamp (for tie cases).
    async fn seed_follow(pool: &SqlitePool, follower: &str, following: &str, created_at: i64) {
        sqlx::query!(
            "INSERT INTO follows (follower_id, following_id, created_at) VALUES (?, ?, ?)",
            follower,
            following,
            created_at
        )
        .execute(pool)
        .await
        .expect("seed follow");
    }

    #[sqlx::test]
    async fn test_follow_unfollow_are_idempotent(pool: SqlitePool) {
        seed_user(&pool, "viewer", "Viewer", Some("viewer")).await;
        seed_user(&pool, "target", "Target", Some("target")).await;

        let first = follow_user(&pool, "viewer", "target").await.expect("follow");
        assert!(first.is_following);
        assert_eq!(first.followers_count, 1);

        let second = follow_user(&pool, "viewer", "target").await.expect("follow again");
        assert_eq!(second.followers_count, 1, "duplicate follow must not count twice");

        let unfollowed = unfollow_user(&pool, "viewer", "target").await.expect("unfollow");
        assert!(!unfollowed.is_following);
        assert_eq!(unfollowed.followers_count, 0);

        let again = unfollow_user(&pool, "viewer", "target").await.expect("unfollow again");
        assert_eq!(again.followers_count, 0, "duplicate unfollow must stay at zero");
    }

    #[sqlx::test]
    async fn test_follow_rejects_self_and_missing_target(pool: SqlitePool) {
        seed_user(&pool, "viewer", "Viewer", Some("viewer")).await;

        let self_follow = follow_user(&pool, "viewer", "viewer").await;
        assert!(matches!(self_follow, Err(SocialError::BadRequest(_))));

        let missing = follow_user(&pool, "viewer", "ghost").await;
        assert!(matches!(missing, Err(SocialError::NotFound(_))));
    }

    #[sqlx::test]
    async fn test_follower_list_pagination_has_no_duplicates_on_ties(pool: SqlitePool) {
        seed_user(&pool, "viewer", "Viewer", Some("viewer")).await;
        seed_user(&pool, "target", "Target", Some("target")).await;
        for id in ["u1", "u2", "u3"] {
            seed_user(&pool, id, id, Some(id)).await;
            // Identical timestamps: the tie-breaker on id must keep the pages disjoint.
            seed_follow(&pool, id, "target", 1_000).await;
        }
        // The viewer follows u2: the flag must be reflected in the list.
        seed_follow(&pool, "viewer", "u2", 999).await;

        let first = list_followers(
            &pool,
            "viewer",
            "target",
            UserListQuery {
                cursor: None,
                limit: Some(2),
            },
        )
        .await
        .expect("first page");
        let ids: Vec<_> = first.users.iter().map(|u| u.id.as_str()).collect();
        assert_eq!(ids, vec!["u3", "u2"], "newest/id order");
        assert_eq!(first.users[1].is_following, Some(true));
        let cursor = first.next_cursor.expect("cursor expected");

        let second = list_followers(
            &pool,
            "viewer",
            "target",
            UserListQuery {
                cursor: Some(cursor),
                limit: Some(2),
            },
        )
        .await
        .expect("second page");
        let ids: Vec<_> = second.users.iter().map(|u| u.id.as_str()).collect();
        assert_eq!(ids, vec!["u1"]);
        assert!(second.next_cursor.is_none());
    }

    #[sqlx::test]
    async fn test_following_list_returns_targets_of_user(pool: SqlitePool) {
        seed_user(&pool, "viewer", "Viewer", Some("viewer")).await;
        seed_user(&pool, "a", "A", Some("a")).await;
        seed_user(&pool, "b", "B", Some("b")).await;
        seed_follow(&pool, "viewer", "a", 1_000).await;
        seed_follow(&pool, "viewer", "b", 1_001).await;

        let page = list_following(
            &pool,
            "viewer",
            "viewer",
            UserListQuery {
                cursor: None,
                limit: None,
            },
        )
        .await
        .expect("following page");

        let ids: Vec<_> = page.users.iter().map(|u| u.id.as_str()).collect();
        assert_eq!(ids, vec!["b", "a"], "newest first");
        assert!(page.users.iter().all(|u| u.is_following == Some(true)));
    }

    #[sqlx::test]
    async fn test_friend_request_accept_flow(pool: SqlitePool) {
        seed_user(&pool, "ua", "Alice", Some("alice")).await;
        seed_user(&pool, "ub", "Bob", Some("bob")).await;

        let requested = request_friend(&pool, "ua", "ub").await.expect("request");
        assert_eq!(requested.status, "pending");

        // Only the recipient sees the incoming request.
        let incoming = list_friend_requests(&pool, "ub").await.expect("incoming");
        assert_eq!(incoming.requests.len(), 1);
        assert_eq!(incoming.requests[0].user.id, "ua");
        let outgoing = list_friend_requests(&pool, "ua").await.expect("outgoing");
        assert!(outgoing.requests.is_empty());

        let accepted = accept_friend_request(&pool, "ub", "ua").await.expect("accept");
        assert_eq!(accepted.status, "accepted");

        let alice_friends = list_friends(&pool, "ua").await.expect("friends a");
        assert_eq!(alice_friends.users.len(), 1);
        assert_eq!(alice_friends.users[0].id, "ub");
        let bob_friends = list_friends(&pool, "ub").await.expect("friends b");
        assert_eq!(bob_friends.users.len(), 1);
        assert_eq!(bob_friends.users[0].id, "ua");

        // Re-requesting after acceptance stays accepted (idempotent).
        let again = request_friend(&pool, "ua", "ub").await.expect("re-request");
        assert_eq!(again.status, "accepted");
    }

    #[sqlx::test]
    async fn test_friend_request_pair_is_canonical(pool: SqlitePool) {
        seed_user(&pool, "u9", "Nine", Some("nine")).await;
        seed_user(&pool, "u0", "Zero", Some("zero")).await;

        // u9 requests u0 -> the row must be stored as (u0, u9) with u9 as requester.
        let response = request_friend(&pool, "u9", "u0").await.expect("request");
        assert_eq!(response.status, "pending");

        let row = sqlx::query!(
            "SELECT user_low, user_high, requested_by, status FROM friendships"
        )
        .fetch_one(&pool)
        .await
        .expect("row");
        assert_eq!(row.user_low, "u0");
        assert_eq!(row.user_high, "u9");
        assert_eq!(row.requested_by, "u9");
        assert_eq!(row.status, "pending");

        // And the recipient (u0) may accept it.
        let accepted = accept_friend_request(&pool, "u0", "u9").await.expect("accept");
        assert_eq!(accepted.status, "accepted");
    }

    #[sqlx::test]
    async fn test_friend_request_idempotent_while_pending(pool: SqlitePool) {
        seed_user(&pool, "ua", "Alice", Some("alice")).await;
        seed_user(&pool, "ub", "Bob", Some("bob")).await;

        request_friend(&pool, "ua", "ub").await.expect("request");
        let again = request_friend(&pool, "ua", "ub").await.expect("request again");
        assert_eq!(again.status, "pending");

        let count = sqlx::query_scalar!("SELECT COUNT(*) FROM friendships")
            .fetch_one(&pool)
            .await
            .expect("count");
        assert_eq!(count, 1);
        assert!(list_friend_requests(&pool, "ub").await.expect("incoming").requests.len() == 1);
    }

    #[sqlx::test]
    async fn test_only_recipient_may_accept(pool: SqlitePool) {
        seed_user(&pool, "ua", "Alice", Some("alice")).await;
        seed_user(&pool, "ub", "Bob", Some("bob")).await;

        request_friend(&pool, "ua", "ub").await.expect("request");

        // The requester tries to accept their own request.
        let attempt = accept_friend_request(&pool, "ua", "ub").await;
        assert!(matches!(attempt, Err(SocialError::Forbidden(_))));

        // A non-existing request is a 404.
        seed_user(&pool, "uc", "Cleo", Some("cleo")).await;
        let missing = accept_friend_request(&pool, "ub", "uc").await;
        assert!(matches!(missing, Err(SocialError::NotFound(_))));
    }

    #[sqlx::test]
    async fn test_decline_then_reopen_then_accept(pool: SqlitePool) {
        seed_user(&pool, "ua", "Alice", Some("alice")).await;
        seed_user(&pool, "ub", "Bob", Some("bob")).await;

        request_friend(&pool, "ua", "ub").await.expect("request");

        let declined = decline_friend_request(&pool, "ub", "ua").await.expect("decline");
        assert_eq!(declined.status, "declined");

        // Idempotent re-decline.
        let declined_again = decline_friend_request(&pool, "ub", "ua").await.expect("decline again");
        assert_eq!(declined_again.status, "declined");

        // The requester may try again after a decline.
        let reopened = request_friend(&pool, "ua", "ub").await.expect("reopen");
        assert_eq!(reopened.status, "pending");

        // Accepting after a decline is a conflict.
        decline_friend_request(&pool, "ub", "ua").await.expect("decline reopen");
        let conflict = accept_friend_request(&pool, "ub", "ua").await;
        assert!(matches!(conflict, Err(SocialError::Conflict(_))));

        // And after a fresh request the accept works.
        request_friend(&pool, "ua", "ub").await.expect("request once more");
        let accepted = accept_friend_request(&pool, "ub", "ua").await.expect("accept");
        assert_eq!(accepted.status, "accepted");

        // Declining an accepted friendship is a conflict.
        let late_decline = decline_friend_request(&pool, "ub", "ua").await;
        assert!(matches!(late_decline, Err(SocialError::Conflict(_))));
    }

    #[sqlx::test]
    async fn test_search_users_matches_and_deterministic_order(pool: SqlitePool) {
        seed_user(&pool, "u1", "Alice Wonder", Some("alice")).await;
        seed_user(&pool, "u2", "Bob Marley", Some("bob")).await;
        seed_user(&pool, "u3", "Alicia Keys", Some("alicia")).await;

        let results = search_users(&pool, "ali", None).await.expect("search");
        let ids: Vec<_> = results.iter().map(|u| u.id.as_str()).collect();
        assert_eq!(ids, vec!["u1", "u3"], "exact username 'alice' ranks first");

        // Display-name matches count too.
        let results = search_users(&pool, "marley", None).await.expect("search");
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].id, "u2");

        // Shorter than 2 characters is rejected.
        let short = search_users(&pool, "a", None).await;
        assert!(matches!(short, Err(SocialError::BadRequest(_))));
    }

    #[sqlx::test]
    async fn test_search_users_escapes_like_wildcards(pool: SqlitePool) {
        seed_user(&pool, "u1", "Percent 100%", Some("percent")).await;
        seed_user(&pool, "u2", "Plain Jane", Some("jane")).await;
        seed_user(&pool, "u3", "underscore_user", Some("under_score")).await;

        // "100%" must match literally only the user whose name contains it.
        let results = search_users(&pool, "100%", None).await.expect("search");
        let ids: Vec<_> = results.iter().map(|u| u.id.as_str()).collect();
        assert_eq!(ids, vec!["u1"]);

        // "_" too: "under_" matches the literal substring, not every char.
        let results = search_users(&pool, "under_", None).await.expect("search");
        let ids: Vec<_> = results.iter().map(|u| u.id.as_str()).collect();
        assert_eq!(ids, vec!["u3"]);
    }

    #[sqlx::test]
    async fn test_list_requires_existing_user(pool: SqlitePool) {
        seed_user(&pool, "viewer", "Viewer", Some("viewer")).await;

        let missing = list_followers(
            &pool,
            "viewer",
            "ghost",
            UserListQuery {
                cursor: None,
                limit: None,
            },
        )
        .await;
        assert!(matches!(missing, Err(SocialError::NotFound(_))));

        let bad_cursor = list_followers(
            &pool,
            "viewer",
            "viewer",
            UserListQuery {
                cursor: Some("not-a-cursor".to_string()),
                limit: None,
            },
        )
        .await;
        assert!(matches!(bad_cursor, Err(SocialError::BadRequest(_))));
    }
}
