use crate::core::error::AppError;
use google_oauth::AsyncClient;
use serde::Deserialize;
use sqlx::SqlitePool;
use std::fs;
use std::path::PathBuf;

#[derive(Debug, Clone, Deserialize)]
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
    pub google_client_id: String,
    pub jwt_access_expiration_minutes: u64,
    pub jwt_refresh_expiration_days: u64,

    /// When true, refresh cookies are marked Secure (HTTPS only).
    #[serde(default)]
    pub cookie_secure: bool,

    /// Optional bootstrap admin credentials (created once if no admin exists).
    pub admin_email: Option<String>,
    pub admin_password: Option<String>,

    // Cloudflare R2 / AWS S3 Storage
    pub r2_account_id: Option<String>,
    pub r2_access_key_id: Option<String>,
    pub r2_secret_access_key: Option<String>,
    #[serde(default = "default_r2_bucket")]
    pub r2_bucket_name: String,
    pub r2_endpoint_url: Option<String>,
    #[serde(default = "default_r2_public_prefix")]
    pub r2_public_url_prefix: String,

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

#[derive(Clone)]
pub struct AppState {
    pub db: SqlitePool,
    pub config: Config,
    pub google_client: AsyncClient,
    pub r2_client: std::sync::Arc<crate::core::storage::R2Client>,
    pub processing_queue: tokio::sync::mpsc::Sender<uuid::Uuid>,
}

impl Config {
    /// Loads application configuration from environment variables and `.env` files.
    pub fn from_env() -> Result<Self, AppError> {
        // Load environment variables from .env file if present
        dotenvy::dotenv().ok();

        // Configure defaults and bind environment variables
        let builder = config::Config::builder()
            .set_default("host", "0.0.0.0")?
            .set_default("port", 8000)?
            .set_default("max_file_size_mb", 100)?
            .set_default("cookie_secure", false)?
            .set_default("r2_bucket_name", "swipe-videos")?
            .set_default("r2_public_url_prefix", "http://localhost:8000/media")?
            .set_default("moderation_nsfw_threshold", 0.6)?
            .set_default("moderation_violence_threshold", 0.6)?
            .set_default("moderation_allow_fallback", false)?
            .add_source(config::Environment::default().try_parsing(true));

        // Parse environment values into the Config struct
        let mut config: Config = builder.build()?.try_deserialize()?;

        // Dynamically compute subdirectories relative to base_dir
        config.storage_dir = config.base_dir.join("storage");
        config.upload_dir = config.storage_dir.join("uploads");

        // Ensure required directory structure exists on disk
        config.ensure_directories()?;

        Ok(config)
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
