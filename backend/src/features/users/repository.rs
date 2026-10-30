//! User profile / settings / identity-key repository (free functions over
//! `SqlitePool`).
//!
//! # TODO (audit B18 — "No DI / mockability")
//! Repositories are currently free functions taking `&SqlitePool`. The intended
//! design is a `UsersRepository` trait (documentation-only for now; no refactor
//! yet) implemented by a Sqlite-backed struct. Pure helpers (`parse_created_at`)
//! and row types (`ProfileRow`, `VideoRow`) stay private.
//!
//! ```rust,ignore
//! use async_trait::async_trait;
//!
//! #[async_trait]
//! pub trait UsersRepository: Send + Sync {
//!     async fn find_user_profile_by_id(
//!         &self, user_id: &str, viewer_id: Option<&str>,
//!     ) -> Result<Option<UserProfile>, sqlx::Error>;
//!     async fn find_user_profile_by_id_full(
//!         &self, user_id: &str, viewer_id: Option<&str>,
//!     ) -> Result<Option<UserProfile>, sqlx::Error>;
//!     async fn update_user_profile(
//!         &self, user_id: &str, display_name: Option<&str>, username: Option<&str>,
//!         bio: Option<Option<&str>>, avatar_url: Option<Option<&str>>,
//!         banner_url: Option<Option<&str>>,
//!     ) -> Result<u64, sqlx::Error>;
//!     async fn username_taken(&self, username: &str, exclude_user_id: &str) -> Result<bool, sqlx::Error>;
//!     async fn active_user_exists(&self, user_id: &str) -> Result<bool, sqlx::Error>;
//!     async fn user_content_visibility(
//!         &self, user_id: &str, viewer_id: Option<&str>,
//!     ) -> Result<Option<bool>, sqlx::Error>;
//!     async fn upsert_identity_public_key(
//!         &self, user_id: &str, public_key: &str, alg: &str, now: i64,
//!     ) -> Result<u64, sqlx::Error>;
//!     async fn find_identity_public_key(
//!         &self, user_id: &str,
//!     ) -> Result<Option<IdentityKeyRow>, sqlx::Error>;
//!     async fn get_or_create_settings(
//!         &self, user_id: &str, now: i64,
//!     ) -> Result<SettingsRow, sqlx::Error>;
//!     async fn update_settings(
//!         &self, user_id: &str, patch: &SettingsPatch, now: i64,
//!     ) -> Result<(), sqlx::Error>;
//!     async fn find_admin_credentials(
//!         &self, user_id: &str,
//!     ) -> Result<Option<AdminCredentials>, sqlx::Error>;
//!     async fn update_admin_password_hash(
//!         &self, user_id: &str, password_hash: &str,
//!     ) -> Result<u64, sqlx::Error>;
//!     async fn revoke_all_refresh_tokens(&self, user_id: &str) -> Result<u64, sqlx::Error>;
//!     async fn soft_delete_user(&self, user_id: &str, now: i64) -> Result<u64, sqlx::Error>;
//!     async fn get_user_videos(
//!         &self, user_id: &str, is_owner: bool, share_base: &str,
//!     ) -> Result<Vec<FeedVideo>, sqlx::Error>;
//! }
//!
//! // pub struct SqliteUsersRepository { pool: SqlitePool }
//! // impl UsersRepository for SqliteUsersRepository { ... }
//! ```
//!
//! Row types exposed by this module: `IdentityKeyRow`, `SettingsRow`,
//! `SettingsPatch`, `AdminCredentials`. Migration is deliberately deferred.
//! See `ARCHITECTURE_AUDIT.md` (B18, "documented, deferred").

use sqlx::SqlitePool;
use tracing::{debug, instrument};

use crate::features::content::repository::build_share_url;
use crate::features::content::types::{FeedVideo, VideoAuthor};
use crate::features::users::types::{FollowStatus, UserProfile};

