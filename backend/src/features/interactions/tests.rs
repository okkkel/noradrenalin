//! Backend tests for the interactions feature.
//!
//! Everything runs against a fully migrated in-memory SQLite database; no
//! external services are required. The helpers are `pub(crate)` so the
//! comments test module can reuse the same environment.

use std::path::PathBuf;
use std::str::FromStr;
use std::sync::Arc;
use std::time::Duration;

use sqlx::SqlitePool;
use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions};
use uuid::Uuid;

use crate::core::config::{AppState, Config};
#[cfg(feature = "moderation")]
use crate::core::moderation::{ImageDecision, ImageInspector, ImageScores};
use crate::core::storage::R2Client;
use crate::features::interactions::types::{Reaction, SaveResponse, VideoStatsResponse};
use crate::features::interactions::{repository, service};

/// Creates a migrated in-memory database (foreign keys enabled like prod).
pub(crate) async fn test_pool() -> SqlitePool {
    let options = SqliteConnectOptions::from_str("sqlite::memory:")
        .expect("sqlite options")
        .create_if_missing(true)
        .foreign_keys(true);

    let pool = SqlitePoolOptions::new()
        .max_connections(1)
        .connect_with(options)
        .await
        .expect("in-memory pool");

    sqlx::migrate!("./migrations")
        .run(&pool)
        .await
        .expect("migrations apply");

    pool
}

/// File-backed WAL pool with several connections for lock-contention tests.
///
/// The shared in-memory fixture is capped at one connection and therefore
/// serializes every call; this pool mirrors the production writer setup
/// (WAL + concurrent connections) closely enough to expose
/// `SQLITE_BUSY_SNAPSHOT`. The returned `TempDir` must stay alive for the
/// duration of the test.
async fn concurrent_test_pool() -> (tempfile::TempDir, SqlitePool) {
    let dir = tempfile::tempdir().expect("tempdir");
    let path = dir.path().join("swipe-concurrency.sqlite3");

    let options = SqliteConnectOptions::new()
        .filename(&path)
        .create_if_missing(true)
        .journal_mode(SqliteJournalMode::Wal)
        .foreign_keys(true)
        .busy_timeout(Duration::from_secs(5));

    let pool = SqlitePoolOptions::new()
        .max_connections(8)
        .connect_with(options)
        .await
        .expect("file-backed pool");

    sqlx::migrate!("./migrations")
        .run(&pool)
        .await
        .expect("migrations apply");

    (dir, pool)
}

/// Builds a `Config` for tests (mirrors `core::router` tests).
///
/// `public_app_url` defaults to `None` so the relative-URL fallback is the
/// tested default; individual tests opt into an absolute URL.
pub(crate) fn test_config() -> Config {
    Config {
        host: "0.0.0.0".to_string(),
        port: 8000,
        database_url: "sqlite::memory:".to_string(),
        jwt_secret: "test-secret".to_string(),
        base_dir: PathBuf::from("/tmp"),
        storage_dir: std::env::temp_dir().join(format!("swipe-test-storage-{}", Uuid::new_v4())),
        upload_dir: std::env::temp_dir().join(format!("swipe-test-uploads-{}", Uuid::new_v4())),
        max_file_size_mb: 50,
        storage_quota_mb: 0,
        upload_rate_limit_per_minute: 0,
        upload_daily_limit_per_user: 0,
        upload_session_ttl_minutes: 60,
        telemetry_retention_days: 30,
        video_score_recompute_interval_secs: 300,
        google_client_id: "test-client-id".to_string(),
        jwt_access_expiration_minutes: 15,
        jwt_refresh_expiration_days: 30,
        cookie_secure: false,
        admin_email: None,
        admin_password: None,
        admin_login_enabled: false,
        r2_account_id: None,
        r2_access_key_id: None,
        r2_secret_access_key: None,
        r2_bucket_name: "test-bucket".to_string(),
        r2_endpoint_url: None,
        r2_public_url_prefix: "http://localhost:8000/media".to_string(),
        local_media_base_url: "http://localhost:8000/media".to_string(),
        moderation_nsfw_model_path: None,
        moderation_violence_model_path: None,
        moderation_nsfw_threshold: 0.6,
        moderation_violence_threshold: 0.6,
        moderation_allow_fallback: true,
        feed_w_like: 1.0,
        feed_w_watch: 1.5,
        feed_w_share: 2.0,
        follow_boost: 0.75,
        public_app_url: None,
        cors_allowed_origins: String::new(),
        sse_keepalive_secs: 15,
        ticket_secret: None,
        i18n_catalog_path: PathBuf::new(),
    }
}

