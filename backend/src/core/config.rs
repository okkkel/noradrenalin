use crate::core::error::AppError;
use google_oauth::AsyncClient;
use serde::Deserialize;
use sqlx::SqlitePool;
use std::fs;
use std::path::PathBuf;
use tracing::{info, warn};

#[derive(Clone, Deserialize)]
pub struct Config {
    pub host: String,
    pub port: u16,
    pub database_url: String,
    pub jwt_secret: String,
    pub base_dir: PathBuf,

    #[serde(default)]
    pub storage_dir: PathBuf,

    #[serde(default)]
    pub upload_dir: PathBuf,

    pub max_file_size_mb: u32,

    /// Hard cap for stored media in MiB (`0` = unlimited). Checked before a
    /// new upload session is created. Protects the R2 free tier (10 GB) or the
    /// local disk. Recommended: `9000` for R2, ~80 % of free disk locally.
    #[serde(default)]
    pub storage_quota_mb: u64,

    /// Maximum upload initiations per user per minute (`0` = unlimited).
    /// Limits Class A write operations and abuse; applies per authenticated
    /// user, so it also works behind a reverse proxy.
    #[serde(default = "default_upload_rate_limit_per_minute")]
    pub upload_rate_limit_per_minute: u32,

    /// Maximum upload initiations per user per UTC day (`0` = unlimited).
    ///
    /// Bounds Class A write operations over time: the per-minute limit alone
    /// still allows ~200k writes/month per account if a client loops. A daily
    /// cap keeps one account far away from the R2 free tier (1M writes/month).
    #[serde(default = "default_upload_daily_limit_per_user")]
    pub upload_daily_limit_per_user: u32,

    /// Lifetime of a multipart upload session in minutes (default 60).
    #[serde(default = "default_upload_session_ttl_minutes")]
    pub upload_session_ttl_minutes: u64,

    /// Days after which telemetry events are pruned (default 30).
    #[serde(default = "default_telemetry_retention_days")]
    pub telemetry_retention_days: i64,

    /// Interval of the background video-score recomputation in seconds.
    #[serde(default = "default_video_score_interval_secs")]
    pub video_score_recompute_interval_secs: u64,

    pub google_client_id: String,
    pub jwt_access_expiration_minutes: u64,
    pub jwt_refresh_expiration_days: u64,

    /// When true, refresh cookies are marked Secure (HTTPS only).
    #[serde(default)]
    pub cookie_secure: bool,

    /// Optional bootstrap admin credentials (created once if no admin exists).
    pub admin_email: Option<String>,
    pub admin_password: Option<String>,

    /// Enables the password-based admin login endpoint. Disabled by default;
    /// set `ADMIN_LOGIN_ENABLED=true` to expose `/api/auth/admin/login`.
    #[serde(default)]
    pub admin_login_enabled: bool,

    // Cloudflare R2 / AWS S3 Storage
    pub r2_account_id: Option<String>,
    pub r2_access_key_id: Option<String>,
    pub r2_secret_access_key: Option<String>,
    #[serde(default = "default_r2_bucket")]
    pub r2_bucket_name: String,
    pub r2_endpoint_url: Option<String>,
    #[serde(default = "default_r2_public_prefix")]
    pub r2_public_url_prefix: String,

    /// Base URL for public media links in the local storage fallback mode
    /// (`LOCAL_MEDIA_BASE_URL`, e.g. `http://localhost:8000/media`).
    /// Only used when no R2/S3 backend is configured; otherwise the
    /// `r2_public_url_prefix` applies.
    #[serde(default)]
    pub local_media_base_url: String,

    // AI Moderation
    pub moderation_nsfw_model_path: Option<PathBuf>,
    pub moderation_violence_model_path: Option<PathBuf>,
    #[serde(default = "default_threshold")]
    pub moderation_nsfw_threshold: f32,
    #[serde(default = "default_threshold")]
    pub moderation_violence_threshold: f32,
    /// Development-only escape hatch for running without moderation models.
    #[serde(default)]
    pub moderation_allow_fallback: bool,

    // Legacy feed scoring weights. Kept for config compatibility, but the
    // ranking formula in `content/repository/feed.rs` is now fixed in SQL and
    // does not apply these fields.
    #[serde(default = "default_feed_w_like")]
    pub feed_w_like: f64,
    #[serde(default = "default_feed_w_watch")]
    pub feed_w_watch: f64,
    #[serde(default = "default_feed_w_share")]
    pub feed_w_share: f64,
    #[serde(default = "default_follow_boost")]
    pub follow_boost: f64,

