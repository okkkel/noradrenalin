//! Authentication & session repository.
//!
//! Free functions over `SqlitePool` remain the implementation (audit B18).
//! A trait `AuthRepository` is defined below (implemented for `SqlitePool`) so
//! handlers/services can depend on the abstraction; `authenticate_google_user`
//! is the first migrated call site. Other call sites still use free functions.
//!
//! `AdminUserRow` is a public row type returned by `find_admin_by_email`.

use crate::features::auth::types::User;
use async_trait::async_trait;
use sqlx::SqlitePool;
use tracing::{debug, info};
use uuid::Uuid;

#[derive(Debug)]
pub struct AdminUserRow {
    pub user_id: String,
    pub password_hash: String,
}

/// Abstraction over the auth persistence layer (audit B18).
///
/// This trait is the DI seam for tests: it is implemented for `SqlitePool`
/// (see below) but not every method has a production call site yet, so
/// dead-code analysis is intentionally suppressed at the trait level.
#[allow(dead_code)]
#[async_trait]
pub trait AuthRepository: Send + Sync {
    async fn get_or_create_user(
        &self,
        google_id: &str,
        email: &str,
        name: &str,
        picture_url: &Option<String>,
    ) -> Result<User, sqlx::Error>;

    async fn find_user_by_token_hash(&self, token_hash: &str) -> Result<Option<User>, sqlx::Error>;

    async fn revoke_refresh_token(&self, token_hash: &str) -> Result<(), sqlx::Error>;

    async fn save_refresh_token(
        &self,
        user_id: &str,
        token_hash: &str,
        expiration_days: u64,
    ) -> Result<(), sqlx::Error>;

    async fn count_admin_users(&self) -> Result<i64, sqlx::Error>;

    async fn find_admin_by_email(&self, email: &str) -> Result<Option<AdminUserRow>, sqlx::Error>;

    async fn update_admin_password_hash(
        &self,
        user_id: &str,
        password_hash: &str,
    ) -> Result<(), sqlx::Error>;

    async fn find_user_by_id(&self, user_id: &str) -> Result<Option<User>, sqlx::Error>;

    async fn create_admin_user(
        &self,
        email: &str,
        name: &str,
        password_hash: &str,
    ) -> Result<User, sqlx::Error>;

    async fn touch_admin_login(&self, user_id: &str) -> Result<(), sqlx::Error>;

    async fn rotate_refresh_token(
        &self,
        old_token_hash: &str,
        user_id: &str,
        new_token_hash: &str,
        expiration_days: u64,
    ) -> Result<bool, sqlx::Error>;
}

#[async_trait]
impl AuthRepository for SqlitePool {
    async fn get_or_create_user(
        &self,
        google_id: &str,
        email: &str,
        name: &str,
        picture_url: &Option<String>,
    ) -> Result<User, sqlx::Error> {
        get_or_create_user(self, google_id, email, name, picture_url).await
    }

    async fn find_user_by_token_hash(&self, token_hash: &str) -> Result<Option<User>, sqlx::Error> {
        find_user_by_token_hash(self, token_hash).await
    }

    async fn revoke_refresh_token(&self, token_hash: &str) -> Result<(), sqlx::Error> {
        revoke_refresh_token(self, token_hash).await
    }

    async fn save_refresh_token(
        &self,
        user_id: &str,
        token_hash: &str,
        expiration_days: u64,
    ) -> Result<(), sqlx::Error> {
        save_refresh_token(self, user_id, token_hash, expiration_days).await
    }

    async fn count_admin_users(&self) -> Result<i64, sqlx::Error> {
        count_admin_users(self).await
    }

    async fn find_admin_by_email(&self, email: &str) -> Result<Option<AdminUserRow>, sqlx::Error> {
        find_admin_by_email(self, email).await
    }

    async fn update_admin_password_hash(
        &self,
        user_id: &str,
        password_hash: &str,
    ) -> Result<(), sqlx::Error> {
        update_admin_password_hash(self, user_id, password_hash).await
    }

    async fn find_user_by_id(&self, user_id: &str) -> Result<Option<User>, sqlx::Error> {
        find_user_by_id(self, user_id).await
    }

    async fn create_admin_user(
        &self,
        email: &str,
        name: &str,
        password_hash: &str,
    ) -> Result<User, sqlx::Error> {
        create_admin_user(self, email, name, password_hash).await
    }

    async fn touch_admin_login(&self, user_id: &str) -> Result<(), sqlx::Error> {
        touch_admin_login(self, user_id).await
    }

    async fn rotate_refresh_token(
        &self,
        old_token_hash: &str,
        user_id: &str,
        new_token_hash: &str,
        expiration_days: u64,
    ) -> Result<bool, sqlx::Error> {
        rotate_refresh_token(
            self,
            old_token_hash,
            user_id,
            new_token_hash,
            expiration_days,
        )
        .await
    }
}