/// Row of the frozen profile query shared by the public and the full endpoint.
#[derive(Debug)]
struct ProfileRow {
    id: String,
    username: Option<String>,
    display_name: String,
    email: String,
    bio: Option<String>,
    avatar_url: Option<String>,
    banner_url: Option<String>,
    created_at: String,
    videos_count: i64,
    followers_count: i64,
    following_count: i64,
    likes_count: i64,
    is_following: bool,
    has_password: bool,
    /// Top-5: the owner's `user_settings.private_account` flag.
    private_account: bool,
    /// Top-5: viewer has a pending follow request towards the owner.
    requested: bool,
    /// Top-5: owner has a pending follow request towards the viewer.
    incoming: bool,
}

impl ProfileRow {
    fn into_profile(self, viewer_id: Option<&str>) -> UserProfile {
        let is_self = viewer_id == Some(self.id.as_str());
        let can_view_content = !self.private_account || self.is_following || is_self;
        let follow_status = if self.is_following {
            FollowStatus::Following
        } else if self.requested {
            FollowStatus::Requested
        } else if self.incoming {
            FollowStatus::Incoming
        } else {
            FollowStatus::None
        };

        UserProfile {
            id: self.id,
            username: self.username,
            display_name: self.display_name,
            email: Some(self.email),
            avatar_url: self.avatar_url,
            banner_url: self.banner_url,
            // Locked private accounts hide the bio; the rest of the mini profile
            // (name/@handle/avatar/counters) stays visible (TikTok/Instagram).
            bio: if can_view_content { self.bio } else { None },
            created_at: parse_created_at(&self.created_at),
            videos_count: self.videos_count,
            followers_count: self.followers_count,
            following_count: self.following_count,
            likes_count: self.likes_count,
            is_following: self.is_following,
            has_password: self.has_password,
            follow_status,
            can_view_content,
        }
    }
}

/// Shared profile projection: bio, soft-delete filter, `has_password` and the
/// P1 `likesCount` stat (sum over `video_stats`, the counter source of truth).
///
/// Top-5: also projects the owner's `private_account` flag and the follow
/// request state in both directions, so one query answers the whole
/// `followStatus`/`canViewContent` contract. Bind order follows the SQL text:
/// viewer (is_following), viewer (requested), viewer (incoming), user id.
async fn find_profile(
    pool: &SqlitePool,
    user_id: &str,
    viewer_id: Option<&str>,
) -> Result<Option<UserProfile>, sqlx::Error> {
    debug!("Users repository: Fetching user profile");

    let row = sqlx::query_as!(
        ProfileRow,
        r#"
        SELECT
            u.id,
            u.username,
            u.name as display_name,
            u.email,
            u.bio,
            u.picture_url as avatar_url,
            u.banner_url,
            u.created_at,
            COALESCE((
                SELECT COUNT(*)
                FROM videos v
                WHERE v.creator_id = u.id
                  AND v.status = 'ready'
                  AND v.visibility = 'public'
            ), 0) as videos_count,
            COALESCE((
                SELECT COUNT(*) FROM follows f WHERE f.following_id = u.id
            ), 0) as followers_count,
            COALESCE((
                SELECT COUNT(*) FROM follows f WHERE f.follower_id = u.id
            ), 0) as following_count,
            COALESCE((
                SELECT SUM(vs.like_count)
                FROM videos v
                JOIN video_stats vs ON vs.video_id = v.id
                WHERE v.creator_id = u.id
            ), 0) as likes_count,
            EXISTS(
                SELECT 1 FROM follows f
                WHERE f.follower_id = ? AND f.following_id = u.id
            ) as "is_following!: bool",
            EXISTS(
                SELECT 1 FROM admin_users a WHERE a.user_id = u.id
            ) as "has_password!: bool",
            COALESCE((
                SELECT us.private_account FROM user_settings us WHERE us.user_id = u.id
            ), 0) as "private_account!: bool",
            EXISTS(
                SELECT 1 FROM follow_requests fr
                WHERE fr.requester_id = ? AND fr.target_id = u.id AND fr.status = 'pending'
            ) as "requested!: bool",
            EXISTS(
                SELECT 1 FROM follow_requests fr
                WHERE fr.requester_id = u.id AND fr.target_id = ? AND fr.status = 'pending'
            ) as "incoming!: bool"
        FROM users u
        WHERE u.id = ? AND u.deleted_at IS NULL
        "#,
        // Placeholder order follows the SQL text: viewer three times, then id.
        viewer_id,
        viewer_id,
        viewer_id,
        user_id
    )
    .fetch_optional(pool)
    .await?;

    Ok(row.map(|row| row.into_profile(viewer_id)))
}