/// Wraps a config and pool into a full `AppState` for service-level tests.
pub(crate) async fn test_state_with(config: Config, pool: SqlitePool) -> AppState {
    AppState {
        db: pool,
        config: config.clone(),
        google_client: google_oauth::AsyncClient::new("test-client-id"),
        r2_client: Arc::new(R2Client::new(&config).await),
        processing_queue: tokio::sync::mpsc::channel(1).0,
        job_events: tokio::sync::broadcast::channel(1).0,
        chat_hub: Arc::new(crate::features::chat::ChatHub::new()),
        #[cfg(feature = "moderation")]
        moderator: None,
        #[cfg(feature = "moderation")]
        video_moderator: None,
    }
}

#[cfg(feature = "moderation")]
/// Like [`test_state_with`] but with a deterministic moderator injected, so
/// moderation tests never need ONNX model files.
pub(crate) async fn test_state_with_moderator(
    config: Config,
    pool: SqlitePool,
    moderator: Arc<dyn ImageInspector>,
) -> AppState {
    let mut state = test_state_with(config, pool).await;
    state.moderator = Some(moderator);
    state
}

#[cfg(feature = "moderation")]
/// Deterministic [`ImageInspector`] for moderation tests.
///
/// `has_model = false` reproduces a moderator without loaded ONNX models;
/// `decision = Err(..)` an inference failure (fail closed).
pub(crate) struct FakeImageInspector {
    pub(crate) has_model: bool,
    pub(crate) decision: Result<Option<ImageDecision>, String>,
}

#[cfg(feature = "moderation")]
impl FakeImageInspector {
    /// Accepts every image (safe scores).
    pub(crate) fn accepting() -> Self {
        Self {
            has_model: true,
            decision: Ok(Some(ImageDecision {
                accepted: true,
                scores: ImageScores {
                    nsfw: 0.05,
                    violence: 0.02,
                },
                reason: None,
            })),
        }
    }

    /// Rejects every image with an NSFW reason.
    pub(crate) fn rejecting() -> Self {
        Self {
            has_model: true,
            decision: Ok(Some(ImageDecision {
                accepted: false,
                scores: ImageScores {
                    nsfw: 0.97,
                    violence: 0.03,
                },
                reason: Some("NSFW content detected (score: 0.97)".to_string()),
            })),
        }
    }

    /// Fails every inspection (callers must fail closed).
    pub(crate) fn failing() -> Self {
        Self {
            has_model: true,
            decision: Err("onnx session crashed".to_string()),
        }
    }
}

#[cfg(feature = "moderation")]
impl ImageInspector for FakeImageInspector {
    fn has_image_model(&self) -> bool {
        self.has_model
    }

    fn inspect_image(&self, _bytes: &[u8]) -> Result<Option<ImageDecision>, String> {
        self.decision.clone()
    }
}

/// Convenience: default config + fresh migrated pool wrapped in an `AppState`.
pub(crate) async fn test_env() -> (AppState, SqlitePool) {
    let pool = test_pool().await;
    let state = test_state_with(test_config(), pool.clone()).await;
    (state, pool)
}

/// Inserts a minimal user row and returns its id.
pub(crate) async fn seed_user(pool: &SqlitePool, username: Option<&str>) -> String {
    let id = Uuid::new_v4().to_string();
    sqlx::query("INSERT INTO users (id, google_id, email, name, username) VALUES (?, ?, ?, ?, ?)")
        .bind(&id)
        .bind(format!("google-{id}"))
        .bind(format!("{id}@test.invalid"))
        .bind("Test User")
        .bind(username)
        .execute(pool)
        .await
        .expect("seed user");
    id
}

/// Inserts a minimal video row and returns its id.
pub(crate) async fn seed_video(pool: &SqlitePool, creator_id: &str) -> String {
    let id = Uuid::new_v4().to_string();
    let now = chrono::Utc::now().timestamp();
    sqlx::query(
        "INSERT INTO videos (id, creator_id, title, hashtags, raw_file_key, status, created_at, updated_at)
         VALUES (?, ?, 'Test video', '[]', 'uploads/raw.mp4', 'ready', ?, ?)",
    )
    .bind(&id)
    .bind(creator_id)
    .bind(now)
    .bind(now)
    .execute(pool)
    .await
    .expect("seed video");
    id
}

/// Convenience: seed one creator + one video for that creator.
pub(crate) async fn seed_video_with_creator(pool: &SqlitePool) -> (String, String) {
    let creator = seed_user(pool, None).await;
    let video = seed_video(pool, &creator).await;
    (creator, video)
}

/// Returns the number of rows for a known membership table (test helper).
async fn count_rows(pool: &SqlitePool, table: &'static str, video_id: &str) -> i64 {
    let query = match table {
        "likes" => "SELECT COUNT(*) FROM likes WHERE video_id = ?",
        "dislikes" => "SELECT COUNT(*) FROM dislikes WHERE video_id = ?",
        "shares" => "SELECT COUNT(*) FROM shares WHERE video_id = ?",
        other => panic!("unknown membership table '{other}'"),
    };

    sqlx::query_scalar(query)
        .bind(video_id)
        .fetch_one(pool)
        .await
        .expect("count rows")
}