    /// Public frontend base URL used for share/deep links.
    pub public_app_url: Option<String>,

    /// Keep-alive interval for SSE streams (seconds).
    #[serde(default = "default_sse_keepalive_secs")]
    pub sse_keepalive_secs: u64,

    /// Secret for short-lived SSE/WS tickets; falls back to `jwt_secret` when unset.
    pub ticket_secret: Option<String>,

    /// Path of the authors' i18n catalog (wave 4). Missing keys are seeded
    /// into the DB at startup; existing DB values always win. Defaults to
    /// `{BASE_DIR}/frontend/src/i18n/catalog.json` when unset.
    #[serde(default)]
    pub i18n_catalog_path: PathBuf,

    /// Additional exact CORS origins, comma-separated (`CORS_ALLOWED_ORIGINS`).
    /// Local development origins (`http(s)://localhost`, `127.0.0.1` and
    /// `[::1]` on any port) are always allowed and do not need to be listed.
    #[serde(default)]
    pub cors_allowed_origins: String,
}

fn default_r2_bucket() -> String {
    "swipe-videos".to_string()
}

fn default_r2_public_prefix() -> String {
    "http://localhost:8000/media".to_string()
}

fn default_threshold() -> f32 {
    0.6
}

fn default_feed_w_like() -> f64 {
    1.0
}

fn default_feed_w_watch() -> f64 {
    1.5
}

fn default_feed_w_share() -> f64 {
    2.0
}

fn default_follow_boost() -> f64 {
    0.75
}

fn default_sse_keepalive_secs() -> u64 {
    15
}

fn default_upload_session_ttl_minutes() -> u64 {
    60
}

fn default_upload_rate_limit_per_minute() -> u32 {
    10
}

fn default_upload_daily_limit_per_user() -> u32 {
    100
}

fn default_telemetry_retention_days() -> i64 {
    30
}

fn default_video_score_interval_secs() -> u64 {
    300
}

impl std::fmt::Debug for Config {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Config")
            .field("host", &self.host)
            .field("port", &self.port)
            .field("database_url", &self.database_url)
            .field("jwt_secret", &"[redacted]")
            .field("base_dir", &self.base_dir)
            .field("storage_dir", &self.storage_dir)
            .field("upload_dir", &self.upload_dir)
            .field("max_file_size_mb", &self.max_file_size_mb)
            .field("google_client_id", &self.google_client_id)
            .field(
                "jwt_access_expiration_minutes",
                &self.jwt_access_expiration_minutes,
            )
            .field(
                "jwt_refresh_expiration_days",
                &self.jwt_refresh_expiration_days,
            )
            .field("cookie_secure", &self.cookie_secure)
            .field("admin_email", &self.admin_email)
            .field(
                "admin_password",
                &self.admin_password.as_ref().map(|_| "[redacted]"),
            )
            .field("admin_login_enabled", &self.admin_login_enabled)
            .field("r2_account_id", &self.r2_account_id)
            .field("r2_access_key_id", &self.r2_access_key_id)
            .field(
                "r2_secret_access_key",
                &self.r2_secret_access_key.as_ref().map(|_| "[redacted]"),
            )
            .field("r2_bucket_name", &self.r2_bucket_name)
            .field("r2_endpoint_url", &self.r2_endpoint_url)
            .field("r2_public_url_prefix", &self.r2_public_url_prefix)
            .field("local_media_base_url", &self.local_media_base_url)
            .field(
                "moderation_nsfw_model_path",
                &self.moderation_nsfw_model_path,
            )
            .field(
                "moderation_violence_model_path",
                &self.moderation_violence_model_path,
            )
            .field("moderation_nsfw_threshold", &self.moderation_nsfw_threshold)
            .field(
                "moderation_violence_threshold",
                &self.moderation_violence_threshold,
            )
            .field("moderation_allow_fallback", &self.moderation_allow_fallback)
            .field("feed_w_like", &self.feed_w_like)
            .field("feed_w_watch", &self.feed_w_watch)
            .field("feed_w_share", &self.feed_w_share)
            .field("follow_boost", &self.follow_boost)
            .field("public_app_url", &self.public_app_url)
            .field("sse_keepalive_secs", &self.sse_keepalive_secs)
            .field(
                "ticket_secret",
                &self.ticket_secret.as_ref().map(|_| "[redacted]"),
            )
            .field("i18n_catalog_path", &self.i18n_catalog_path)
            .field("cors_allowed_origins", &self.cors_allowed_origins)
            .finish()
    }
}

