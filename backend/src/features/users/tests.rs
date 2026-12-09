//! Backend tests for the wave-2 users feature.
//!
//! Covers profile patching (validation, 409/422), settings roundtrips, avatar
//! presign/local upload, password change, soft delete and the saved/liked
//! video lists. Reuses the in-memory database helpers from
//! `features::interactions::tests`.

#[cfg(feature = "moderation")]
use std::sync::Arc;

use uuid::Uuid;

use crate::core::error::{AppError, AuthError};
use crate::features::auth::repository as auth_repository;
use crate::features::auth::{password, service as auth_service};
#[cfg(feature = "moderation")]
use crate::features::interactions::tests::{FakeImageInspector, test_state_with_moderator};

use crate::features::interactions::tests::{seed_user, test_env};
#[cfg(feature = "moderation")]
use crate::features::interactions::tests::{test_config, test_pool};
use crate::features::users::error::UsersError;
use crate::features::users::types::{
    AvatarPresignRequest, BannerPresignRequest, ChangePasswordRequest, DmPolicy,
    E2E_PUBLIC_KEY_ALG, FollowStatus, MAX_BANNER_BYTES, MAX_PUBLIC_KEY_CHARS, MediaUploadMode,
    PutPublicKeyRequest, UpdateProfileRequest, UpdateSettingsRequest, VideoListQuery,
};
use crate::features::users::{repository, service};

/// Parses a `PATCH /me` body straight into its DTO (deserialisation is part of
/// the contract under test).
fn profile_request(json: &str) -> UpdateProfileRequest {
    serde_json::from_str(json).expect("profile request parses")
}

/// Inserts a ready+public video for `creator` and returns its id.
async fn seed_ready_video(pool: &sqlx::SqlitePool, creator: &str, created_at: i64) -> String {
    let id = Uuid::new_v4().to_string();
    sqlx::query(
        "INSERT INTO videos (id, creator_id, title, hashtags, raw_file_key, status, visibility, created_at, updated_at)
         VALUES (?, ?, ?, '[]', 'raw/test.mp4', 'ready', 'public', ?, ?)",
    )
    .bind(&id)
    .bind(creator)
    .bind(format!("Video {id}"))
    .bind(created_at)
    .bind(created_at)
    .execute(pool)
    .await
    .expect("seed ready video");
    id
}

/// Inserts a `saved_videos` membership row with an explicit timestamp.
async fn seed_saved(pool: &sqlx::SqlitePool, user: &str, video: &str, created_at: i64) {
    sqlx::query("INSERT INTO saved_videos (user_id, video_id, created_at) VALUES (?, ?, ?)")
        .bind(user)
        .bind(video)
        .bind(created_at)
        .execute(pool)
        .await
        .expect("seed saved");
}

/// Inserts a `likes` membership row with an explicit timestamp.
async fn seed_like(pool: &sqlx::SqlitePool, user: &str, video: &str, created_at: i64) {
    sqlx::query("INSERT INTO likes (video_id, user_id, created_at) VALUES (?, ?, ?)")
        .bind(video)
        .bind(user)
        .bind(created_at)
        .execute(pool)
        .await
        .expect("seed like");
}

/// Gives `user_id` a password login (`admin_users` row).
async fn seed_admin_credentials(pool: &sqlx::SqlitePool, user_id: &str, raw_password: &str) {
    let hash = password::hash_password(raw_password).expect("hash password");
    sqlx::query("INSERT INTO admin_users (id, user_id, email, password_hash) VALUES (?, ?, ?, ?)")
        .bind(Uuid::new_v4().to_string())
        .bind(user_id)
        .bind(format!("{user_id}@test.invalid"))
        .bind(hash)
        .execute(pool)
        .await
        .expect("seed admin credentials");
}

fn list_query(cursor: Option<String>, limit: Option<i64>) -> VideoListQuery {
    VideoListQuery { cursor, limit }
}

/// Enables the private-account flag for `user` (lazy `user_settings` upsert).
async fn set_private_account(pool: &sqlx::SqlitePool, user: &str) {
    sqlx::query(
        "INSERT INTO user_settings (user_id, private_account, updated_at) VALUES (?, 1, 0)
         ON CONFLICT(user_id) DO UPDATE SET private_account = 1",
    )
    .bind(user)
    .execute(pool)
    .await
    .expect("enable private account");
}

/// Inserts an approved follow edge (`follower` → `following`).
async fn seed_follow_edge(pool: &sqlx::SqlitePool, follower: &str, following: &str) {
    sqlx::query("INSERT INTO follows (follower_id, following_id, created_at) VALUES (?, ?, 0)")
        .bind(follower)
        .bind(following)
        .execute(pool)
        .await
        .expect("seed follow edge");
}

/// Inserts a pending follow request (`requester` → `target`).
async fn seed_follow_request(pool: &sqlx::SqlitePool, requester: &str, target: &str) {
    sqlx::query(
        "INSERT INTO follow_requests (requester_id, target_id, status, created_at, updated_at)
         VALUES (?, ?, 'pending', 0, 0)",
    )
    .bind(requester)
    .bind(target)
    .execute(pool)
    .await
    .expect("seed follow request");
}

#[tokio::test]
async fn update_profile_normalises_username_and_persists_fields() {
    let (state, pool) = test_env().await;
    let user = seed_user(&pool, None).await;

    let profile = service::update_profile(
        &state,
        Uuid::parse_str(&user).unwrap(),
        profile_request(
            r#"{"displayName":"  New Name  ","username":"Mixed.Case_1","bio":" hello "}"#,
        ),
    )
    .await
    .expect("update ok");

    assert_eq!(profile.display_name, "New Name", "display name is trimmed");
    assert_eq!(profile.username.as_deref(), Some("mixed.case_1"));
    assert_eq!(profile.bio.as_deref(), Some("hello"), "bio is trimmed");
    assert!(!profile.has_password, "plain users have no password login");
    assert_eq!(profile.likes_count, 0);

    // Fresh read goes through the same projection.
    let stored = service::get_my_profile(&state.db, &user)
        .await
        .expect("read profile")
        .expect("user exists");
    assert_eq!(stored.display_name, "New Name");
    assert_eq!(stored.username.as_deref(), Some("mixed.case_1"));
    assert_eq!(stored.bio.as_deref(), Some("hello"));
}