#[tokio::test]
async fn like_is_idempotent_and_moves_the_counter_once() {
    let pool = test_pool().await;
    let user = seed_user(&pool, None).await;
    let (_, video) = seed_video_with_creator(&pool).await;

    let first = repository::set_reaction(&pool, &video, &user, Reaction::Like, true)
        .await
        .expect("like ok")
        .expect("video exists");
    assert_eq!(first.like_count, 1);
    assert!(first.liked);
    assert!(!first.disliked);

    let second = repository::set_reaction(&pool, &video, &user, Reaction::Like, true)
        .await
        .expect("repeat like ok")
        .expect("video exists");
    assert_eq!(second.like_count, 1, "repeat like must not double-count");
    assert!(second.liked);

    assert_eq!(count_rows(&pool, "likes", &video).await, 1);
}

#[tokio::test]
async fn unlike_without_a_like_is_a_noop() {
    let pool = test_pool().await;
    let user = seed_user(&pool, None).await;
    let (_, video) = seed_video_with_creator(&pool).await;

    let result = repository::set_reaction(&pool, &video, &user, Reaction::Like, false)
        .await
        .expect("unlike ok")
        .expect("video exists");

    assert_eq!(result.like_count, 0, "count must never go negative");
    assert!(!result.liked);
}

#[tokio::test]
async fn unlike_after_like_decrements_once() {
    let pool = test_pool().await;
    let user = seed_user(&pool, None).await;
    let (_, video) = seed_video_with_creator(&pool).await;

    repository::set_reaction(&pool, &video, &user, Reaction::Like, true)
        .await
        .unwrap()
        .unwrap();
    let removed = repository::set_reaction(&pool, &video, &user, Reaction::Like, false)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(removed.like_count, 0);
    assert!(!removed.liked);

    let repeat = repository::set_reaction(&pool, &video, &user, Reaction::Like, false)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(repeat.like_count, 0, "repeat unlike must not double-count");
}

#[tokio::test]
async fn like_and_dislike_are_mutually_exclusive() {
    let pool = test_pool().await;
    let user = seed_user(&pool, None).await;
    let (_, video) = seed_video_with_creator(&pool).await;

    repository::set_reaction(&pool, &video, &user, Reaction::Like, true)
        .await
        .unwrap()
        .unwrap();
    let switched = repository::set_reaction(&pool, &video, &user, Reaction::Dislike, true)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(switched.like_count, 0, "like must be cleared by dislike");
    assert_eq!(switched.dislike_count, 1);
    assert!(switched.disliked);
    assert!(!switched.liked);
    assert_eq!(count_rows(&pool, "likes", &video).await, 0);

    let back = repository::set_reaction(&pool, &video, &user, Reaction::Like, true)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(back.like_count, 1);
    assert_eq!(back.dislike_count, 0, "dislike must be cleared by like");
    assert!(back.liked);
    assert!(!back.disliked);
    assert_eq!(count_rows(&pool, "dislikes", &video).await, 0);
}

#[tokio::test]
async fn reactions_for_a_missing_video_report_not_found() {
    let pool = test_pool().await;
    let user = seed_user(&pool, None).await;

    let result = repository::set_reaction(
        &pool,
        "00000000-0000-0000-0000-000000000000",
        &user,
        Reaction::Like,
        true,
    )
    .await
    .expect("query ok");
    assert!(result.is_none());
}

#[tokio::test]
async fn stats_snapshot_combines_all_sources() {
    let (state, pool) = test_env().await;
    let user = seed_user(&pool, None).await;
    let (_, video) = seed_video_with_creator(&pool).await;
    let user_uuid = Uuid::parse_str(&user).expect("user uuid");

    service::toggle_reaction(&state, user_uuid, &video, Reaction::Like, true)
        .await
        .expect("like");
    service::share_video(&state, user_uuid, &video)
        .await
        .expect("share");
    service::register_view(&state, user_uuid, &video)
        .await
        .expect("view");

    // comment_count is owned by the comments feature; simulate its write.
    sqlx::query("UPDATE video_stats SET comment_count = 3 WHERE video_id = ?")
        .bind(&video)
        .execute(&pool)
        .await
        .expect("simulate comments");

    let stats = service::video_stats(&state, user_uuid, &video)
        .await
        .expect("stats");
    assert_eq!(stats.view_count, 1);
    assert_eq!(stats.like_count, 1);
    assert_eq!(stats.dislike_count, 0);
    assert_eq!(stats.share_count, 1);
    assert_eq!(stats.comment_count, 3);
    assert_eq!(
        stats.my_reaction,
        Some(crate::features::interactions::types::MyReaction::Like)
    );

    let other_viewer = Uuid::new_v4();
    let stats = service::video_stats(&state, other_viewer, &video)
        .await
        .expect("stats");
    assert_eq!(stats.my_reaction, None);
}

