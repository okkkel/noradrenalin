use utoipa::OpenApi;

#[derive(OpenApi)]
#[openapi(
    paths(
        // Auth (wave 0)
        crate::features::auth::handler::google_login,
        crate::features::auth::handler::admin_login,
        crate::features::auth::handler::refresh_token,
        crate::features::auth::handler::logout,
        // Upload: multipart flow (wave 0).
        crate::features::upload::handler::initiate_upload,
        crate::features::upload::handler::complete_upload,
        crate::features::upload::handler::abort_upload,
        // Upload jobs (wave 1)
        crate::features::upload::sse::status,
        crate::features::upload::sse::event_ticket,
        crate::features::upload::sse::events,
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
        // Users: profile, settings, saved/liked (wave 2 by agent C2).
        // `upload_local_avatar`/`upload_local_banner` stay out by convention
        // (raw-body fallbacks).
        crate::features::users::handler::update_profile,
        crate::features::users::handler::delete_me,
        crate::features::users::handler::get_settings,
        crate::features::users::handler::update_settings,
        crate::features::users::handler::saved_videos,
        crate::features::users::handler::liked_videos,
        crate::features::users::handler::presign_avatar,
        crate::features::users::handler::presign_banner,
        crate::features::users::handler::change_password,
        // Interactions (wave 1 by agent B)
        crate::features::interactions::handler::like,
        crate::features::interactions::handler::unlike,
        crate::features::interactions::handler::dislike,
        crate::features::interactions::handler::undislike,
        crate::features::interactions::handler::share,
        crate::features::interactions::handler::view,
        crate::features::interactions::handler::stats,
        crate::features::interactions::handler::get_video,
        // Save/bookmarks (wave 2 by agent B)
        crate::features::interactions::handler::save,
        crate::features::interactions::handler::unsave,
        // Comments (wave 1 by agent B)
        crate::features::comments::handler::list,
        crate::features::comments::handler::create,
        crate::features::comments::handler::delete_comment,
        crate::features::comments::handler::like,
        crate::features::comments::handler::unlike,
        crate::features::comments::handler::presign_image,
        // Comment image local PUT stays out by convention (raw-body fallback).
        // Social graph / friends (wave 1 by agent A)
        crate::features::social::handler::follow_user,
        crate::features::social::handler::unfollow_user,
        crate::features::social::handler::list_followers,
        crate::features::social::handler::list_following,
        crate::features::social::handler::search_users,
        // Follow requests / private accounts (top-5 follow-up)
        crate::features::social::handler::list_follow_requests,
        crate::features::social::handler::accept_follow_request,
        crate::features::social::handler::decline_follow_request,
        crate::features::social::handler::list_friends,
        crate::features::social::handler::list_friend_requests,
        crate::features::social::handler::send_friend_request,
        crate::features::social::handler::accept_friend_request,
        crate::features::social::handler::decline_friend_request,
        // Notifications
        crate::features::notifications::handler::list,
        crate::features::notifications::handler::unread_count,
        crate::features::notifications::handler::mark_read,
        crate::features::notifications::handler::mark_all_read,
        // Telemetry (wave 0)
        crate::features::telemetry::handler::batch,
        // Visitor analytics
        crate::features::analytics::handler::track,
        crate::features::analytics::handler::stats,
        // Chat (wave 1)
        crate::features::chat::handler::ws_ticket,
        crate::features::chat::handler::create_conversation,
        crate::features::chat::handler::list_conversations,
        crate::features::chat::handler::get_conversation,
        crate::features::chat::handler::unread_count,
        crate::features::chat::handler::list_messages,
        crate::features::chat::handler::post_message,
        crate::features::chat::handler::mark_delivered,
        crate::features::chat::handler::mark_read,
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
            // Users: profile, settings, saved/liked (wave 2)
            crate::features::users::types::UpdateProfileRequest,
            crate::features::users::types::DeleteAccountRequest,
            crate::features::users::types::UserSettingsDto,
            crate::features::users::types::UpdateSettingsRequest,
            crate::features::users::types::AvatarPresignRequest,
            crate::features::users::types::AvatarPresignResponse,
            crate::features::users::types::BannerPresignRequest,
            crate::features::users::types::BannerPresignResponse,
            crate::features::users::types::ChangePasswordRequest,
            crate::features::users::types::VideoListResponse,
            // Interactions (wave 1)
            crate::features::interactions::types::ReactionResponse,
            crate::features::interactions::types::ShareResponse,
            crate::features::interactions::types::ViewCountResponse,
            crate::features::interactions::types::VideoStatsResponse,
            crate::features::interactions::types::MyReaction,
            crate::features::interactions::types::SaveResponse,
            // Comments (wave 1)
            crate::features::comments::types::CommentDto,
            crate::features::comments::types::CommentListResponse,
            crate::features::comments::types::CreateCommentRequest,
            crate::features::comments::types::CreateCommentResponse,
            crate::features::comments::types::CommentLikeResponse,
            crate::features::comments::types::CommentSort,
            crate::features::comments::types::CommentImagePresignRequest,
            crate::features::comments::types::CommentImagePresignResponse,
            // Social graph / friends (wave 1)
            crate::features::social::types::FollowResponse,
            crate::features::social::types::FollowRequestItem,
            crate::features::social::types::FollowRequestsResponse,
            crate::features::social::types::FollowRequestStatusResponse,
            crate::features::users::types::FollowStatus,
            crate::features::social::types::UserListResponse,
            crate::features::social::types::UserSearchItem,
            crate::features::social::types::FriendRequestItem,
            crate::features::social::types::FriendRequestsResponse,
            crate::features::social::types::FriendRequestBody,
            crate::features::social::types::FriendshipStatusResponse,
            // Notifications
            crate::features::notifications::types::NotificationActor,
            crate::features::notifications::types::NotificationDto,
            crate::features::notifications::types::NotificationListResponse,
            crate::features::notifications::types::UnreadCountResponse,
            // Telemetry (wave 0)
            crate::features::telemetry::types::TelemetryEvent,
            crate::features::telemetry::types::TelemetryEventType,
            crate::features::telemetry::types::TelemetryBatchRequest,
            crate::features::telemetry::types::TelemetryBatchResponse,
            // Visitor analytics
            crate::features::analytics::types::VisitKind,
            crate::features::analytics::types::VisitRequest,
            crate::features::analytics::types::VisitorTotals,
            crate::features::analytics::types::DailyVisitors,
            crate::features::analytics::types::HourlyVisitors,
            crate::features::analytics::types::CountryVisitors,
            crate::features::analytics::types::PathVisitors,
            crate::features::analytics::types::ReferrerVisitors,
            crate::features::analytics::types::ActiveVisitor,
            crate::features::analytics::types::VisitorStatsResponse,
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
        (name = "notifications", description = "In-app notification inbox"),
        (name = "telemetry", description = "Telemetry ingestion endpoints"),
        (name = "analytics", description = "Visitor analytics and admin dashboard"),
        (name = "i18n", description = "Languages and DB-backed translations"),
        (name = "chat", description = "Chat conversations and messages")
    )
)]
#[cfg_attr(not(feature = "swagger"), allow(dead_code))]
pub struct ApiDoc;