pub async fn get_or_create_user(
    pool: &SqlitePool,
    google_id: &str,
    email: &str,
    name: &str,
    picture_url: &Option<String>,
) -> Result<User, sqlx::Error> {
    let new_id = Uuid::new_v4().to_string();

    debug!(google_id = %google_id, email = %email, "Auth repository: Creating or updating user");

    let user = sqlx::query_as!(
        User,
        r#"
        INSERT INTO users (id, google_id, email, name, picture_url, last_login_at)
        VALUES ($1, $2, $3, $4, $5, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
        ON CONFLICT(google_id) DO UPDATE SET
            email = EXCLUDED.email,
            name = EXCLUDED.name,
            picture_url = EXCLUDED.picture_url,
            updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now'),
            last_login_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
        RETURNING
            id,
            google_id,
            email,
            name,
            picture_url,
            role,
            is_banned as "is_banned: bool",
            created_at,
            updated_at,
            last_login_at,
            deleted_at
        "#,
        new_id,
        google_id,
        email,
        name,
        picture_url
    )
    .fetch_one(pool)
    .await?;

    info!(user_id = %user.id, email = %email, "Auth repository: User created/updated successfully");

    Ok(user)
}

/// Finds the user by refresh-token hash, checking that it is active and not expired.
pub async fn find_user_by_token_hash(
    pool: &SqlitePool,
    token_hash: &str,
) -> Result<Option<User>, sqlx::Error> {
    debug!("Auth repository: Finding user by refresh token hash");

    let user = sqlx::query_as!(
        User,
        r#"
        SELECT
            u.id,
            u.google_id,
            u.email,
            u.name,
            u.picture_url,
            u.role,
            u.is_banned as "is_banned: bool",
            u.created_at,
            u.updated_at,
            u.last_login_at,
            u.deleted_at
        FROM users u
        JOIN refresh_tokens rt ON rt.user_id = u.id
        WHERE rt.token_hash = $1
          AND rt.revoked = 0
          AND rt.expires_at > strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
        "#,
        token_hash
    )
    .fetch_optional(pool)
    .await?;

    if user.is_some() {
        debug!(user_id = %user.as_ref().unwrap().id, "Auth repository: User found by refresh token");
    } else {
        debug!("Auth repository: No valid user found for refresh token");
    }

    Ok(user)
}

/// Soft-deletes the refresh token by setting revoked = 1 for its hash.
pub async fn revoke_refresh_token(pool: &SqlitePool, token_hash: &str) -> Result<(), sqlx::Error> {
    debug!("Auth repository: Revoking refresh token");

    sqlx::query!(
        r#"
        UPDATE refresh_tokens
        SET revoked = 1
        WHERE token_hash = $1
        "#,
        token_hash
    )
    .execute(pool)
    .await?;

    debug!("Auth repository: Refresh token revoked successfully");

    Ok(())
}

/// Atomically rotates a refresh token: revokes the old hash (only if it is still
/// active) and stores the new hash, all in one `BEGIN IMMEDIATE` transaction.
///
/// Returns `Ok(true)` if the old token was active and got revoked (rotation
/// succeeded), `Ok(false)` if it had already been revoked/expired (replay or
/// concurrent rotation — caller must reject), and `Err` on DB failure.
pub async fn rotate_refresh_token(
    pool: &SqlitePool,
    old_token_hash: &str,
    user_id: &str,
    new_token_hash: &str,
    expiration_days: u64,
) -> Result<bool, sqlx::Error> {
    use crate::core::db::begin_write;

    let mut tx = begin_write(pool).await?;

    // Atomic compare-and-swap: only revoke if still active.
    let result = sqlx::query!(
        r#"
        UPDATE refresh_tokens
        SET revoked = 1
        WHERE token_hash = $1 AND revoked = 0
        "#,
        old_token_hash
    )
    .execute(&mut *tx)
    .await?;

    if result.rows_affected() != 1 {
        // Already revoked or unknown — abort, do not issue a new token.
        tx.rollback().await?;
        return Ok(false);
    }

    let record_id = uuid::Uuid::new_v4().to_string();
    let expires_at = format!("+{expiration_days} days");
    sqlx::query(
        r#"
        INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at)
        VALUES (?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', ?))
        "#,
    )
    .bind(record_id)
    .bind(user_id)
    .bind(new_token_hash)
    .bind(expires_at)
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(true)
}

/// Stores the newly generated refresh token as a hash with its own UUID as the ID.
pub async fn save_refresh_token(
    pool: &SqlitePool,
    user_id: &str,
    token_hash: &str,
    expiration_days: u64,
) -> Result<(), sqlx::Error> {
    let record_id = Uuid::new_v4().to_string();
    let expires_at = format!("+{expiration_days} days");

    debug!(user_id = %user_id, expiration_days = %expiration_days, "Auth repository: Saving new refresh token");

    sqlx::query(
        r#"
        INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at)
        VALUES (?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now', ?))
        "#,
    )
    .bind(record_id)
    .bind(user_id)
    .bind(token_hash)
    .bind(expires_at)
    .execute(pool)
    .await?;

    debug!("Auth repository: Refresh token saved successfully");

    Ok(())
}

pub async fn count_admin_users(pool: &SqlitePool) -> Result<i64, sqlx::Error> {
    debug!("Auth repository: Counting admin users");
    let row = sqlx::query!(r#"SELECT COUNT(*) as "count!" FROM admin_users"#)
        .fetch_one(pool)
        .await?;
    debug!(count = %row.count, "Auth repository: Admin user count retrieved");
    Ok(row.count)
}

pub async fn find_admin_by_email(
    pool: &SqlitePool,
    email: &str,
) -> Result<Option<AdminUserRow>, sqlx::Error> {
    debug!(email = %email, "Auth repository: Finding admin by email");
    let result = sqlx::query_as!(
        AdminUserRow,
        r#"
        SELECT user_id, password_hash
        FROM admin_users
        WHERE email = $1
        "#,
        email
    )
    .fetch_optional(pool)
    .await;

    match &result {
        Ok(Some(_)) => debug!(email = %email, "Auth repository: Admin user found"),
        Ok(None) => debug!(email = %email, "Auth repository: Admin user not found"),
        Err(error) => {
            debug!(email = %email, error = %error, "Auth repository: Admin user lookup failed")
        }
    }

    result
}

/// Replaces the stored password hash of the bootstrap admin account.
///
/// Used on startup to keep `ADMIN_EMAIL`/`ADMIN_PASSWORD` authoritative: if the
/// operator rotates the password in `.env`, the next backend start updates the
/// hash instead of silently keeping the old one forever.
pub async fn update_admin_password_hash(
    pool: &SqlitePool,
    user_id: &str,
    password_hash: &str,
) -> Result<(), sqlx::Error> {
    debug!(user_id = %user_id, "Auth repository: Updating admin password hash");
    sqlx::query!(
        r#"
        UPDATE admin_users
        SET password_hash = $1,
            updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
        WHERE user_id = $2
        "#,
        password_hash,
        user_id
    )
    .execute(pool)
    .await?;
    debug!(user_id = %user_id, "Auth repository: Admin password hash updated");
    Ok(())
}

pub async fn find_user_by_id(
    pool: &SqlitePool,
    user_id: &str,
) -> Result<Option<User>, sqlx::Error> {
    debug!(user_id = %user_id, "Auth repository: Finding user by ID");
    let result = sqlx::query_as!(
        User,
        r#"
        SELECT
            id,
            google_id,
            email,
            name,
            picture_url,
            role,
            is_banned as "is_banned: bool",
            created_at,
            updated_at,
            last_login_at,
            deleted_at
        FROM users
        WHERE id = $1
        "#,
        user_id
    )
    .fetch_optional(pool)
    .await;

    match &result {
        Ok(Some(_)) => debug!(user_id = %user_id, "Auth repository: User found by ID"),
        Ok(None) => debug!(user_id = %user_id, "Auth repository: User not found by ID"),
        Err(error) => {
            debug!(user_id = %user_id, error = %error, "Auth repository: User lookup failed")
        }
    }

    result
}

pub async fn create_admin_user(
    pool: &SqlitePool,
    email: &str,
    name: &str,
    password_hash: &str,
) -> Result<User, sqlx::Error> {
    let user_id = Uuid::new_v4().to_string();
    let admin_id = Uuid::new_v4().to_string();
    let google_id = format!("admin:{email}");

    info!(email = %email, name = %name, "Auth repository: Creating admin user");

    let user = sqlx::query_as!(
        User,
        r#"
        INSERT INTO users (id, google_id, email, name, role, last_login_at)
        VALUES ($1, $2, $3, $4, 'admin', strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
        RETURNING
            id,
            google_id,
            email,
            name,
            picture_url,
            role,
            is_banned as "is_banned: bool",
            created_at,
            updated_at,
            last_login_at,
            deleted_at
        "#,
        user_id,
        google_id,
        email,
        name
    )
    .fetch_one(pool)
    .await?;

    sqlx::query!(
        r#"
        INSERT INTO admin_users (id, user_id, email, password_hash)
        VALUES ($1, $2, $3, $4)
        "#,
        admin_id,
        user.id,
        email,
        password_hash
    )
    .execute(pool)
    .await?;

    info!(user_id = %user.id, email = %email, "Auth repository: Admin user created successfully");

    Ok(user)
}

pub async fn touch_admin_login(pool: &SqlitePool, user_id: &str) -> Result<(), sqlx::Error> {
    debug!(user_id = %user_id, "Auth repository: Updating admin login timestamp");

    sqlx::query!(
        r#"
        UPDATE users
        SET last_login_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now'),
            updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
        WHERE id = $1
        "#,
        user_id
    )
    .execute(pool)
    .await?;

    debug!(user_id = %user_id, "Auth repository: Admin login timestamp updated");

    Ok(())
}