/// Finds a user by ID and returns their public profile (404 semantics for
/// soft-deleted accounts are implemented by the `deleted_at` filter).
#[instrument(skip(pool), fields(user_id = %user_id))]
pub async fn find_user_profile_by_id(
    pool: &SqlitePool,
    user_id: &str,
    viewer_id: Option<&str>,
) -> Result<Option<UserProfile>, sqlx::Error> {
    find_profile(pool, user_id, viewer_id).await
}

/// Finds a user by ID and returns their full profile (includes email for
/// authenticated user).
#[instrument(skip(pool), fields(user_id = %user_id))]
pub async fn find_user_profile_by_id_full(
    pool: &SqlitePool,
    user_id: &str,
    viewer_id: Option<&str>,
) -> Result<Option<UserProfile>, sqlx::Error> {
    find_profile(pool, user_id, viewer_id).await
}

/// Applies a partial profile update.
///
/// `display_name` / `username` use `COALESCE` semantics (omitted → keep);
/// `bio` / `avatar_url` / `banner_url` distinguish "omitted" (`None`) from
/// "clear" (`Some(None)`) through an explicit provided-flag (`CASE WHEN ? THEN ?`).
/// Returns the number of affected rows (0 when the user is gone/deleted).
pub async fn update_user_profile(
    pool: &SqlitePool,
    user_id: &str,
    display_name: Option<&str>,
    username: Option<&str>,
    bio: Option<Option<&str>>,
    avatar_url: Option<Option<&str>>,
    banner_url: Option<Option<&str>>,
) -> Result<u64, sqlx::Error> {
    debug!("Users repository: Updating user profile");

    let (bio_provided, bio_value) = match bio {
        Some(value) => (true, value),
        None => (false, None),
    };
    let (avatar_provided, avatar_value) = match avatar_url {
        Some(value) => (true, value),
        None => (false, None),
    };
    let (banner_provided, banner_value) = match banner_url {
        Some(value) => (true, value),
        None => (false, None),
    };

    let result = sqlx::query!(
        r#"
        UPDATE users
        SET
            name = COALESCE(?, name),
            username = COALESCE(?, username),
            bio = CASE WHEN ? THEN ? ELSE bio END,
            picture_url = CASE WHEN ? THEN ? ELSE picture_url END,
            banner_url = CASE WHEN ? THEN ? ELSE banner_url END,
            updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
        WHERE id = ? AND deleted_at IS NULL
        "#,
        display_name,
        username,
        bio_provided,
        bio_value,
        avatar_provided,
        avatar_value,
        banner_provided,
        banner_value,
        user_id
    )
    .execute(pool)
    .await?;

    Ok(result.rows_affected())
}

/// Checks whether a username is taken by a *different* user, comparing
/// case-insensitively (stored usernames are normalised to lowercase).
pub async fn username_taken(
    pool: &SqlitePool,
    username: &str,
    exclude_user_id: &str,
) -> Result<bool, sqlx::Error> {
    let row = sqlx::query!(
        r#"
        SELECT EXISTS(
            SELECT 1 FROM users
            WHERE username IS NOT NULL
              AND LOWER(username) = ?
              AND id != ?
        ) as "taken!: bool"
        "#,
        username,
        exclude_user_id
    )
    .fetch_one(pool)
    .await?;

    Ok(row.taken)
}

/// Whether an active (not soft-deleted) user row exists.
pub async fn active_user_exists(pool: &SqlitePool, user_id: &str) -> Result<bool, sqlx::Error> {
    let row = sqlx::query!(
        r#"SELECT EXISTS(SELECT 1 FROM users WHERE id = ? AND deleted_at IS NULL) as "exists!: bool""#,
        user_id
    )
    .fetch_one(pool)
    .await?;

    Ok(row.exists)
}