#[tokio::test]
async fn share_url_prefers_public_app_url_and_trims_trailing_slash() {
    let (mut state, pool) = test_env().await;
    let user = seed_user(&pool, None).await;
    let (_, video) = seed_video_with_creator(&pool).await;
    let user_uuid = Uuid::parse_str(&user).expect("user uuid");

    let fallback = service::share_video(&state, user_uuid, &video)
        .await
        .expect("share fallback");
    assert_eq!(fallback.share_count, 1);
    assert_eq!(fallback.share_url, format!("/video/{video}"));

    state.config.public_app_url = Some("https://app.example/".to_string());
    let absolute = service::share_video(&state, user_uuid, &video)
        .await
        .expect("share absolute");
    assert_eq!(absolute.share_count, 2);
    assert_eq!(
        absolute.share_url,
        format!("https://app.example/video/{video}")
    );

    assert_eq!(count_rows(&pool, "shares", &video).await, 2);
}

#[tokio::test]
async fn views_are_deduplicated_per_user_and_video_inside_the_window() {
    let (state, pool) = test_env().await;
    let user = seed_user(&pool, None).await;
    let (_, video) = seed_video_with_creator(&pool).await;
    let user_uuid = Uuid::parse_str(&user).expect("user uuid");

    let first = service::register_view(&state, user_uuid, &video)
        .await
        .expect("first view");
    assert_eq!(first.view_count, 1);

    let duplicate = service::register_view(&state, user_uuid, &video)
        .await
        .expect("duplicate view");
    assert_eq!(duplicate.view_count, 1, "duplicate view must not count");

    let other = service::register_view(&state, Uuid::new_v4(), &video)
        .await
        .expect("other viewer");
    assert_eq!(other.view_count, 2, "dedup is per user");
}

/// Regression for the production `database is locked` (SQLite code 5) error:
/// the feed opens several `POST /api/videos/{id}/view` calls concurrently.
/// `record_view` must not upgrade a deferred read transaction to a write
/// transaction after another connection committed, because SQLite then fails
/// immediately with `SQLITE_BUSY_SNAPSHOT` (and the busy timeout does not
/// apply).
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn concurrent_view_writes_do_not_hit_sqlite_busy_snapshot() {
    const TASKS: usize = 16;

    let (_dir, pool) = concurrent_test_pool().await;
    let (_, video) = seed_video_with_creator(&pool).await;

    // Start all writers at the same time; with eight pool connections the
    // deferred transactions overlap and can race the read->write upgrade.
    let barrier = Arc::new(tokio::sync::Barrier::new(TASKS));
    let mut tasks = tokio::task::JoinSet::new();

    for _ in 0..TASKS {
        let pool = pool.clone();
        let video = video.clone();
        let barrier = barrier.clone();
        tasks.spawn(async move {
            barrier.wait().await;
            repository::record_view(&pool, &video).await
        });
    }

    let mut results = Vec::with_capacity(TASKS);
    while let Some(joined) = tasks.join_next().await {
        results.push(joined.expect("view task must not panic"));
    }

    let errors: Vec<_> = results
        .iter()
        .filter_map(|result| result.as_ref().err())
        .collect();
    assert!(
        errors.is_empty(),
        "parallel view writes must not fail: {errors:?}"
    );
    assert!(
        results.iter().all(|result| matches!(result, Ok(Some(_)))),
        "every parallel view write must report a count"
    );

    let count = repository::read_view_count(&pool, &video)
        .await
        .expect("read count")
        .expect("video exists");
    assert_eq!(
        count, TASKS as i64,
        "every view must be counted exactly once"
    );
}

/// Parallel duplicate `POST /view` calls for the same viewer must still count
/// exactly one view inside the 30-minute window.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn parallel_views_for_the_same_user_are_counted_once() {
    const TASKS: usize = 16;

    let (_dir, pool) = concurrent_test_pool().await;
    let state = test_state_with(test_config(), pool.clone()).await;
    let user = seed_user(&pool, None).await;
    let user_uuid = Uuid::parse_str(&user).expect("user uuid");
    let (_, video) = seed_video_with_creator(&pool).await;

    let barrier = Arc::new(tokio::sync::Barrier::new(TASKS));
    let mut tasks = tokio::task::JoinSet::new();

    for _ in 0..TASKS {
        let state = state.clone();
        let video = video.clone();
        let barrier = barrier.clone();
        tasks.spawn(async move {
            barrier.wait().await;
            service::register_view(&state, user_uuid, &video).await
        });
    }

    let mut responses = Vec::with_capacity(TASKS);
    while let Some(joined) = tasks.join_next().await {
        responses.push(joined.expect("view task must not panic").expect("view ok"));
    }

    assert!(
        responses.iter().any(|response| response.view_count == 1),
        "the counting request must observe its increment"
    );
    let count = repository::read_view_count(&pool, &video)
        .await
        .expect("read count")
        .expect("video exists");
    assert_eq!(count, 1, "duplicate views inside the window count once");
}