#[tokio::test]
async fn update_profile_rejects_invalid_fields_and_duplicate_usernames() {
    let (state, pool) = test_env().await;
    let user = seed_user(&pool, None).await;
    let user_uuid = Uuid::parse_str(&user).unwrap();
    let other = seed_user(&pool, Some("taken.name")).await;

    // 422: empty display name.
    let result = service::update_profile(
        &state,
        user_uuid,
        profile_request(r#"{"displayName":"   "}"#),
    )
    .await;
    assert!(
        matches!(
            result,
            Err(UsersError::Api(AppError::UnprocessableEntity(_)))
        ),
        "empty displayName → 422"
    );

    // 422: username pattern/length.
    let result =
        service::update_profile(&state, user_uuid, profile_request(r#"{"username":"ab"}"#)).await;
    assert!(
        matches!(
            result,
            Err(UsersError::Api(AppError::UnprocessableEntity(_)))
        ),
        "short username → 422"
    );
    let result = service::update_profile(
        &state,
        user_uuid,
        profile_request(r#"{"username":"Upper Case"}"#),
    )
    .await;
    assert!(
        matches!(
            result,
            Err(UsersError::Api(AppError::UnprocessableEntity(_)))
        ),
        "invalid username → 422"
    );

    // 422: bio too long.
    let long_bio = format!(r#"{{"bio":"{}"}}"#, "x".repeat(161));
    let result = service::update_profile(&state, user_uuid, profile_request(&long_bio)).await;
    assert!(
        matches!(
            result,
            Err(UsersError::Api(AppError::UnprocessableEntity(_)))
        ),
        "overlong bio → 422"
    );

    // 409: username taken by someone else, case-insensitively.
    let result = service::update_profile(
        &state,
        user_uuid,
        profile_request(r#"{"username":"TAKEN.NAME"}"#),
    )
    .await;
    assert!(
        matches!(result, Err(UsersError::UsernameTaken)),
        "duplicate username → 409"
    );

    // Own username (case change) must not conflict with itself.
    let profile = service::update_profile(
        &state,
        user_uuid,
        profile_request(r#"{"username":"Mine.Name"}"#),
    )
    .await
    .expect("first set ok");
    assert_eq!(profile.username.as_deref(), Some("mine.name"));
    let profile = service::update_profile(
        &state,
        user_uuid,
        profile_request(r#"{"username":"MINE.NAME"}"#),
    )
    .await
    .expect("case-only change must not conflict with self");
    assert_eq!(profile.username.as_deref(), Some("mine.name"));

    // The other user's row is untouched.
    let other_profile = service::get_my_profile(&state.db, &other)
        .await
        .expect("read other")
        .expect("other exists");
    assert_eq!(other_profile.username.as_deref(), Some("taken.name"));
}

#[tokio::test]
async fn update_profile_clears_bio_avatar_and_banner_with_explicit_null() {
    let (state, pool) = test_env().await;
    let user = seed_user(&pool, None).await;
    let user_uuid = Uuid::parse_str(&user).unwrap();

    let profile = service::update_profile(
        &state,
        user_uuid,
        profile_request(
            r#"{"bio":"hello","avatarUrl":"https://cdn.example/a.png","bannerUrl":"https://cdn.example/b.png"}"#,
        ),
    )
    .await
    .expect("set bio/avatar/banner");
    assert_eq!(profile.bio.as_deref(), Some("hello"));
    assert_eq!(
        profile.avatar_url.as_deref(),
        Some("https://cdn.example/a.png")
    );
    assert_eq!(
        profile.banner_url.as_deref(),
        Some("https://cdn.example/b.png")
    );

    // Explicit null clears; the display name (omitted) stays untouched.
    let cleared = service::update_profile(
        &state,
        user_uuid,
        profile_request(r#"{"bio":null,"avatarUrl":null,"bannerUrl":null}"#),
    )
    .await
    .expect("clear bio/avatar/banner");
    assert_eq!(cleared.bio, None);
    assert_eq!(cleared.avatar_url, None);
    assert_eq!(cleared.banner_url, None, "explicit null clears the banner");
    assert_eq!(cleared.display_name, profile.display_name);

    // Omitted fields keep the cleared state; invalid avatar/banner URLs → 422.
    let result = service::update_profile(
        &state,
        user_uuid,
        profile_request(r#"{"avatarUrl":"ftp://evil.example/a.png"}"#),
    )
    .await;
    assert!(
        matches!(
            result,
            Err(UsersError::Api(AppError::UnprocessableEntity(_)))
        ),
        "non-http avatar URL → 422"
    );

    let result = service::update_profile(
        &state,
        user_uuid,
        profile_request(r#"{"bannerUrl":"javascript:alert(1)"}"#),
    )
    .await;
    assert!(
        matches!(
            result,
            Err(UsersError::Api(AppError::UnprocessableEntity(_)))
        ),
        "non-http banner URL → 422"
    );
}

#[tokio::test]
async fn settings_roundtrip_applies_partial_updates() {
    let (state, pool) = test_env().await;
    let user = seed_user(&pool, None).await;
    let user_uuid = Uuid::parse_str(&user).unwrap();

    // First access lazily creates the defaults from the migration.
    let defaults = service::get_settings(&state, user_uuid)
        .await
        .expect("defaults");
    assert!(!defaults.private_account);
    assert_eq!(defaults.dm_policy, DmPolicy::Everyone);
    assert!(defaults.allow_downloads);
    assert!(defaults.notify_push);
    assert!(!defaults.notify_email);
    assert!(defaults.notify_mentions);
    assert!(defaults.autoplay_muted);
    assert!(
        defaults.autoplay,
        "autoplay defaults to on (short-video convention)"
    );
    assert!(defaults.r#loop, "loop defaults to on");

    let updated = service::update_settings(
        &state,
        user_uuid,
        serde_json::from_str::<UpdateSettingsRequest>(
            r#"{"privateAccount":true,"dmPolicy":"nobody","notifyEmail":true,"autoplay":false,"loop":false}"#,
        )
        .unwrap(),
    )
    .await
    .expect("partial update");

    assert!(updated.private_account);
    assert_eq!(updated.dm_policy, DmPolicy::Nobody);
    assert!(updated.notify_email);
    assert!(updated.notify_push, "omitted notifyPush keeps its value");
    assert!(!updated.autoplay, "explicit autoplay=false is applied");
    assert!(!updated.r#loop, "explicit loop=false is applied");

    let reread = service::get_settings(&state, user_uuid)
        .await
        .expect("reread");
    assert!(reread.private_account);
    assert_eq!(reread.dm_policy, DmPolicy::Nobody);
    assert!(reread.notify_email);
    assert!(
        reread.autoplay_muted,
        "omitted autoplayMuted keeps its value"
    );
    assert!(!reread.autoplay, "autoplay persisted");
    assert!(!reread.r#loop, "loop persisted");

    let rows: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM user_settings WHERE user_id = ?")
        .bind(&user)
        .fetch_one(&pool)
        .await
        .expect("count settings");
    assert_eq!(rows, 1, "lazy insert must be idempotent");

    // Invalid dmPolicy value is a request-shape error at the DTO boundary.
    assert!(
        serde_json::from_str::<UpdateSettingsRequest>(r#"{"dmPolicy":"everybody"}"#).is_err(),
        "unknown dmPolicy must be rejected by deserialisation"
    );
}

#[tokio::test]
async fn avatar_presign_validates_type_and_size_and_scopes_keys() {
    let (state, _pool) = test_env().await;
    let user = Uuid::new_v4();

    let invalid_type = service::presign_avatar(
        &state,
        user,
        AvatarPresignRequest {
            content_type: "text/plain".to_string(),
            file_size: 1024,
        },
    )
    .await;
    assert!(matches!(
        invalid_type,
        Err(UsersError::InvalidContentType(_))
    ));

    let zero_size = service::presign_avatar(
        &state,
        user,
        AvatarPresignRequest {
            content_type: "image/png".to_string(),
            file_size: 0,
        },
    )
    .await;
    assert!(matches!(zero_size, Err(UsersError::FileTooLarge(_))));

    let too_large = service::presign_avatar(
        &state,
        user,
        AvatarPresignRequest {
            content_type: "image/jpeg".to_string(),
            file_size: 6 * 1024 * 1024,
        },
    )
    .await;
    assert!(matches!(too_large, Err(UsersError::FileTooLarge(_))));

    let response = service::presign_avatar(
        &state,
        user,
        AvatarPresignRequest {
            content_type: "image/png".to_string(),
            file_size: 2048,
        },
    )
    .await
    .expect("presign ok");

    // No R2 credentials in tests → local mode with the local PUT route.
    assert_eq!(response.mode, MediaUploadMode::Local);
    assert!(
        response.key.starts_with(&format!("avatars/{user}/")),
        "key must be scoped to the user: {}",
        response.key
    );
    assert!(response.key.ends_with(".png"));
    assert_eq!(
        response.upload_url.as_deref(),
        Some(format!("/api/users/me/avatar/local/{}", response.key).as_str())
    );
    assert!(response.public_url.contains(&response.key));
    assert!(service::valid_user_media_key(
        &response.key,
        user,
        "avatars"
    ));
    assert!(!service::valid_user_media_key(
        &response.key,
        Uuid::new_v4(),
        "avatars"
    ));
}

#[tokio::test]
async fn avatar_local_upload_writes_into_the_storage_root() {
    let (state, pool) = test_env().await;
    let user = seed_user(&pool, None).await;
    let user_uuid = Uuid::parse_str(&user).unwrap();

    let presign = service::presign_avatar(
        &state,
        user_uuid,
        AvatarPresignRequest {
            content_type: "image/webp".to_string(),
            file_size: 5,
        },
    )
    .await
    .expect("presign");

    service::store_local_avatar(&state, user_uuid, &presign.key, b"bytes")
        .await
        .expect("local store");

    let stored = state.r2_client.local_storage_root().join(&presign.key);
    let bytes = tokio::fs::read(&stored).await.expect("avatar file exists");
    assert_eq!(bytes, b"bytes");

    // A key scoped to another user must be rejected.
    let foreign_key = format!("avatars/{}/own.png", Uuid::new_v4());
    let result = service::store_local_avatar(&state, user_uuid, &foreign_key, b"bytes").await;
    assert!(matches!(
        result,
        Err(UsersError::Api(AppError::BadRequest(_)))
    ));

    // Empty payloads are rejected before they hit the disk.
    let result = service::store_local_avatar(&state, user_uuid, &presign.key, b"").await;
    assert!(matches!(
        result,
        Err(UsersError::Api(AppError::BadRequest(_)))
    ));
}

#[tokio::test]
async fn banner_presign_validates_type_and_size_and_scopes_keys() {
    let (state, _pool) = test_env().await;
    let user = Uuid::new_v4();

    let invalid_type = service::presign_banner(
        &state,
        user,
        BannerPresignRequest {
            content_type: "application/pdf".to_string(),
            file_size: 1024,
        },
    )
    .await;
    assert!(matches!(
        invalid_type,
        Err(UsersError::InvalidContentType(_))
    ));

    let zero_size = service::presign_banner(
        &state,
        user,
        BannerPresignRequest {
            content_type: "image/png".to_string(),
            file_size: 0,
        },
    )
    .await;
    assert!(matches!(zero_size, Err(UsersError::FileTooLarge(_))));

    // The banner limit (8 MB) is independent of the avatar limit (5 MB).
    let too_large = service::presign_banner(
        &state,
        user,
        BannerPresignRequest {
            content_type: "image/jpeg".to_string(),
            file_size: MAX_BANNER_BYTES + 1,
        },
    )
    .await;
    assert!(matches!(too_large, Err(UsersError::FileTooLarge(_))));

    let response = service::presign_banner(
        &state,
        user,
        BannerPresignRequest {
            content_type: "image/webp; charset=binary".to_string(),
            file_size: 4096,
        },
    )
    .await
    .expect("presign ok");

    // No R2 credentials in tests → local mode with the local PUT route.
    assert_eq!(response.mode, MediaUploadMode::Local);
    assert!(
        response.key.starts_with(&format!("banners/{user}/")),
        "key must be scoped to the user: {}",
        response.key
    );
    assert!(response.key.ends_with(".webp"));
    assert_eq!(
        response.upload_url.as_deref(),
        Some(format!("/api/users/me/banner/local/{}", response.key).as_str())
    );
    assert!(response.public_url.contains(&response.key));
    assert!(service::valid_user_media_key(
        &response.key,
        user,
        "banners"
    ));
    assert!(
        !service::valid_user_media_key(&response.key, Uuid::new_v4(), "banners"),
        "banners are scoped to their owner"
    );
    assert!(
        !service::valid_user_media_key(&response.key, user, "avatars"),
        "a banner key must never validate as an avatar key"
    );
}

#[tokio::test]
async fn banner_local_upload_writes_into_the_storage_root() {
    let (state, pool) = test_env().await;
    let user = seed_user(&pool, None).await;
    let user_uuid = Uuid::parse_str(&user).unwrap();

    let presign = service::presign_banner(
        &state,
        user_uuid,
        BannerPresignRequest {
            content_type: "image/jpeg".to_string(),
            file_size: 5,
        },
    )
    .await
    .expect("presign");

    service::store_local_banner(&state, user_uuid, &presign.key, b"cover")
        .await
        .expect("local store");

    let stored = state.r2_client.local_storage_root().join(&presign.key);
    let bytes = tokio::fs::read(&stored).await.expect("banner file exists");
    assert_eq!(bytes, b"cover");

    // A key scoped to another user must be rejected.
    let foreign_key = format!("banners/{}/own.png", Uuid::new_v4());
    let result = service::store_local_banner(&state, user_uuid, &foreign_key, b"cover").await;
    assert!(matches!(
        result,
        Err(UsersError::Api(AppError::BadRequest(_)))
    ));

    // An avatar key must never pass the banner prefix check.
    let avatar_key = format!("avatars/{user_uuid}/own.png");
    let result = service::store_local_banner(&state, user_uuid, &avatar_key, b"cover").await;
    assert!(matches!(
        result,
        Err(UsersError::Api(AppError::BadRequest(_)))
    ));

    // Empty payloads are rejected before they hit the disk.
    let result = service::store_local_banner(&state, user_uuid, &presign.key, b"").await;
    assert!(matches!(
        result,
        Err(UsersError::Api(AppError::BadRequest(_)))
    ));
}

/// Shared moderation contract of both local user-media paths: a flagged image
/// is rejected (and a pre-existing object under the key removed), safe images
/// store, and a model-less inspector is the documented skip.
#[cfg(feature = "moderation")]
#[tokio::test]
async fn avatar_and_banner_local_uploads_are_moderated() {
    let tempdir = tempfile::tempdir().expect("tempdir");
    let mut config = test_config();
    config.storage_dir = tempdir.path().to_path_buf();
    let pool = test_pool().await;
    let user = seed_user(&pool, None).await;
    let user_uuid = Uuid::parse_str(&user).unwrap();
    let avatar_key = format!("avatars/{user}/own.jpg");
    let banner_key = format!("banners/{user}/own.jpg");

    // Simulate reused keys: previously accepted objects exist.
    for key in [&avatar_key, &banner_key] {
        let path = tempdir.path().join(key);
        tokio::fs::create_dir_all(path.parent().unwrap())
            .await
            .expect("dirs");
        tokio::fs::write(&path, b"previously-safe")
            .await
            .expect("seed object");
    }

    let rejecting = test_state_with_moderator(
        config.clone(),
        pool.clone(),
        Arc::new(FakeImageInspector::rejecting()),
    )
    .await;
    let avatar = service::store_local_avatar(&rejecting, user_uuid, &avatar_key, b"unsafe").await;
    assert!(matches!(avatar, Err(UsersError::ModerationRejected)));
    let banner = service::store_local_banner(&rejecting, user_uuid, &banner_key, b"unsafe").await;
    assert!(matches!(banner, Err(UsersError::ModerationRejected)));
    assert!(!tempdir.path().join(&avatar_key).exists());
    assert!(!tempdir.path().join(&banner_key).exists());

    // Safe verdicts store on both paths.
    let accepting = test_state_with_moderator(
        config.clone(),
        pool.clone(),
        Arc::new(FakeImageInspector::accepting()),
    )
    .await;
    service::store_local_avatar(&accepting, user_uuid, &avatar_key, b"safe-avatar")
        .await
        .expect("safe avatar stored");
    service::store_local_banner(&accepting, user_uuid, &banner_key, b"safe-banner")
        .await
        .expect("safe banner stored");

    // A moderator without an image model skips (accept).
    let skipping = test_state_with_moderator(
        config,
        pool.clone(),
        Arc::new(FakeImageInspector {
            has_model: false,
            decision: Ok(None),
        }),
    )
    .await;
    let skip_key = format!("banners/{user}/skip.jpg");
    service::store_local_banner(&skipping, user_uuid, &skip_key, b"skip-banner")
        .await
        .expect("model-less inspector skips and stores");

    assert!(tempdir.path().join(&avatar_key).exists());
    assert!(tempdir.path().join(&banner_key).exists());
    assert!(tempdir.path().join(&skip_key).exists());
}

/// Inference errors fail closed: nothing is written for any user-media path.
#[cfg(feature = "moderation")]
#[tokio::test]
async fn avatar_local_upload_moderation_errors_fail_closed() {
    let tempdir = tempfile::tempdir().expect("tempdir");
    let mut config = test_config();
    config.storage_dir = tempdir.path().to_path_buf();
    let pool = test_pool().await;
    let state = test_state_with_moderator(
        config,
        pool.clone(),
        Arc::new(FakeImageInspector::failing()),
    )
    .await;
    let user = seed_user(&pool, None).await;
    let user_uuid = Uuid::parse_str(&user).unwrap();
    let key = format!("avatars/{user}/own.png");

    let result = service::store_local_avatar(&state, user_uuid, &key, b"bytes").await;
    assert!(matches!(result, Err(UsersError::ModerationRejected)));
    assert!(!tempdir.path().join(&key).exists());
}

/// Frozen 422 body of a moderation rejection.
#[cfg(feature = "moderation")]
#[tokio::test]
async fn moderation_rejection_uses_the_frozen_422_body() {
    use axum::http::StatusCode;
    use axum::response::IntoResponse;

    let response = UsersError::ModerationRejected.into_response();
    assert_eq!(response.status(), StatusCode::UNPROCESSABLE_ENTITY);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("body");
    assert_eq!(body.as_ref(), br#"{"error":"image_rejected"}"#);
}

/// `AppError::Auth(AuthError::Forbidden)` must surface as 403, not 500
/// (audit B3: the users error mapping used to collapse it into `Internal`).
#[tokio::test]
async fn auth_forbidden_maps_to_403_not_500() {
    use axum::http::StatusCode;
    use axum::response::IntoResponse;

    let error = UsersError::from(AppError::Auth(AuthError::Forbidden));
    assert!(matches!(
        error,
        UsersError::Api(AppError::Auth(AuthError::Forbidden))
    ));

    let response = error.into_response();
    assert_eq!(response.status(), StatusCode::FORBIDDEN);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("body");
    assert_eq!(
        body.as_ref(),
        br#"{"code":"forbidden","error":"Access denied"}"#
    );
}

/// Full local-mode flow: presign → upload → PATCH `bannerUrl` → profile shows
/// the cover; the public URL resolves to the stored file (media mount target).
#[tokio::test]
async fn banner_presign_upload_patch_roundtrip() {
    let (state, pool) = test_env().await;
    let user = seed_user(&pool, None).await;
    let user_uuid = Uuid::parse_str(&user).unwrap();

    let presign = service::presign_banner(
        &state,
        user_uuid,
        BannerPresignRequest {
            content_type: "image/png".to_string(),
            file_size: 11,
        },
    )
    .await
    .expect("presign");
    service::store_local_banner(&state, user_uuid, &presign.key, b"cover-bytes")
        .await
        .expect("upload");

    // The public URL points at the media mount and the object exists there.
    assert_eq!(
        presign.public_url,
        format!("http://localhost:8000/media/{}", presign.key)
    );
    let stored = state.r2_client.local_storage_root().join(&presign.key);
    assert_eq!(
        tokio::fs::read(&stored).await.expect("banner file"),
        b"cover-bytes"
    );

    // Persist the public URL; the fresh profile (and a re-read) return it.
    let patched = service::update_profile(
        &state,
        user_uuid,
        profile_request(&format!(r#"{{"bannerUrl":"{}"}}"#, presign.public_url)),
    )
    .await
    .expect("patch banner");
    assert_eq!(
        patched.banner_url.as_deref(),
        Some(presign.public_url.as_str())
    );

    let reread = service::get_my_profile(&state.db, &user)
        .await
        .expect("read")
        .expect("profile exists");
    assert_eq!(
        reread.banner_url.as_deref(),
        Some(presign.public_url.as_str())
    );

    // Omitted bannerUrl keeps the cover; explicit null clears it.
    let kept = service::update_profile(&state, user_uuid, profile_request(r#"{"bio":"x"}"#))
        .await
        .expect("patch bio only");
    assert_eq!(
        kept.banner_url.as_deref(),
        Some(presign.public_url.as_str())
    );

    let cleared =
        service::update_profile(&state, user_uuid, profile_request(r#"{"bannerUrl":null}"#))
            .await
            .expect("clear banner");
    assert_eq!(cleared.banner_url, None);
}

#[tokio::test]
async fn password_change_verifies_current_password_and_revokes_tokens() {
    let (state, pool) = test_env().await;
    let user = seed_user(&pool, None).await;
    let user_uuid = Uuid::parse_str(&user).unwrap();

    // Google-only accounts (no admin_users row) get a clear 400.
    let google_only = service::change_password(
        &state,
        user_uuid,
        ChangePasswordRequest {
            current_password: "whatever".to_string(),
            new_password: "new-password".to_string(),
        },
    )
    .await;
    assert!(matches!(
        google_only,
        Err(UsersError::Api(AppError::BadRequest(_)))
    ));

    seed_admin_credentials(&pool, &user, "old-password").await;
    auth_repository::save_refresh_token(&state.db, &user, "hash-1", 30)
        .await
        .expect("seed refresh token");

    let profile = service::get_my_profile(&state.db, &user)
        .await
        .expect("read")
        .expect("exists");
    assert!(
        profile.has_password,
        "hasPassword reflects the admin_users row"
    );

    // Wrong current password → 400, new one too short → 422.
    let wrong = service::change_password(
        &state,
        user_uuid,
        ChangePasswordRequest {
            current_password: "wrong".to_string(),
            new_password: "new-password".to_string(),
        },
    )
    .await;
    assert!(matches!(
        wrong,
        Err(UsersError::Api(AppError::BadRequest(_)))
    ));

    let short = service::change_password(
        &state,
        user_uuid,
        ChangePasswordRequest {
            current_password: "old-password".to_string(),
            new_password: "short".to_string(),
        },
    )
    .await;
    assert!(matches!(
        short,
        Err(UsersError::Api(AppError::UnprocessableEntity(_)))
    ));

    service::change_password(
        &state,
        user_uuid,
        ChangePasswordRequest {
            current_password: "old-password".to_string(),
            new_password: "new-password".to_string(),
        },
    )
    .await
    .expect("password change");

    let credentials = repository::find_admin_credentials(&state.db, &user)
        .await
        .expect("read credentials")
        .expect("row exists");
    assert!(
        password::verify_password("new-password", &credentials.password_hash).expect("verify new")
    );
    assert!(
        !password::verify_password("old-password", &credentials.password_hash).expect("verify old"),
        "old password must stop matching"
    );

    let revoked: i64 =
        sqlx::query_scalar("SELECT revoked FROM refresh_tokens WHERE token_hash = 'hash-1'")
            .fetch_one(&pool)
            .await
            .expect("token row");
    assert_eq!(revoked, 1, "all refresh tokens are revoked after a change");
}

#[tokio::test]
async fn delete_account_soft_deletes_and_hides_the_user() {
    let (state, pool) = test_env().await;
    let user = seed_user(&pool, None).await;
    let user_uuid = Uuid::parse_str(&user).unwrap();
    let creator = seed_user(&pool, Some("creator")).await;
    let video = seed_ready_video(&pool, &creator, 100).await;

    // Password accounts must confirm; the check fails without/with a bad password.
    seed_admin_credentials(&pool, &user, "secret-password").await;
    let missing = service::delete_account(&state, user_uuid, None).await;
    assert!(matches!(
        missing,
        Err(UsersError::Api(AppError::BadRequest(_)))
    ));
    let wrong = service::delete_account(&state, user_uuid, Some("nope".to_string())).await;
    assert!(matches!(
        wrong,
        Err(UsersError::Api(AppError::BadRequest(_)))
    ));

    auth_repository::save_refresh_token(&state.db, &user, "hash-delete", 30)
        .await
        .expect("seed refresh token");

    service::delete_account(&state, user_uuid, Some("secret-password".to_string()))
        .await
        .expect("delete with password");

    // Profile gone, videos endpoint 404s for outside viewers, token revoked.
    assert!(
        service::get_user_profile(&state.db, &user, None)
            .await
            .expect("read profile")
            .is_none(),
        "deleted users must resolve as 404"
    );
    let still_active: Option<String> =
        sqlx::query_scalar("SELECT id FROM users WHERE id = ? AND deleted_at IS NULL")
            .bind(&user)
            .fetch_optional(&pool)
            .await
            .expect("exists check");
    assert!(still_active.is_none());
    assert!(matches!(
        service::get_user_videos(&state.db, &user, None, None).await,
        Err(UsersError::Api(AppError::NotFound(_)))
    ));
    let revoked: i64 =
        sqlx::query_scalar("SELECT revoked FROM refresh_tokens WHERE token_hash = 'hash-delete'")
            .fetch_one(&pool)
            .await
            .expect("token row");
    assert_eq!(revoked, 1);

    // Deleting again stays a quiet no-op (idempotent 204).
    service::delete_account(&state, user_uuid, Some("secret-password".to_string()))
        .await
        .expect("repeat delete ok");

    // Google-only accounts delete without a password.
    let google_user = seed_user(&pool, None).await;
    service::delete_account(&state, Uuid::parse_str(&google_user).unwrap(), None)
        .await
        .expect("google-only delete");
    assert!(
        service::get_user_profile(&state.db, &google_user, None)
            .await
            .expect("read profile")
            .is_none()
    );

    // The deleted author's videos stay loadable via direct link metadata but
    // never through the profile videos endpoint (404 above) — sanity: the
    // video row itself is untouched.
    let exists: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM videos WHERE id = ?)")
        .bind(&video)
        .fetch_one(&pool)
        .await
        .expect("video exists");
    assert!(exists);
}

#[tokio::test]
async fn refresh_rejects_deleted_accounts() {
    let (state, pool) = test_env().await;
    let user = seed_user(&pool, None).await;

    // Seed an unrevoked refresh token *after* marking the account deleted, so
    // the guard under test (not the revocation) is what rejects the refresh.
    auth_repository::save_refresh_token(&state.db, &user, "hash-live", 30)
        .await
        .expect("seed refresh token");
    sqlx::query("UPDATE users SET deleted_at = 123 WHERE id = ?")
        .bind(&user)
        .execute(&pool)
        .await
        .expect("soft delete");

    let result = auth_service::refresh_tokens(&state, "raw-token").await;
    // "raw-token" hashes to a different value → not found; use the seeded hash.
    assert!(matches!(
        result,
        Err(AppError::Auth(AuthError::InvalidRefreshToken))
    ));

    let hash = crate::core::security::hash_token("raw-token");
    sqlx::query("UPDATE refresh_tokens SET token_hash = ? WHERE token_hash = 'hash-live'")
        .bind(&hash)
        .execute(&pool)
        .await
        .expect("point token at raw-token");

    let result = auth_service::refresh_tokens(&state, "raw-token").await;
    assert!(
        matches!(result, Err(AppError::Auth(AuthError::Forbidden))),
        "deleted accounts must not refresh tokens"
    );
}

#[tokio::test]
async fn saved_list_paginates_in_save_order_and_filters_hidden_videos() {
    let (state, pool) = test_env().await;
    let user = seed_user(&pool, None).await;
    let user_uuid = Uuid::parse_str(&user).unwrap();
    let creator = seed_user(&pool, Some("creator.one")).await;

    let v1 = seed_ready_video(&pool, &creator, 1_000).await;
    let v2 = seed_ready_video(&pool, &creator, 2_000).await;
    let v3 = seed_ready_video(&pool, &creator, 3_000).await;
    seed_saved(&pool, &user, &v1, 100).await;
    seed_saved(&pool, &user, &v2, 200).await;
    seed_saved(&pool, &user, &v3, 300).await;

    let page1 = service::get_saved_videos(&state, user_uuid, list_query(None, Some(2)))
        .await
        .expect("page 1");
    let ids: Vec<&str> = page1.videos.iter().map(|video| video.id.as_str()).collect();
    assert_eq!(ids, vec![v3.as_str(), v2.as_str()], "newest save first");
    assert_eq!(
        page1.next_cursor.as_deref(),
        Some(format!("200:{v2}").as_str()),
        "cursor encodes the last row as <createdAt>:<videoId>"
    );
    assert_eq!(
        page1.videos[0].author.username.as_deref(),
        Some("creator.one")
    );

    let page2 = service::get_saved_videos(
        &state,
        user_uuid,
        list_query(page1.next_cursor.clone(), Some(2)),
    )
    .await
    .expect("page 2");
    let ids: Vec<&str> = page2.videos.iter().map(|video| video.id.as_str()).collect();
    assert_eq!(ids, vec![v1.as_str()]);
    assert_eq!(page2.next_cursor, None, "last page has no cursor");

    // Other users have their own, empty list.
    let other = seed_user(&pool, None).await;
    let other_list = service::get_saved_videos(
        &state,
        Uuid::parse_str(&other).unwrap(),
        list_query(None, None),
    )
    .await
    .expect("other list");
    assert!(other_list.videos.is_empty());

    // Pending videos never show up, even when bookmarked.
    let pending = Uuid::new_v4().to_string();
    sqlx::query(
        "INSERT INTO videos (id, creator_id, title, hashtags, raw_file_key, status, visibility, created_at, updated_at)
         VALUES (?, ?, 'Pending', '[]', 'raw/p.mp4', 'pending', 'public', 10, 10)",
    )
    .bind(&pending)
    .bind(&creator)
    .execute(&pool)
    .await
    .expect("seed pending video");
    seed_saved(&pool, &user, &pending, 500).await;
    let filtered = service::get_saved_videos(&state, user_uuid, list_query(None, Some(10)))
        .await
        .expect("filtered list");
    assert!(
        filtered.videos.iter().all(|video| video.id != pending),
        "non-ready videos must be filtered"
    );

    // Deleted creators disappear from the list (wave-2 soft delete).
    let muted_creator = seed_user(&pool, Some("gone.creator")).await;
    let hidden = seed_ready_video(&pool, &muted_creator, 4_000).await;
    seed_saved(&pool, &user, &hidden, 600).await;
    let visible = service::get_saved_videos(&state, user_uuid, list_query(None, Some(10)))
        .await
        .expect("list before delete");
    assert!(visible.videos.iter().any(|video| video.id == hidden));

    sqlx::query("UPDATE users SET deleted_at = 999 WHERE id = ?")
        .bind(&muted_creator)
        .execute(&pool)
        .await
        .expect("soft delete creator");
    let filtered = service::get_saved_videos(&state, user_uuid, list_query(None, Some(10)))
        .await
        .expect("list after delete");
    assert!(
        filtered.videos.iter().all(|video| video.id != hidden),
        "videos of deleted creators must be filtered"
    );
}

#[tokio::test]
async fn liked_list_mirrors_the_saved_list_shape() {
    let (state, pool) = test_env().await;
    let user = seed_user(&pool, None).await;
    let user_uuid = Uuid::parse_str(&user).unwrap();
    let creator = seed_user(&pool, Some("like.creator")).await;

    let v1 = seed_ready_video(&pool, &creator, 1_000).await;
    let v2 = seed_ready_video(&pool, &creator, 2_000).await;
    seed_like(&pool, &user, &v1, 100).await;
    seed_like(&pool, &user, &v2, 200).await;

    let list = service::get_liked_videos(&state, user_uuid, list_query(None, Some(1)))
        .await
        .expect("liked page 1");
    assert_eq!(list.videos.len(), 1);
    assert_eq!(list.videos[0].id, v2, "newest like first");
    assert_eq!(
        list.videos[0].author.username.as_deref(),
        Some("like.creator")
    );
    assert!(list.next_cursor.is_some());

    let page2 =
        service::get_liked_videos(&state, user_uuid, list_query(list.next_cursor, Some(10)))
            .await
            .expect("liked page 2");
    assert_eq!(page2.videos.len(), 1);
    assert_eq!(page2.videos[0].id, v1);
    assert_eq!(page2.next_cursor, None);

    // Unliked videos are gone once the membership row is removed.
    sqlx::query("DELETE FROM likes WHERE user_id = ? AND video_id = ?")
        .bind(&user)
        .bind(&v2)
        .execute(&pool)
        .await
        .expect("remove like");
    let list = service::get_liked_videos(&state, user_uuid, list_query(None, Some(10)))
        .await
        .expect("liked after removal");
    assert_eq!(list.videos.len(), 1);
    assert_eq!(list.videos[0].id, v1);
}

/// Profile video responses carry the save counter (`savesCount`) like the
/// feed and detail responses.
#[tokio::test]
async fn profile_videos_expose_the_save_counter() {
    let (state, pool) = test_env().await;
    let creator = seed_user(&pool, Some("counter.creator")).await;
    let video = seed_ready_video(&pool, &creator, 1_000).await;
    sqlx::query(
        "INSERT INTO video_stats (video_id, save_count, updated_at) VALUES (?, 4, 0)
         ON CONFLICT(video_id) DO UPDATE SET save_count = 4",
    )
    .bind(&video)
    .execute(&pool)
    .await
    .expect("seed save counter");

    let response = service::get_user_videos(&state.db, &creator, None, None)
        .await
        .expect("profile videos");
    assert_eq!(response.videos.len(), 1);
    assert_eq!(response.videos[0].saves_count, 4);
}

fn public_key_request(public_key: &str, alg: &str) -> PutPublicKeyRequest {
    PutPublicKeyRequest {
        public_key: public_key.to_string(),
        alg: alg.to_string(),
    }
}

#[tokio::test]
async fn public_key_roundtrip_stores_and_returns_the_exact_key() {
    let (state, pool) = test_env().await;
    let user = seed_user(&pool, None).await;
    let user_uuid = Uuid::parse_str(&user).unwrap();
    let other = seed_user(&pool, None).await;

    // No key yet: the lookup answers with all-None fields (200 semantics).
    let empty = service::get_public_key(&state.db, &user)
        .await
        .expect("lookup ok");
    assert!(empty.public_key.is_none());
    assert!(empty.alg.is_none());
    assert!(empty.updated_at.is_none());

    // A raw P-256 point encoded as base64url is accepted verbatim.
    let key = "BNoRDY2dJ1j8oOZ2f8jE9y2c7l4QwWnW4zWz7cJ0kLmN1oPqRsTuVwXyZ-_0123456789abcdef";
    service::set_public_key(
        &state,
        user_uuid,
        public_key_request(key, E2E_PUBLIC_KEY_ALG),
    )
    .await
    .expect("store key");

    let stored = service::get_public_key(&state.db, &user)
        .await
        .expect("lookup ok");
    assert_eq!(stored.public_key.as_deref(), Some(key), "verbatim storage");
    assert_eq!(stored.alg.as_deref(), Some(E2E_PUBLIC_KEY_ALG));
    assert!(
        stored.updated_at.is_some_and(|at| at > 0),
        "updatedAt must be a real timestamp"
    );

    // The other user's lookup is independent and empty.
    let other_lookup = service::get_public_key(&state.db, &other)
        .await
        .expect("other lookup ok");
    assert!(other_lookup.public_key.is_none());

    // Re-publishing overwrites the stored key (key rotation).
    let rotated = "ZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZ";
    service::set_public_key(
        &state,
        user_uuid,
        public_key_request(rotated, E2E_PUBLIC_KEY_ALG),
    )
    .await
    .expect("rotate key");
    let stored = service::get_public_key(&state.db, &user)
        .await
        .expect("lookup ok");
    assert_eq!(stored.public_key.as_deref(), Some(rotated));
}

#[tokio::test]
async fn public_key_validation_rejects_bad_shapes() {
    let (state, pool) = test_env().await;
    let user = seed_user(&pool, None).await;
    let user_uuid = Uuid::parse_str(&user).unwrap();

    // Empty key → 422.
    let result = service::set_public_key(
        &state,
        user_uuid,
        public_key_request("", E2E_PUBLIC_KEY_ALG),
    )
    .await;
    assert!(matches!(
        result,
        Err(UsersError::Api(AppError::UnprocessableEntity(_)))
    ));

    // Overlong key → 422 (boundary: exactly the limit passes).
    let overlong = "a".repeat(MAX_PUBLIC_KEY_CHARS + 1);
    let result = service::set_public_key(
        &state,
        user_uuid,
        public_key_request(&overlong, E2E_PUBLIC_KEY_ALG),
    )
    .await;
    assert!(matches!(
        result,
        Err(UsersError::Api(AppError::UnprocessableEntity(_)))
    ));
    let at_limit = "a".repeat(MAX_PUBLIC_KEY_CHARS);
    service::set_public_key(
        &state,
        user_uuid,
        public_key_request(&at_limit, E2E_PUBLIC_KEY_ALG),
    )
    .await
    .expect("key at the char limit is accepted");

    // Non-base64url characters → 422.
    for invalid in [
        "has space",
        "has+plus",
        "has/slash",
        "has=padding",
        "ümlaut",
    ] {
        let result = service::set_public_key(
            &state,
            user_uuid,
            public_key_request(invalid, E2E_PUBLIC_KEY_ALG),
        )
        .await;
        assert!(
            matches!(
                result,
                Err(UsersError::Api(AppError::UnprocessableEntity(_)))
            ),
            "'{invalid}' must be rejected"
        );
    }

    // Unknown algorithms → 422 (whitelist).
    let result =
        service::set_public_key(&state, user_uuid, public_key_request("AQID", "rsa-2048")).await;
    assert!(matches!(
        result,
        Err(UsersError::Api(AppError::UnprocessableEntity(_)))
    ));

    // Nothing invalid was persisted: the last valid key is still stored.
    let stored = service::get_public_key(&state.db, &user)
        .await
        .expect("lookup ok");
    assert_eq!(stored.public_key.as_deref(), Some(at_limit.as_str()));
}

#[tokio::test]
async fn public_key_lookup_404s_for_unknown_and_deleted_users() {
    let (state, pool) = test_env().await;
    let user = seed_user(&pool, None).await;

    // Unknown id → 404 semantics.
    let result = service::get_public_key(&state.db, "no-such-user").await;
    assert!(matches!(
        result,
        Err(UsersError::Api(AppError::NotFound(_)))
    ));

    // Soft-deleted users disappear exactly like on `GET /users/{id}`.
    sqlx::query("UPDATE users SET deleted_at = 999 WHERE id = ?")
        .bind(&user)
        .execute(&pool)
        .await
        .expect("soft delete");
    let result = service::get_public_key(&state.db, &user).await;
    assert!(matches!(
        result,
        Err(UsersError::Api(AppError::NotFound(_)))
    ));
    let result = service::set_public_key(
        &state,
        Uuid::parse_str(&user).unwrap(),
        public_key_request("AQID", E2E_PUBLIC_KEY_ALG),
    )
    .await;
    assert!(matches!(
        result,
        Err(UsersError::Api(AppError::NotFound(_)))
    ));
}

/// Top-5 private account: the profile keeps the mini card visible (name,
/// @handle, avatar, counters) but hides the bio and reports the viewer-relative
/// `followStatus`/`canViewContent` contract.
#[tokio::test]
async fn private_profile_hides_bio_and_reports_follow_status() {
    let (state, pool) = test_env().await;
    let creator = seed_user(&pool, Some("private.one")).await;
    let creator_uuid = Uuid::parse_str(&creator).unwrap();
    service::update_profile(
        &state,
        creator_uuid,
        profile_request(r#"{"bio":"only for friends"}"#),
    )
    .await
    .expect("bio set");
    set_private_account(&pool, &creator).await;
    let stranger = seed_user(&pool, None).await;

    // Anonymous viewer: locked, bio hidden, mini profile visible.
    let locked = service::get_user_profile(&state.db, &creator, None)
        .await
        .expect("read profile")
        .expect("user exists");
    assert!(!locked.can_view_content);
    assert_eq!(locked.bio, None, "locked private profile hides the bio");
    assert_eq!(locked.username.as_deref(), Some("private.one"));
    assert_eq!(locked.follow_status, FollowStatus::None);
    assert!(!locked.is_following);

    // A pending request is reported but does not unlock content.
    seed_follow_request(&pool, &stranger, &creator).await;
    let requested = service::get_user_profile(&state.db, &creator, Some(&stranger))
        .await
        .expect("read profile")
        .expect("user exists");
    assert_eq!(requested.follow_status, FollowStatus::Requested);
    assert!(!requested.can_view_content);
    assert_eq!(requested.bio, None);

    // An approved follower sees the bio and counts as following.
    seed_follow_edge(&pool, &stranger, &creator).await;
    let following = service::get_user_profile(&state.db, &creator, Some(&stranger))
        .await
        .expect("read profile")
        .expect("user exists");
    assert_eq!(following.follow_status, FollowStatus::Following);
    assert!(following.can_view_content);
    assert_eq!(following.bio.as_deref(), Some("only for friends"));
    assert!(following.is_following);

    // The owner always sees their own profile in full.
    let own = service::get_user_profile(&state.db, &creator, Some(&creator))
        .await
        .expect("read profile")
        .expect("user exists");
    assert!(own.can_view_content);
    assert_eq!(own.bio.as_deref(), Some("only for friends"));
    assert_eq!(own.follow_status, FollowStatus::None);

    // An incoming request (owner → viewer) is reported as `incoming`.
    let incoming_viewer = seed_user(&pool, None).await;
    seed_follow_request(&pool, &creator, &incoming_viewer).await;
    let incoming = service::get_user_profile(&state.db, &creator, Some(&incoming_viewer))
        .await
        .expect("read profile")
        .expect("user exists");
    assert_eq!(incoming.follow_status, FollowStatus::Incoming);
}

/// Top-5 private account: the profile videos endpoint answers 200 with an empty
/// list plus `canViewContent: false` for locked viewers (chosen over 403) and
/// the full list for the owner/approved followers.
#[tokio::test]
async fn private_profile_videos_are_locked_unless_owner_or_follower() {
    let (state, pool) = test_env().await;
    let creator = seed_user(&pool, Some("locked.creator")).await;
    let v1 = seed_ready_video(&pool, &creator, 1_000).await;
    let v2 = seed_ready_video(&pool, &creator, 2_000).await;
    set_private_account(&pool, &creator).await;

    // Anonymous viewer: locked shape, never 404 (the profile is visible).
    let locked = service::get_user_videos(&state.db, &creator, None, None)
        .await
        .expect("locked list");
    assert!(locked.videos.is_empty());
    assert_eq!(locked.total, 0);
    assert!(!locked.can_view_content);

    // Authenticated stranger and pending requester: still locked.
    let stranger = seed_user(&pool, None).await;
    let requester = seed_user(&pool, None).await;
    seed_follow_request(&pool, &requester, &creator).await;
    for viewer in [&stranger, &requester] {
        let locked = service::get_user_videos(&state.db, &creator, Some(viewer), None)
            .await
            .expect("locked list");
        assert!(locked.videos.is_empty());
        assert!(!locked.can_view_content);
    }

    // Approved follower: full list.
    seed_follow_edge(&pool, &stranger, &creator).await;
    let visible = service::get_user_videos(&state.db, &creator, Some(&stranger), None)
        .await
        .expect("follower list");
    assert_eq!(visible.total, 2);
    assert!(visible.can_view_content);
    let ids: Vec<&str> = visible.videos.iter().map(|v| v.id.as_str()).collect();
    assert!(ids.contains(&v1.as_str()) && ids.contains(&v2.as_str()));

    // Owner: full list without any follow edge.
    let own = service::get_user_videos(&state.db, &creator, Some(&creator), None)
        .await
        .expect("owner list");
    assert_eq!(own.total, 2);
    assert!(own.can_view_content);
}

/// P0 ghost guard: terminal failures (`rejected`/`failed`) never show on the
/// owner's profile — uploads in flight (`pending`/`processing`) still do, so
/// the uploader can watch their queue.
#[tokio::test]
async fn owner_video_list_hides_terminal_failures_but_shows_in_flight() {
    let (state, pool) = test_env().await;
    let creator = seed_user(&pool, Some("ghost.owner")).await;

    let mut statuses = vec!["pending", "processing", "rejected", "failed"];
    let mut by_status = std::collections::HashMap::new();
    for (index, status) in statuses.drain(..).enumerate() {
        let id = Uuid::new_v4().to_string();
        sqlx::query(
            "INSERT INTO videos (id, creator_id, title, hashtags, raw_file_key, status, visibility, created_at, updated_at)
             VALUES (?, ?, ?, '[]', 'raw/x.mp4', ?, 'public', ?, ?)",
        )
        .bind(&id)
        .bind(&creator)
        .bind(format!("Video {status}"))
        .bind(status)
        .bind(index as i64)
        .bind(index as i64)
        .execute(&pool)
        .await
        .expect("seed status video");
        by_status.insert(status, id);
    }

    let own = service::get_user_videos(&state.db, &creator, Some(&creator), None)
        .await
        .expect("owner list");
    let ids: Vec<&str> = own.videos.iter().map(|video| video.id.as_str()).collect();
    assert_eq!(own.total, 2, "only in-flight videos remain: {ids:?}");
    assert!(ids.contains(&by_status["pending"].as_str()));
    assert!(ids.contains(&by_status["processing"].as_str()));
    assert!(
        !ids.contains(&by_status["rejected"].as_str())
            && !ids.contains(&by_status["failed"].as_str()),
        "terminal failures must never surface on the profile"
    );
}