/// Content visibility of `user_id` for `viewer_id` (Top-5 private accounts).
///
/// Returns `None` when no active user row exists (404 semantics), otherwise
/// `Some(can_view)` where `can_view` is true for public accounts, the account
/// owner, and approved followers. No admin bypass: `users.role = 'admin'` only
/// gates the i18n admin endpoints, it is not a content superuser.
pub async fn user_content_visibility(
    pool: &SqlitePool,
    user_id: &str,
    viewer_id: Option<&str>,
) -> Result<Option<bool>, sqlx::Error> {
    let row = sqlx::query!(
        r#"
        SELECT (
            COALESCE((
                SELECT us.private_account FROM user_settings us WHERE us.user_id = u.id
            ), 0) = 0
            OR u.id = ?
            OR EXISTS(
                SELECT 1 FROM follows f
                WHERE f.follower_id = ? AND f.following_id = u.id
            )
        ) as "can_view!: bool"
        FROM users u
        WHERE u.id = ? AND u.deleted_at IS NULL
        "#,
        viewer_id,
        viewer_id,
        user_id
    )
    .fetch_optional(pool)
    .await?;

    Ok(row.map(|row| row.can_view))
}

/// Stored identity public key material of a user (wave 3, E2E).
///
/// All fields are `None` for users that never published a key.
#[derive(Debug, Clone, Default)]
pub struct IdentityKeyRow {
    pub public_key: Option<String>,
    pub alg: Option<String>,
    pub updated_at: Option<i64>,
}

/// Stores (or replaces) the identity public key of an active user.
///
/// Returns the number of affected rows (0 when the user is gone/deleted).
/// The key material is written verbatim — no parsing, no canonicalisation.
pub async fn upsert_identity_public_key(
    pool: &SqlitePool,
    user_id: &str,
    public_key: &str,
    alg: &str,
    now: i64,
) -> Result<u64, sqlx::Error> {
    debug!("Users repository: Upserting identity public key");

    let result = sqlx::query!(
        r#"
        UPDATE users
        SET
            identity_public_key = ?,
            identity_key_alg = ?,
            identity_key_updated_at = ?,
            updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
        WHERE id = ? AND deleted_at IS NULL
        "#,
        public_key,
        alg,
        now,
        user_id
    )
    .execute(pool)
    .await?;

    Ok(result.rows_affected())
}

/// Loads the identity key material of an active user.
///
/// `None` means "no such active user" (404 semantics); `Some(row)` with all
/// fields `None` means "user exists but never published a key".
pub async fn find_identity_public_key(
    pool: &SqlitePool,
    user_id: &str,
) -> Result<Option<IdentityKeyRow>, sqlx::Error> {
    let row = sqlx::query!(
        r#"
        SELECT
            identity_public_key,
            identity_key_alg,
            identity_key_updated_at
        FROM users
        WHERE id = ? AND deleted_at IS NULL
        "#,
        user_id
    )
    .fetch_optional(pool)
    .await?;

    Ok(row.map(|row| IdentityKeyRow {
        public_key: row.identity_public_key,
        alg: row.identity_key_alg,
        updated_at: row.identity_key_updated_at,
    }))
}

/// Stored settings row (`user_settings`).
#[derive(Debug, Clone)]
pub struct SettingsRow {
    pub private_account: bool,
    pub dm_policy: String,
    pub allow_downloads: bool,
    pub notify_push: bool,
    pub notify_email: bool,
    pub notify_mentions: bool,
    pub autoplay_muted: bool,
    /// Top-5 playback: autoplay feeds (default on).
    pub autoplay: bool,
    /// Top-5 playback: loop the current video (default on).
    pub r#loop: bool,
}

