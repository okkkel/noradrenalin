use anyhow::Context;
use google_oauth::AsyncClient;
use std::net::ToSocketAddrs;
use std::sync::Arc;
use tokio::net::TcpListener;
use tokio::sync::mpsc;

mod core;
mod features;

async fn shutdown_signal() {
    let ctrl_c = async {
        tokio::signal::ctrl_c()
            .await
            .expect("failed to install Ctrl+C handler");
    };

    #[cfg(unix)]
    let terminate = async {
        tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
            .expect("failed to install SIGTERM handler")
            .recv()
            .await;
    };

    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        _ = ctrl_c => {},
        _ = terminate => {},
    }
    tracing::info!("Shutdown signal received, draining connections");
}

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
    config.log_production_warnings();

    let db_pool = core::db::init_db_pool(&config.database_url)
        .await
        .context("Failed to establish database connection pool")?;

    let google_client = AsyncClient::new(&config.google_client_id);

    // 3. Initialize Cloudflare R2 / S3 client
    let r2_client = Arc::new(core::storage::R2Client::new(&config).await);

    // 4. Create background processing queue channel
    let (tx, rx) = mpsc::channel(features::processing::PROCESSING_QUEUE_CAPACITY);

    // 5. Frozen wave-0 additions: upload job event bus, chat hub and moderator.
    //    The loaded model sessions are shared by image uploads and the video worker.
    let (job_events, _) = tokio::sync::broadcast::channel(128);
    #[cfg(feature = "moderation")]
    let video_moderator = Arc::new(
        features::processing::moderation::ContentModerator::new(&config)
            .context("Failed to load content moderation models")?,
    );
    #[cfg(feature = "moderation")]
    let moderator: Arc<dyn core::moderation::ImageInspector> = video_moderator.clone();

    let state = core::config::AppState {
        db: db_pool,
        config,
        google_client,
        r2_client,
        processing_queue: tx.clone(),
        job_events,
        chat_hub: Arc::new(features::chat::ChatHub::new()),
        #[cfg(feature = "moderation")]
        moderator: Some(moderator),
        #[cfg(feature = "moderation")]
        video_moderator: Some(video_moderator),
    };

    features::auth::service::bootstrap_admin_if_needed(&state)
        .await
        .context("Failed to bootstrap admin user")?;

    // Wave-4 (E1): seed missing i18n catalog keys into the DB. The DB is the
    // runtime master; a missing/invalid catalog only warns and the app starts
    // (see `features/i18n/service.rs`).
    match features::i18n::service::import_catalog_from_file(&state).await {
        Ok(report) => tracing::info!(
            inserted = report.inserted,
            existing = report.skipped_existing,
            unknown_languages = report.skipped_unknown_languages,
            invalid = report.skipped_invalid,
            path = %state.config.i18n_catalog_path.display(),
            "i18n catalog import finished"
        ),
        Err(error) => tracing::warn!(
            path = %state.config.i18n_catalog_path.display(),
            "i18n catalog import skipped: {error}"
        ),
    }

    // 6. Start background video processing worker and recovery task
    let _scoring_handle =
        features::processing::worker::start_processing_worker(state.clone(), rx, tx.clone());

    let public_media_dir = state.config.storage_dir.join("videos");
    let public_avatars_dir = state.config.storage_dir.join("avatars");
    let public_banners_dir = state.config.storage_dir.join("banners");
    let public_comments_dir = state.config.storage_dir.join("comments");

    // Route topology is frozen in core/router.rs (wave-0 contract). The shared
    // AppState travels via a request extension so the builder stays state-free.
    let app = core::router::build_app_router()
        .layer(axum::Extension(Arc::new(state.clone())))
        .nest_service(
            "/media/videos",
            tower_http::services::ServeDir::new(public_media_dir)
                .append_index_html_on_directories(false),
        )
        .nest_service(
            "/media/avatars",
            tower_http::services::ServeDir::new(public_avatars_dir)
                .append_index_html_on_directories(false),
        )
        .nest_service(
            "/media/banners",
            tower_http::services::ServeDir::new(public_banners_dir)
                .append_index_html_on_directories(false),
        )
        .nest_service(
            "/media/comments",
            tower_http::services::ServeDir::new(public_comments_dir)
                .append_index_html_on_directories(false),
        );

    let app = core::middleware::apply_middleware(app, &state.config);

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
        .with_graceful_shutdown(shutdown_signal())
        .await
        .context("Axum server encountered a fatal runtime error")?;

    Ok(())
}