/// Application-wide state shared across handlers.
///
/// # TODO (audit B8 — "God object `AppState`")
/// `AppState` is currently a god object: it bundles every dependency (DB
/// pool, config, OAuth client, R2 storage client, processing queue, SSE
/// broadcast channels, chat hub, moderator) behind a single `Arc` and is
/// threaded through ~80 call sites. This works but couples every feature to
/// every other capability and forces `core` to import `features` (e.g. the
/// chat hub), creating a core↔feature cycle.
///
/// Intended capability split (deferred; documentation-only for now):
///
/// - `Db`        — `SqlitePool` plus transaction helpers (`begin_write`).
/// - `Storage`   — `R2Client` + upload/processing queue handle.
/// - `Realtime`  — `job_events` broadcast sender + `ChatHub`.
/// - `Auth`      — `Config` (JWT/cookie secrets) + `google_client` +
///   optional `moderator` (image moderation).
///
/// Each feature handler/service would take only the capability struct(s) it
/// needs instead of the whole `AppState`, e.g. `Extension<Arc<Db>>` or a
/// small `AppCtx { db, storage, ... }` facade. Shared traits/ports live in
/// `core` so `features` depend on `core` only, breaking the cycle.
///
/// Migration is deliberately deferred: a mechanical split touches 79+ call
/// sites and is high-risk. Until then, treat `AppState` as read-only-ish
/// aggregate and prefer adding new capabilities as fields here rather than
/// new globals. See `ARCHITECTURE_AUDIT.md` (B8, "documented, deferred").
#[derive(Clone)]
pub struct AppState {
    pub db: SqlitePool,
    pub config: Config,
    pub google_client: AsyncClient,
    pub r2_client: std::sync::Arc<crate::core::storage::R2Client>,
    pub processing_queue: tokio::sync::mpsc::Sender<uuid::Uuid>,

    /// Broadcast channel for upload job status events (SSE fan-out in wave 1).
    pub job_events: tokio::sync::broadcast::Sender<crate::core::types::UploadJobEvent>,

    /// In-memory fan-out hub for chat messages (consumed by wave 1).
    pub chat_hub: std::sync::Arc<crate::features::chat::ChatHub>,

    /// Optional AI moderator shared by the request paths (local avatar,
    /// banner and comment-image uploads go through
    /// [`crate::core::moderation::check_image`]). `None` when model
    /// initialization failed and the fallback flag allows it; the moderator
    /// is held as a trait object so tests can inject deterministic verdicts.
    #[cfg(feature = "moderation")]
    pub moderator: Option<std::sync::Arc<dyn crate::core::moderation::ImageInspector>>,

    /// The same loaded model sessions are shared with the video-processing
    /// worker so model loading does not repeat for every upload.
    #[cfg(feature = "moderation")]
    pub video_moderator:
        Option<std::sync::Arc<crate::features::processing::moderation::ContentModerator>>,
}

impl Config {
    /// Secret used to sign short-lived SSE/WS tickets (falls back to the JWT secret).
    pub fn ticket_secret(&self) -> &str {
        self.ticket_secret.as_deref().unwrap_or(&self.jwt_secret)
    }

    /// Exact non-local CORS origins from `CORS_ALLOWED_ORIGINS`.
    ///
    /// Entries are comma-separated and trimmed; empty entries are ignored.
    pub fn extra_cors_origins(&self) -> impl Iterator<Item = &str> {
        self.cors_allowed_origins
            .split(',')
            .map(str::trim)
            .filter(|origin| !origin.is_empty())
    }