/// Loads the user's settings, lazily inserting the default row on first access
/// (idempotent `ON CONFLICT DO NOTHING`).
pub async fn get_or_create_settings(
    pool: &SqlitePool,
    user_id: &str,
    now: i64,
) -> Result<SettingsRow, sqlx::Error> {
    sqlx::query!(
        r#"
        INSERT INTO user_settings (user_id, updated_at) VALUES (?, ?)
        ON CONFLICT(user_id) DO NOTHING
        "#,
        user_id,
        now
    )
    .execute(pool)
    .await?;

    let row = sqlx::query!(
        r#"
        SELECT
            private_account as "private_account!: bool",
            dm_policy,
            allow_downloads as "allow_downloads!: bool",
            notify_push as "notify_push!: bool",
            notify_email as "notify_email!: bool",
            notify_mentions as "notify_mentions!: bool",
            autoplay_muted as "autoplay_muted!: bool",
            autoplay as "autoplay!: bool",
            "loop" as "loop!: bool"
        FROM user_settings
        WHERE user_id = ?
        "#,
        user_id
    )
    .fetch_one(pool)
    .await?;

    Ok(SettingsRow {
        private_account: row.private_account,
        dm_policy: row.dm_policy,
        allow_downloads: row.allow_downloads,
        notify_push: row.notify_push,
        notify_email: row.notify_email,
        notify_mentions: row.notify_mentions,
        autoplay_muted: row.autoplay_muted,
        autoplay: row.autoplay,
        r#loop: row.r#loop,
    })
}

/// Partial settings patch (`None` leaves the stored value untouched).
#[derive(Debug, Clone, Default)]
pub struct SettingsPatch {
    pub private_account: Option<bool>,
    pub dm_policy: Option<&'static str>,
    pub allow_downloads: Option<bool>,
    pub notify_push: Option<bool>,
    pub notify_email: Option<bool>,
    pub notify_mentions: Option<bool>,
    pub autoplay_muted: Option<bool>,
    pub autoplay: Option<bool>,
    pub r#loop: Option<bool>,
}

/// Applies a partial settings update with per-field provided-flags, so
/// concurrent partial updates cannot clobber each other.
pub async fn update_settings(
    pool: &SqlitePool,
    user_id: &str,
    patch: &SettingsPatch,
    now: i64,
) -> Result<(), sqlx::Error> {
    sqlx::query!(
        r#"
        UPDATE user_settings SET
            private_account = CASE WHEN ? THEN ? ELSE private_account END,
            dm_policy = CASE WHEN ? THEN ? ELSE dm_policy END,
            allow_downloads = CASE WHEN ? THEN ? ELSE allow_downloads END,
            notify_push = CASE WHEN ? THEN ? ELSE notify_push END,
            notify_email = CASE WHEN ? THEN ? ELSE notify_email END,
            notify_mentions = CASE WHEN ? THEN ? ELSE notify_mentions END,
            autoplay_muted = CASE WHEN ? THEN ? ELSE autoplay_muted END,
            autoplay = CASE WHEN ? THEN ? ELSE autoplay END,
            "loop" = CASE WHEN ? THEN ? ELSE "loop" END,
            updated_at = ?
        WHERE user_id = ?
        "#,
        patch.private_account.is_some(),
        patch.private_account.unwrap_or(false),
        patch.dm_policy.is_some(),
        patch.dm_policy.unwrap_or("everyone"),
        patch.allow_downloads.is_some(),
        patch.allow_downloads.unwrap_or(false),
        patch.notify_push.is_some(),
        patch.notify_push.unwrap_or(false),
        patch.notify_email.is_some(),
        patch.notify_email.unwrap_or(false),
        patch.notify_mentions.is_some(),
        patch.notify_mentions.unwrap_or(false),
        patch.autoplay_muted.is_some(),
        patch.autoplay_muted.unwrap_or(false),
        patch.autoplay.is_some(),
        patch.autoplay.unwrap_or(false),
        patch.r#loop.is_some(),
        patch.r#loop.unwrap_or(false),
        now,
        user_id
    )
    .execute(pool)
    .await?;

    Ok(())
}

/// Password credentials of a password-based account (`admin_users` row).
#[derive(Debug, Clone)]
pub struct AdminCredentials {
    pub password_hash: String,
}

