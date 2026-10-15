use anyhow::Context;
use axum::middleware::from_fn_with_state;
use axum::{Router, routing::get};
use google_oauth::AsyncClient;
use std::net::ToSocketAddrs;
use std::sync::Arc;
use tokio::net::TcpListener;
use tokio::sync::mpsc;
use utoipa::OpenApi;
use utoipa_swagger_ui::SwaggerUi;

use crate::core::openapi::ApiDoc;

mod core;
mod features;

// Returns anyhow::Result<()> so we can use .context() for readable startup errors
#[tokio::main]
async fn main() -> anyhow::Result<()> {
    // 1. Load environment variables from .env BEFORE initializing the tracing logger
    dotenvy::dotenv().ok();

    // 2. Create a terminal logging subscriber instance reading RUST_LOG
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "backend=debug,tower_http=debug".into()),
        )
        .init();

    tracing::info!("Initializing application configuration and database pool...");

    let config = core::config::Config::from_env()
        .context("Failed to load application configuration from environment")?;

    let db_pool = core::db::init_db_pool(&config.database_url)
        .await
        .context("Failed to establish database connection pool")?;

    let google_client = AsyncClient::new(&config.google_client_id);

    // 3. Initialize Cloudflare R2 / S3 client
    let r2_client = Arc::new(core::storage::R2Client::new(&config).await);

    // 4. Create background processing queue channel
    let (tx, rx) = mpsc::channel(100);

    // 5. Frozen wave-0 additions: upload job event bus, chat hub, optional moderator.
    //    Moderator init failure only warns; processing keeps its own fail-closed check.
    let (job_events, _) = tokio::sync::broadcast::channel(128);
    let moderator = match features::processing::moderation::ContentModerator::new(&config) {
        Ok(moderator) => Some(Arc::new(moderator)),
        Err(err) => {
            tracing::warn!("Content moderator unavailable at startup: {err}");
            None
        }
    };

    let state = core::config::AppState {
        db: db_pool,
        config,
        google_client,
        r2_client,
        processing_queue: tx.clone(),
        job_events,
        chat_hub: Arc::new(features::chat::ChatHub::new()),
        moderator,
    };

    features::auth::service::bootstrap_admin_if_needed(&state)
        .await
        .context("Failed to bootstrap admin user")?;

    // 6. Start background video processing worker and recovery task
    features::processing::worker::start_processing_worker(state.clone(), rx, tx.clone());

    let public_media_dir = state.config.storage_dir.join("videos");

    let protected_routes = Router::new()
        .route("/health", get(|| async { "OK" }))
        .nest("/api/videos", features::upload::router())
        .nest("/api/feed", features::content::router())
        .nest("/api/telemetry", features::telemetry::router())
        .nest("/api/users", features::users::router())
        .merge(SwaggerUi::new("/swagger-ui").url("/api-docs/openapi.json", ApiDoc::openapi()))
        .layer(from_fn_with_state(
            state.clone(),
            core::middleware::require_jwt,
        ));

    let app = Router::new()
        .nest("/api/auth", features::auth::router())
        .nest_service(
            "/media/videos",
            tower_http::services::ServeDir::new(public_media_dir)
                .append_index_html_on_directories(false),
        )
        .merge(protected_routes)
        .with_state(state.clone());

    let app = core::middleware::apply_middleware(app);

    let bind_address = format!("{}:{}", state.config.host, state.config.port);
    let addr = bind_address
        .to_socket_addrs()
        .context("Failed to resolve configured HOST and PORT")?
        .next()
        .ok_or_else(|| anyhow::anyhow!("Configured HOST and PORT resolved to no addresses"))?;
    tracing::info!("Server starting on http://{}", addr);

    let listener = TcpListener::bind(addr)
        .await
        .with_context(|| format!("Failed to bind TCP listener to {bind_address}"))?;

    axum::serve(listener, app)
        .await
        .context("Axum server encountered a fatal runtime error")?;

    Ok(())
}