    /// Loads application configuration from environment variables and `.env` files.
    pub fn from_env() -> Result<Self, AppError> {
        // Configure defaults and bind environment variables
        let builder = config::Config::builder()
            .set_default("host", "0.0.0.0")?
            .set_default("port", 8000)?
            .set_default("max_file_size_mb", 100)?
            .set_default("storage_quota_mb", 0)?
            .set_default("upload_rate_limit_per_minute", 10)?
            .set_default("upload_daily_limit_per_user", 100)?
            .set_default("upload_session_ttl_minutes", 60)?
            .set_default("telemetry_retention_days", 30)?
            .set_default("video_score_recompute_interval_secs", 300)?
            .set_default("cookie_secure", false)?
            .set_default("admin_login_enabled", false)?
            .set_default("r2_bucket_name", "swipe-videos")?
            .set_default("r2_public_url_prefix", "http://localhost:8000/media")?
            .set_default("moderation_nsfw_threshold", 0.6)?
            .set_default("moderation_violence_threshold", 0.6)?
            .set_default("moderation_allow_fallback", false)?
            .set_default("feed_w_like", 1.0)?
            .set_default("feed_w_watch", 1.5)?
            .set_default("feed_w_share", 2.0)?
            .set_default("follow_boost", 0.75)?
            .set_default("sse_keepalive_secs", 15)?
            .add_source(config::Environment::default().try_parsing(true));

        // Parse environment values into the Config struct
        let mut config: Config = builder.build()?.try_deserialize()?;

        // Local media base URL: an explicit `LOCAL_MEDIA_BASE_URL` wins,
        // otherwise derive it from the effective port so local playback URLs
        // keep working on custom ports.
        if config.local_media_base_url.trim().is_empty() {
            config.local_media_base_url = format!("http://localhost:{}/media", config.port);
        }

        // i18n catalog (wave 4): default to the frontend catalog at the repo
        // root derived from BASE_DIR; an explicit `I18N_CATALOG_PATH` wins.
        if config.i18n_catalog_path.as_os_str().is_empty() {
            config.i18n_catalog_path = config
                .base_dir
                .join("frontend")
                .join("src")
                .join("i18n")
                .join("catalog.json");
        }

        // Dynamically compute subdirectories relative to base_dir, but honour an
        // explicit STORAGE_DIR / UPLOAD_DIR override when provided.
        if config.storage_dir.as_os_str().is_empty() {
            config.storage_dir = config.base_dir.join("storage");
        }
        if config.upload_dir.as_os_str().is_empty() {
            config.upload_dir = config.storage_dir.join("uploads");
        }

        // Ensure required directory structure exists on disk
        config.ensure_directories()?;

        Ok(config)
    }

    /// Logs actionable warnings when production-critical settings are missing.
    ///
    /// This never blocks startup (tests and embedders construct minimal
    /// configs), but it makes the common "works on my machine, broken in
    /// production" mistakes visible in `docker compose logs backend`.
    pub fn log_production_warnings(&self) {
        if self.jwt_secret.len() < 32 {
            warn!(
                length = self.jwt_secret.len(),
                "JWT_SECRET is shorter than 32 characters; use `openssl rand -hex 32` in production"
            );
        }
        let secret_lower = self.jwt_secret.to_lowercase();
        if ["secret", "change", "replace", "example", "your-"]
            .iter()
            .any(|needle| secret_lower.contains(needle))
        {
            warn!(
                "JWT_SECRET looks like a placeholder value; rotate it before exposing the server"
            );
        }

        if !self.cookie_secure {
            warn!(
                "COOKIE_SECURE=false: refresh cookies may travel over plain HTTP. Set it to true behind HTTPS."
            );
        }

        let is_local = |url: &str| {
            let lower = url.to_lowercase();
            lower.contains("localhost") || lower.contains("127.0.0.1") || lower.contains("[::1]")
        };

        if self.r2_endpoint_url.is_none() && is_local(&self.local_media_base_url) {
            warn!(
                url = %self.local_media_base_url,
                "LOCAL_MEDIA_BASE_URL points at localhost; stored video/thumbnail URLs will be broken for users. Set it to https://<domain>/media."
            );
        }

        match self.public_app_url.as_deref() {
            None => warn!("PUBLIC_APP_URL is unset; share links fall back to relative paths."),
            Some(url) if is_local(url) => warn!(
                url = %url,
                "PUBLIC_APP_URL points at localhost; shared links will not open for other people."
            ),
            Some(_) => {}
        }

        if self.moderation_allow_fallback {
            warn!(
                "MODERATION_ALLOW_FALLBACK=true: uploads are not checked by an AI model. Fine for a private test instance, not for public traffic."
            );
        }

        if self.admin_login_enabled {
            info!("ADMIN_LOGIN_ENABLED=true: password-based admin login is reachable.");
        }

        if self.storage_quota_mb == 0 {
            info!("STORAGE_QUOTA_MB=0: uploads are only bounded by the disk size.");
        }
    }

    /// Creates all required application directories if they do not already exist.
    pub fn ensure_directories(&self) -> std::io::Result<()> {
        fs::create_dir_all(&self.base_dir)?;
        fs::create_dir_all(&self.storage_dir)?;
        fs::create_dir_all(&self.upload_dir)?;
        fs::create_dir_all(self.storage_dir.join("hls"))?;
        fs::create_dir_all(self.storage_dir.join("videos"))?;
        fs::create_dir_all(self.storage_dir.join("processing"))?;
        Ok(())
    }
}