/// Loads the password hash for a user, if a password login exists.
pub async fn find_admin_credentials(
    pool: &SqlitePool,
    user_id: &str,
) -> Result<Option<AdminCredentials>, sqlx::Error> {
    let row = sqlx::query!(
        r#"SELECT password_hash FROM admin_users WHERE user_id = ?"#,
        user_id
    )
    .fetch_optional(pool)
    .await?;

    Ok(row.map(|row| AdminCredentials {
        password_hash: row.password_hash,
    }))
}

/// Replaces the stored password hash of a password-based account.
pub async fn update_admin_password_hash(
    pool: &SqlitePool,
    user_id: &str,
    password_hash: &str,
) -> Result<u64, sqlx::Error> {
    let result = sqlx::query!(
        r#"UPDATE admin_users SET password_hash = ? WHERE user_id = ?"#,
        password_hash,
        user_id
    )
    .execute(pool)
    .await?;

    Ok(result.rows_affected())
}

/// Revokes every still-active refresh token of the user (used by password
/// change and soft delete).
pub async fn revoke_all_refresh_tokens(
    pool: &SqlitePool,
    user_id: &str,
) -> Result<u64, sqlx::Error> {
    let result = sqlx::query!(
        r#"UPDATE refresh_tokens SET revoked = 1 WHERE user_id = ? AND revoked = 0"#,
        user_id
    )
    .execute(pool)
    .await?;

    Ok(result.rows_affected())
}

/// Soft-deletes an account (`users.deleted_at = now`). Idempotent: a second
/// call affects 0 rows.
pub async fn soft_delete_user(
    pool: &SqlitePool,
    user_id: &str,
    now: i64,
) -> Result<u64, sqlx::Error> {
    let result = sqlx::query!(
        r#"
        UPDATE users
        SET deleted_at = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
        WHERE id = ? AND deleted_at IS NULL
        "#,
        now,
        user_id
    )
    .execute(pool)
    .await?;

    Ok(result.rows_affected())
}

fn parse_created_at(created_at: &str) -> String {
    // Try to parse as unix timestamp first
    if let Ok(ts) = created_at.parse::<i64>() {
        chrono::DateTime::from_timestamp(ts, 0)
            .map(|dt| dt.to_rfc3339())
            .unwrap_or_else(|| created_at.to_string())
    } else {
        // Already in RFC3339 or other format, return as-is
        created_at.to_string()
    }
}

/// Internal row type for mapping video query results.
#[derive(Debug)]
struct VideoRow {
    video_id: String,
    title: String,
    description: Option<String>,
    duration_seconds: i64,
    hls_playlist_url: Option<String>,
    thumbnail_url: Option<String>,
    status: String,
    views_count: i64,
    likes_count: i64,
    comment_count: i64,
    share_count: i64,
    save_count: i64,
    tags: String,
    created_at: i64,
    author_id: String,
    author_name: String,
    author_username: Option<String>,
    author_picture_url: Option<String>,
}

impl VideoRow {
    fn into_feed_video(self, share_base: &str) -> FeedVideo {
        let stream_url = self.hls_playlist_url.unwrap_or_default();
        FeedVideo {
            id: self.video_id.clone(),
            title: self.title,
            description: self.description,
            tags: crate::features::content::repository::split_tags(&self.tags),
            duration_seconds: self.duration_seconds,
            thumbnail_url: self.thumbnail_url,
            stream_url,
            share_url: build_share_url(share_base, &self.video_id),
            author: VideoAuthor {
                id: self.author_id,
                username: self.author_username,
                display_name: self.author_name,
                avatar_url: self.author_picture_url,
                is_following: None,
            },
            created_at: chrono::DateTime::from_timestamp(self.created_at, 0)
                .map(|dt| dt.to_rfc3339())
                .unwrap_or_else(|| self.created_at.to_string()),
            status: self.status,
            views_count: self.views_count,
            likes_count: self.likes_count,
            comment_count: self.comment_count,
            share_count: self.share_count,
            saves_count: self.save_count,
        }
    }
}

