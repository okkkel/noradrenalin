use utoipa::OpenApi;

#[derive(OpenApi)]
#[openapi(
    paths(
        crate::features::auth::handler::google_login,
        crate::features::auth::handler::admin_login,
        crate::features::auth::handler::refresh_token,
        crate::features::upload::handler::initiate_upload,
        crate::features::upload::handler::complete_upload,
        crate::features::upload::handler::abort_upload,
        crate::features::content::handler::feed,
        crate::features::content::handler::discover,
        crate::features::telemetry::handler::batch,
    ),
    components(
        schemas(
            crate::features::auth::types::LoginRequest,
            crate::features::auth::types::AdminLoginRequest,
            crate::features::auth::types::TokenResponse,
            crate::features::upload::types::InitiateUploadRequest,
            crate::features::upload::types::InitiateUploadResponse,
            crate::features::upload::types::PresignedPart,
            crate::features::upload::types::CompleteUploadRequest,
            crate::features::upload::types::CompletedPartPayload,
            crate::features::upload::types::AbortUploadRequest,
            crate::core::types::Video,
            crate::core::types::VideoStatus,
            crate::core::types::VideoVisibility,
            crate::features::content::types::VideoAuthor,
            crate::features::content::types::FeedVideo,
            crate::features::content::types::FeedResponse,
            crate::features::telemetry::types::TelemetryEvent,
            crate::features::telemetry::types::TelemetryEventType,
            crate::features::telemetry::types::TelemetryBatchRequest,
            crate::features::telemetry::types::TelemetryBatchResponse,
        )
    ),
    tags(
        (name = "auth", description = "Authentication endpoints"),
        (name = "upload", description = "Video upload endpoints"),
        (name = "content", description = "Feed and discover endpoints"),
        (name = "telemetry", description = "Telemetry ingestion endpoints")
    )
)]
pub struct ApiDoc;