/// A final DB error must not consume the dedup window: once the write can
/// succeed again, the same viewer still counts.
#[tokio::test]
async fn failed_view_write_releases_the_dedup_mark() {
    let (_dir, pool) = concurrent_test_pool().await;
    let state = test_state_with(test_config(), pool.clone()).await;
    let user = seed_user(&pool, None).await;
    let user_uuid = Uuid::parse_str(&user).expect("user uuid");
    let (_, video) = seed_video_with_creator(&pool).await;

    // Make the counter write fail deterministically (as if the DB had
    // rejected it), then restore the table for the retry.
    sqlx::query("ALTER TABLE video_stats RENAME TO video_stats_offline")
        .execute(&pool)
        .await
        .expect("hide stats table");
    let failed = service::register_view(&state, user_uuid, &video).await;
    assert!(failed.is_err(), "write against the hidden table must fail");
    sqlx::query("ALTER TABLE video_stats_offline RENAME TO video_stats")
        .execute(&pool)
        .await
        .expect("restore stats table");

    let retry = service::register_view(&state, user_uuid, &video)
        .await
        .expect("retry after the failed write");
    assert_eq!(
        retry.view_count, 1,
        "the failed write must not consume the view"
    );
}

#[tokio::test]
async fn reactions_and_views_for_unknown_video_return_not_found() {
    let (state, _pool) = test_env().await;
    let missing = "00000000-0000-0000-0000-000000000000";
    let user = Uuid::new_v4();

    assert!(matches!(
        service::toggle_reaction(&state, user, missing, Reaction::Like, true).await,
        Err(crate::core::error::AppError::NotFound(_))
    ));
    assert!(matches!(
        service::share_video(&state, user, missing).await,
        Err(crate::core::error::AppError::NotFound(_))
    ));
    assert!(matches!(
        service::register_view(&state, user, missing).await,
        Err(crate::core::error::AppError::NotFound(_))
    ));
    assert!(matches!(
        service::video_stats(&state, user, missing).await,
        Err(crate::core::error::AppError::NotFound(_))
    ));
    assert!(matches!(
        service::video_detail(&state, missing, None).await,
        Err(crate::core::error::AppError::NotFound(_))
    ));
}

#[tokio::test]
async fn video_detail_returns_the_feed_shape_with_tags_and_counters() {
    let (mut state, pool) = test_env().await;
    state.config.public_app_url = Some("https://app.example".to_string());

    let creator = seed_user(&pool, Some("creator.one")).await;
    let video = seed_video(&pool, &creator).await;
    sqlx::query("INSERT INTO video_tags (video_id, tag) VALUES (?, 'cats'), (?, 'kittens')")
        .bind(&video)
        .bind(&video)
        .execute(&pool)
        .await
        .expect("seed tags");

    let fan = seed_user(&pool, None).await;
    service::toggle_reaction(
        &state,
        Uuid::parse_str(&fan).unwrap(),
        &video,
        Reaction::Like,
        true,
    )
    .await
    .expect("like");
    service::save_video(&state, Uuid::parse_str(&fan).unwrap(), &video, true)
        .await
        .expect("save");

    let detail = service::video_detail(&state, &video, None)
        .await
        .expect("detail");
    assert_eq!(detail.id, video);
    assert_eq!(detail.title, "Test video");
    assert_eq!(detail.tags, vec!["cats".to_string(), "kittens".to_string()]);
    assert_eq!(detail.likes_count, 1);
    assert_eq!(detail.saves_count, 1, "detail exposes the save counter");
    assert_eq!(detail.author.id, creator);
    assert_eq!(detail.author.username.as_deref(), Some("creator.one"));
    assert_eq!(
        detail.share_url,
        format!("https://app.example/video/{video}")
    );

    // Wire shape: the new counter is serialized as camelCase `savesCount`.
    let json = serde_json::to_value(&detail).expect("serialize detail");
    assert_eq!(json["savesCount"], serde_json::json!(1));
}

