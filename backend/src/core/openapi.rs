use utoipa::OpenApi;

#[derive(OpenApi)]
#[openapi(
    paths(
        // Auth (wave 0)
        crate::features::auth::handler::google_login,
        crate::features::auth::handler::admin_login,
        crate::features::auth::handler::refresh_token,
        // Upload: multipart flow (wave 0). NOTE: the wave-1 upload job
        // endpoints (`/api/uploads/{id}/…`, agent C) and the chat REST/WS
        // routes are intentionally not listed yet — their handlers carry no
        // `#[utoipa::path]` annotation (reported as an open point).
        crate::features::upload::handler::initiate_upload,
        crate::features::upload::handler::complete_upload,
        crate::features::upload::handler::abort_upload,
        // Content (wave 0 + wave 1 search/trends by agent A)
        crate::features::content::handler::feed,
        crate::features::content::handler::discover,
        crate::features::content::handler::search_videos,
        crate::features::content::handler::trends,
        // Users (wave 1 by agent A)
        crate::features::users::handler::me,
        crate::features::users::handler::get_user,
        crate::features::users::handler::my_videos,
        crate::features::users::handler::user_videos,
        // Interactions (wave 1 by agent B)
        crate::features::interactions::handler::like,
        crate::features::interactions::handler::unlike,
        crate::features::interactions::handler::dislike,
        crate::features::interactions::handler::undislike,
        crate::features::interactions::handler::share,
        crate::features::interactions::handler::view,
        crate::features::interactions::handler::stats,
        crate::features::interactions::handler::get_video,
        // Comments (wave 1 by agent B)
        crate::features::comments::handler::list,
        crate::features::comments::handler::create,
        crate::features::comments::handler::delete_comment,
        crate::features::comments::handler::like,
        crate::features::comments::handler::unlike,
        crate::features::comments::handler::presign_image,
        // Social graph / friends (wave 1 by agent A)
        crate::features::social::handler::follow_user,
        crate::features::social::handler::unfollow_user,
        crate::features::social::handler::list_followers,
        crate::features::social::handler::list_following,
        crate::features::social::handler::search_users,
        crate::features::social::handler::list_friends,
        crate::features::social::handler::list_friend_requests,
        crate::features::social::handler::send_friend_request,
        crate::features::social::handler::accept_friend_request,
        crate::features::social::handler::decline_friend_request,
        // Telemetry (wave 0)
        crate::features::telemetry::handler::batch,
        // i18n (wave 4 by agent E1)
        crate::features::i18n::handler::languages,
        crate::features::i18n::handler::bundle,
        crate::features::i18n::handler::list_translations,
        crate::features::i18n::handler::upsert_translation,
        crate::features::i18n::handler::update_language,
    ),
    components(
        schemas(
            // Auth (wave 0)
            crate::features::auth::types::LoginRequest,
            crate::features::auth::types::AdminLoginRequest,
            crate::features::auth::types::TokenResponse,
            // Upload (wave 0)
            crate::features::upload::types::InitiateUploadRequest,
            crate::features::upload::types::InitiateUploadResponse,
            crate::features::upload::types::PresignedPart,
            crate::features::upload::types::CompleteUploadRequest,
            crate::features::upload::types::CompletedPartPayload,
            crate::features::upload::types::AbortUploadRequest,
            crate::core::types::Video,
            crate::core::types::VideoStatus,
            crate::core::types::VideoVisibility,
            // Content (wave 0 + wave 1)
            crate::features::content::types::VideoAuthor,
            crate::features::content::types::FeedVideo,
            crate::features::content::types::FeedResponse,
            crate::features::content::types::FeedMode,
            crate::features::content::types::TrendItem,
            crate::features::content::types::TrendsResponse,
            // Users (wave 1)
            crate::features::users::types::UserProfile,
            crate::features::users::types::UserVideosResponse,
            // Interactions (wave 1)
            crate::features::interactions::types::ReactionResponse,
            crate::features::interactions::types::ShareResponse,
            crate::features::interactions::types::ViewCountResponse,
            crate::features::interactions::types::VideoStatsResponse,
            crate::features::interactions::types::MyReaction,
            // Comments (wave 1)
            crate::features::comments::types::CommentDto,
            crate::features::comments::types::CommentListResponse,
            crate::features::comments::types::CreateCommentRequest,
            crate::features::comments::types::CreateCommentResponse,
            crate::features::comments::types::CommentLikeResponse,
            crate::features::comments::types::CommentSort,
            crate::features::comments::types::ImagePresignRequest,
            crate::features::comments::types::ImagePresignResponse,
            // Social graph / friends (wave 1)
            crate::features::social::types::FollowResponse,
            crate::features::social::types::UserListResponse,
            crate::features::social::types::UserSearchItem,
            crate::features::social::types::FriendRequestItem,
            crate::features::social::types::FriendRequestsResponse,
            crate::features::social::types::FriendRequestBody,
            crate::features::social::types::FriendshipStatusResponse,
            // Telemetry (wave 0)
            crate::features::telemetry::types::TelemetryEvent,
            crate::features::telemetry::types::TelemetryEventType,
            crate::features::telemetry::types::TelemetryBatchRequest,
            crate::features::telemetry::types::TelemetryBatchResponse,
            // i18n (wave 4 by agent E1)
            crate::features::i18n::types::LanguageDto,
            crate::features::i18n::types::LanguageAdminDto,
            crate::features::i18n::types::BundleResponse,
            crate::features::i18n::types::TranslationItem,
            crate::features::i18n::types::TranslationListResponse,
            crate::features::i18n::types::UpsertTranslationRequest,
            crate::features::i18n::types::UpdateLanguageRequest,
        )
    ),
    tags(
        (name = "auth", description = "Authentication endpoints"),
        (name = "upload", description = "Video upload endpoints"),
        (name = "content", description = "Feed and discover endpoints"),
        (name = "users", description = "User profiles and their videos"),
        (name = "interactions", description = "Likes, dislikes, shares, views, stats"),
        (name = "comments", description = "Video comments and comment images"),
        (name = "social", description = "Follows and friend requests"),
        (name = "telemetry", description = "Telemetry ingestion endpoints"),
        (name = "i18n", description = "Languages and DB-backed translations")
    )
)]
pub struct ApiDoc;