/// Fetches all videos for a specific user (including non-public statuses for authenticated user).
/// If `is_owner` is true, returns videos with all statuses. Otherwise, only public/ready videos
/// from active (not soft-deleted) creators.
/// `share_base` is the absolute base URL used for share/deep links.
#[instrument(skip(pool), fields(user_id = %user_id, is_owner = %is_owner))]
pub async fn get_user_videos(
    pool: &SqlitePool,
    user_id: &str,
    is_owner: bool,
    share_base: &str,
) -> Result<Vec<FeedVideo>, sqlx::Error> {
    debug!("Users repository: Fetching user videos");

    let rows: Vec<VideoRow> = if is_owner {
        // Owners see their uploads in flight (pending/processing), but never
        // terminal failures (`rejected`/`failed`): those have no playable
        // stream and are purged by the pipeline/startup sweep. This filter is
        // the second line of defense for legacy ghosts.
        sqlx::query_as!(
            VideoRow,
            r#"
            SELECT
                v.id as video_id,
                v.title,
                v.description,
                v.duration_seconds,
                v.hls_playlist_url,
                v.thumbnail_url,
                v.status,
                COALESCE(vs.view_count, 0) as views_count,
                COALESCE(vs.like_count, 0) as likes_count,
                COALESCE(vs.comment_count, 0) as comment_count,
                COALESCE(vs.share_count, 0) as share_count,
                COALESCE(vs.save_count, 0) as save_count,
                COALESCE((
                    SELECT GROUP_CONCAT(vt.tag, char(31))
                    FROM video_tags vt
                    WHERE vt.video_id = v.id
                ), '') as tags,
                v.created_at,
                u.id as author_id,
                u.name as author_name,
                u.username as author_username,
                u.picture_url as author_picture_url
            FROM videos v
            JOIN users u ON u.id = v.creator_id
            LEFT JOIN video_stats vs ON vs.video_id = v.id
            WHERE v.creator_id = ?
              AND v.status != 'rejected' AND v.status != 'failed'
            ORDER BY v.created_at DESC
            "#,
            user_id
        )
        .fetch_all(pool)
        .await?
    } else {
        sqlx::query_as!(
            VideoRow,
            r#"
            SELECT
                v.id as video_id,
                v.title,
                v.description,
                v.duration_seconds,
                v.hls_playlist_url,
                v.thumbnail_url,
                v.status,
                COALESCE(vs.view_count, 0) as views_count,
                COALESCE(vs.like_count, 0) as likes_count,
                COALESCE(vs.comment_count, 0) as comment_count,
                COALESCE(vs.share_count, 0) as share_count,
                COALESCE(vs.save_count, 0) as save_count,
                COALESCE((
                    SELECT GROUP_CONCAT(vt.tag, char(31))
                    FROM video_tags vt
                    WHERE vt.video_id = v.id
                ), '') as tags,
                v.created_at,
                u.id as author_id,
                u.name as author_name,
                u.username as author_username,
                u.picture_url as author_picture_url
            FROM videos v
            JOIN users u ON u.id = v.creator_id
            LEFT JOIN video_stats vs ON vs.video_id = v.id
            WHERE v.creator_id = ?
              AND v.status = 'ready'
              AND v.visibility = 'public'
              AND u.deleted_at IS NULL
            ORDER BY v.created_at DESC
            "#,
            user_id
        )
        .fetch_all(pool)
        .await?
    };

    let count = rows.len();
    debug!(user_id = %user_id, is_owner = %is_owner, video_count = %count, "Users repository: User videos fetched");

    Ok(rows
        .into_iter()
        .map(|row| row.into_feed_video(share_base))
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use sqlx::SqlitePool;

    // These tests require a database connection and are meant to be run with a test database.
    // They are included here for documentation purposes.
    #[ignore]
    #[sqlx::test]
    async fn test_find_user_profile_by_id(pool: SqlitePool) {
        // Setup test user and query
        let result = find_user_profile_by_id(&pool, "non-existent", None)
            .await
            .unwrap();
        assert!(result.is_none());
    }
}