/// Consistency guard for the wave-1 contract: telemetry ingestion must never
/// touch `video_stats` — that table is the single source of truth and is only
/// written by the interaction/comment features. The legacy `videos.*_count`
/// columns are retired separately by agent A; asserting on `video_stats` keeps
/// this test valid during and after that change.
#[tokio::test]
async fn telemetry_batches_do_not_touch_video_stats() {
    use crate::features::telemetry::repository as telemetry_repository;
    use crate::features::telemetry::types::{TelemetryEvent, TelemetryEventType};

    let (state, pool) = test_env().await;
    let user = seed_user(&pool, None).await;
    let (_, video) = seed_video_with_creator(&pool).await;

    service::toggle_reaction(
        &state,
        Uuid::parse_str(&user).unwrap(),
        &video,
        Reaction::Like,
        true,
    )
    .await
    .expect("like");
    let before = repository::get_stats(&pool, &video, &user)
        .await
        .expect("stats read")
        .expect("video exists");

    let events = vec![
        TelemetryEvent {
            user_id: Some(user.clone()),
            video_id: video.clone(),
            event_type: TelemetryEventType::View,
            watch_time_ms: None,
        },
        TelemetryEvent {
            user_id: Some(user.clone()),
            video_id: video.clone(),
            event_type: TelemetryEventType::Like,
            watch_time_ms: None,
        },
        TelemetryEvent {
            user_id: Some(user.clone()),
            video_id: video.clone(),
            event_type: TelemetryEventType::Unlike,
            watch_time_ms: None,
        },
    ];
    telemetry_repository::insert_batch(&pool, &events)
        .await
        .expect("telemetry batch");

    let after = repository::get_stats(&pool, &video, &user)
        .await
        .expect("stats read")
        .expect("video exists");

    assert_eq!(before.view_count, after.view_count);
    assert_eq!(before.like_count, after.like_count);
    assert_eq!(before.dislike_count, after.dislike_count);
    assert_eq!(before.share_count, after.share_count);
    assert_eq!(before.comment_count, after.comment_count);
}

/// The deep-link router must serve video metadata without any JWT layer and
/// return 404 for unknown ids.
#[tokio::test]
async fn public_router_serves_video_detail_without_jwt() {
    use axum::body::Body;
    use axum::http::{Request, StatusCode};
    use tower::ServiceExt;

    let (state, pool) = test_env().await;
    let (_, video) = seed_video_with_creator(&pool).await;

    let app = crate::features::interactions::public_router()
        .layer(axum::Extension(std::sync::Arc::new(state)));

    let found = app
        .clone()
        .oneshot(
            Request::builder()
                .uri(format!("/{video}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .expect("router responds");
    assert_eq!(found.status(), StatusCode::OK);

    let missing = app
        .oneshot(
            Request::builder()
                .uri("/00000000-0000-0000-0000-000000000000")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .expect("router responds");
    assert_eq!(missing.status(), StatusCode::NOT_FOUND);
}

// --- Wave 2 (agent C2): saved/bookmarked videos -----------------------------

/// Save is idempotent and `video_stats.save_count` moves exactly once per real
/// change: a repeated save or un-save must be a no-op for both the membership
/// row and the counter, distinct savers each count once, and un-save brings
/// the count back down.
#[tokio::test]
async fn save_is_idempotent_and_moves_the_counter_exactly_once() {
    let pool = test_pool().await;
    let user = seed_user(&pool, None).await;
    let second_user = seed_user(&pool, None).await;
    let (_, video) = seed_video_with_creator(&pool).await;

    let first = repository::set_saved(&pool, &video, &user, true)
        .await
        .expect("save ok")
        .expect("video exists");
    assert!(first.saved, "save answers saved=true");
    assert_eq!(first.save_count, 1, "first save increments the counter");

    let repeated = repository::set_saved(&pool, &video, &user, true)
        .await
        .expect("repeat save ok")
        .expect("video exists");
    assert!(repeated.saved, "repeat save stays saved=true");
    assert_eq!(repeated.save_count, 1, "repeat save must not count twice");

    let count: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM saved_videos WHERE user_id = ? AND video_id = ?")
            .bind(&user)
            .bind(&video)
            .fetch_one(&pool)
            .await
            .expect("count saves");
    assert_eq!(
        count, 1,
        "repeat save must not duplicate the membership row"
    );

    let other_saver = repository::set_saved(&pool, &video, &second_user, true)
        .await
        .expect("second user save ok")
        .expect("video exists");
    assert_eq!(
        other_saver.save_count, 2,
        "every distinct saver counts exactly once"
    );

    let stored: i64 = sqlx::query_scalar("SELECT save_count FROM video_stats WHERE video_id = ?")
        .bind(&video)
        .fetch_one(&pool)
        .await
        .expect("stored counter");
    assert_eq!(stored, 2, "video_stats mirrors the bookmark count");

    let removed = repository::set_saved(&pool, &video, &user, false)
        .await
        .expect("un-save ok")
        .expect("video exists");
    assert!(!removed.saved);
    assert_eq!(removed.save_count, 1, "un-save decrements exactly once");

    let count: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM saved_videos WHERE user_id = ? AND video_id = ?")
            .bind(&user)
            .bind(&video)
            .fetch_one(&pool)
            .await
            .expect("count saves");
    assert_eq!(count, 0);

    let repeat = repository::set_saved(&pool, &video, &user, false)
        .await
        .expect("repeat un-save ok")
        .expect("video exists");
    assert!(!repeat.saved, "repeat un-save stays saved=false");
    assert_eq!(
        repeat.save_count, 1,
        "repeat un-save must not decrement again"
    );

    let stats = repository::get_stats(&pool, &video, &user)
        .await
        .expect("stats read")
        .expect("video exists");
    assert_eq!(stats.save_count, 1, "stats snapshot mirrors the counter");
    assert_eq!(stats.like_count, 0, "saving must not move other counters");
    assert_eq!(stats.view_count, 0);
}

/// Saving an unknown video answers `None` (→ 404), like every other toggle.
#[tokio::test]
async fn save_for_a_missing_video_reports_not_found() {
    let pool = test_pool().await;
    let user = seed_user(&pool, None).await;

    let result = repository::set_saved(&pool, "00000000-0000-0000-0000-000000000000", &user, true)
        .await
        .expect("query ok");
    assert!(result.is_none());
}

/// The stats snapshot exposes the viewer's bookmark as `saved` (per viewer)
/// and the global save counter as `savesCount`; the service wrapper answers
/// the extended `{ saved, savesCount }` shape.
#[tokio::test]
async fn stats_and_service_expose_the_saved_flag() {
    let (state, pool) = test_env().await;
    let user = seed_user(&pool, None).await;
    let (_, video) = seed_video_with_creator(&pool).await;
    let user_uuid = Uuid::parse_str(&user).expect("user uuid");

    let before = service::video_stats(&state, user_uuid, &video)
        .await
        .expect("stats before");
    assert!(!before.saved, "unsaved video must report saved=false");
    assert_eq!(before.saves_count, 0, "counter starts at zero");

    let saved = service::save_video(&state, user_uuid, &video, true)
        .await
        .expect("save");
    assert!(saved.saved);
    assert_eq!(saved.saves_count, 1, "save response carries the counter");

    let after = service::video_stats(&state, user_uuid, &video)
        .await
        .expect("stats after");
    assert!(after.saved, "bookmark must show up in the stats snapshot");
    assert_eq!(after.saves_count, 1, "stats snapshot carries the counter");

    let other_viewer = service::video_stats(&state, Uuid::new_v4(), &video)
        .await
        .expect("other viewer");
    assert!(!other_viewer.saved, "bookmarks are per viewer");
    assert_eq!(other_viewer.saves_count, 1, "the save counter is global");

    let unsaved = service::save_video(&state, user_uuid, &video, false)
        .await
        .expect("un-save");
    assert!(!unsaved.saved);
    assert_eq!(unsaved.saves_count, 0, "un-save decrements the counter");
}

/// The save counter must leave the API as camelCase `savesCount` on both
/// affected DTOs (`POST`/`DELETE .../save` and `GET .../stats`).
#[test]
fn save_counter_serializes_as_camel_case_saves_count() {
    let save = SaveResponse {
        saved: true,
        saves_count: 3,
    };
    assert_eq!(
        serde_json::to_value(save).expect("serialize save response"),
        serde_json::json!({ "saved": true, "savesCount": 3 })
    );

    let stats = VideoStatsResponse {
        view_count: 1,
        like_count: 2,
        dislike_count: 0,
        share_count: 4,
        comment_count: 5,
        saves_count: 3,
        my_reaction: None,
        saved: true,
    };
    let value = serde_json::to_value(stats).expect("serialize stats response");
    assert_eq!(value["savesCount"], serde_json::json!(3));
}

/// Unknown videos map to 404 through the service (same contract as likes).
#[tokio::test]
async fn saving_an_unknown_video_maps_to_not_found() {
    let (state, _pool) = test_env().await;
    let missing = "00000000-0000-0000-0000-000000000000";

    assert!(matches!(
        service::save_video(&state, Uuid::new_v4(), missing, true).await,
        Err(crate::core::error::AppError::NotFound(_))
    ));
    assert!(matches!(
        service::save_video(&state, Uuid::new_v4(), missing, false).await,
        Err(crate::core::error::AppError::NotFound(_))
    ));
}

// --- Top-5: private-account gating ------------------------------------------

/// The public deep-link detail hides private-account videos from everyone but
/// the owner and approved followers (404, so the stream URL never leaks).
#[tokio::test]
async fn video_detail_gates_private_account_videos() {
    let (state, pool) = test_env().await;
    let creator = seed_user(&pool, Some("private.creator")).await;
    let video = seed_video(&pool, &creator).await;
    sqlx::query(
        "INSERT INTO user_settings (user_id, private_account, updated_at) VALUES (?, 1, 0)",
    )
    .bind(&creator)
    .execute(&pool)
    .await
    .expect("enable private account");
    let stranger = seed_user(&pool, None).await;

    // Anonymous or logged-in strangers see a 404 (identical to unknown ids).
    assert!(matches!(
        service::video_detail(&state, &video, None).await,
        Err(crate::core::error::AppError::NotFound(_))
    ));
    assert!(matches!(
        service::video_detail(&state, &video, Some(&stranger)).await,
        Err(crate::core::error::AppError::NotFound(_))
    ));

    // A pending follow request is not an approval.
    sqlx::query(
        "INSERT INTO follow_requests (requester_id, target_id, status, created_at, updated_at)
         VALUES (?, ?, 'pending', 0, 0)",
    )
    .bind(&stranger)
    .bind(&creator)
    .execute(&pool)
    .await
    .expect("pending request");
    assert!(matches!(
        service::video_detail(&state, &video, Some(&stranger)).await,
        Err(crate::core::error::AppError::NotFound(_))
    ));

    // The owner and approved followers get the payload.
    let owner_detail = service::video_detail(&state, &video, Some(&creator))
        .await
        .expect("owner sees own video");
    assert_eq!(owner_detail.id, video);

    sqlx::query("INSERT INTO follows (follower_id, following_id, created_at) VALUES (?, ?, 0)")
        .bind(&stranger)
        .bind(&creator)
        .execute(&pool)
        .await
        .expect("follow edge");
    let follower_detail = service::video_detail(&state, &video, Some(&stranger))
        .await
        .expect("follower sees the video");
    assert_eq!(follower_detail.id, video);
}

/// Private/processing videos must not be readable by strangers even when the
/// UUID leaks; unlisted ready videos stay reachable by deep link, and the
/// owner can always preview their own content.
#[tokio::test]
async fn video_detail_hides_private_and_in_flight_videos_from_strangers() {
    let (state, pool) = test_env().await;
    let creator = seed_user(&pool, None).await;
    let video = seed_video(&pool, &creator).await;
    let stranger = seed_user(&pool, None).await;

    sqlx::query("UPDATE videos SET visibility = 'private' WHERE id = ?")
        .bind(&video)
        .execute(&pool)
        .await
        .expect("mark private");

    assert!(matches!(
        service::video_detail(&state, &video, None).await,
        Err(crate::core::error::AppError::NotFound(_))
    ));
    assert!(matches!(
        service::video_detail(&state, &video, Some(&stranger)).await,
        Err(crate::core::error::AppError::NotFound(_))
    ));
    assert!(
        service::video_detail(&state, &video, Some(&creator))
            .await
            .is_ok()
    );

    sqlx::query("UPDATE videos SET visibility = 'unlisted' WHERE id = ?")
        .bind(&video)
        .execute(&pool)
        .await
        .expect("mark unlisted");
    assert!(
        service::video_detail(&state, &video, Some(&stranger))
            .await
            .is_ok()
    );

    sqlx::query("UPDATE videos SET visibility = 'public', status = 'processing' WHERE id = ?")
        .bind(&video)
        .execute(&pool)
        .await
        .expect("mark processing");
    assert!(matches!(
        service::video_detail(&state, &video, Some(&stranger)).await,
        Err(crate::core::error::AppError::NotFound(_))
    ));
    assert!(
        service::video_detail(&state, &video, Some(&creator))
            .await
            .is_ok()
    );
}

/// `is_active_viewer` accepts only real, unbanned, non-deleted accounts — the
/// handler resolves the optional bearer viewer through it.
#[tokio::test]
async fn active_viewer_rejects_banned_and_deleted_accounts() {
    let pool = test_pool().await;

    let active = seed_user(&pool, None).await;
    assert!(
        repository::is_active_viewer(&pool, &active)
            .await
            .expect("lookup")
    );
    assert!(
        !repository::is_active_viewer(&pool, "no-such-user")
            .await
            .expect("lookup"),
        "unknown users are never viewers"
    );

    let banned = seed_user(&pool, None).await;
    sqlx::query("UPDATE users SET is_banned = 1 WHERE id = ?")
        .bind(&banned)
        .execute(&pool)
        .await
        .expect("ban");
    assert!(
        !repository::is_active_viewer(&pool, &banned)
            .await
            .expect("lookup"),
        "banned users must not unlock private content"
    );

    let deleted = seed_user(&pool, None).await;
    sqlx::query("UPDATE users SET deleted_at = 999 WHERE id = ?")
        .bind(&deleted)
        .execute(&pool)
        .await
        .expect("soft delete");
    assert!(
        !repository::is_active_viewer(&pool, &deleted)
            .await
            .expect("lookup"),
        "soft-deleted users must not unlock private content"
    );
}
