use sqlx::Row as _;
use uuid::Uuid;

use crate::core::config::{AppState, Config};
use crate::core::error::AppError;
use crate::features::content::types::FeedVideo;
use crate::features::interactions::types::{
    Reaction, ReactionResponse, SaveResponse, ShareResponse, VideoStatsResponse, ViewCountResponse,
};
use crate::features::interactions::{repository, view_dedup};

/// Builds the share URL used by links and deep links.
///
/// Absolute URLs (`{public_app_url}/video/{id}`) are preferred so a share is
/// directly usable outside the app.  When `public_app_url` is not configured
/// the fallback is the existing relative `/video/{id}` path plus a warning
/// (the frontend then prefixes `window.location.origin`).
/// Best-effort viewer resolution for the public deep-link route.
pub async fn resolve_active_viewer(state: &AppState, user_id: &str) -> bool {
    repository::is_active_viewer(&state.db, user_id)
        .await
        .unwrap_or(false)
}

pub fn public_share_url(config: &Config, video_id: &str) -> String {
    match config
        .public_app_url
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        Some(base) => format!("{}/video/{}", base.trim_end_matches('/'), video_id),
        None => {
            tracing::warn!(
                video_id = %video_id,
                "public_app_url is not configured; falling back to a relative share URL"
            );
            format!("/video/{video_id}")
        }
    }
}

/// Idempotent like/dislike toggle for one user and video.
///
/// `active=true` activates the slot (and clears the opposite reaction),
/// `active=false` deactivates it.  Returns the authoritative counter snapshot.
pub async fn toggle_reaction(
    state: &AppState,
    user_id: Uuid,
    video_id: &str,
    reaction: Reaction,
    active: bool,
) -> Result<ReactionResponse, AppError> {
    // Only a newly activated like notifies the creator; repeated idempotent
    // likes must not spam the inbox.
    let notify_like = reaction == Reaction::Like
        && active
        && match repository::get_stats(&state.db, video_id, &user_id.to_string()).await {
            Ok(Some(stats)) => !stats.liked,
            Ok(None) => false,
            Err(error) => {
                tracing::warn!(error = %error, video_id = %video_id, "like notification pre-check failed");
                false
            }
        };

    let stats =
        repository::set_reaction(&state.db, video_id, &user_id.to_string(), reaction, active)
            .await?
            .ok_or_else(|| AppError::NotFound("Video not found".to_string()))?;

    if notify_like {
        crate::features::notifications::service::notify_video_creator(
            state,
            video_id,
            &user_id.to_string(),
            "like",
            None,
        )
        .await;
    }

    Ok(stats.reaction_response())
}

/// Idempotent save/un-save toggle (wave-2 bookmark with save counter).
///
/// `saved=true` bookmarks the video, `false` removes the bookmark. Returns the
/// resulting state plus the authoritative `savesCount`; unknown videos map to
/// 404.
pub async fn save_video(
    state: &AppState,
    user_id: Uuid,
    video_id: &str,
    saved: bool,
) -> Result<SaveResponse, AppError> {
    let outcome = repository::set_saved(&state.db, video_id, &user_id.to_string(), saved)
        .await?
        .ok_or_else(|| AppError::NotFound("Video not found".to_string()))?;

    Ok(SaveResponse {
        saved: outcome.saved,
        saves_count: outcome.save_count,
    })
}

/// Records a share and returns the new count plus the share URL.
pub async fn share_video(
    state: &AppState,
    user_id: Uuid,
    video_id: &str,
) -> Result<ShareResponse, AppError> {
    let share_count = repository::insert_share(&state.db, video_id, &user_id.to_string())
        .await?
        .ok_or_else(|| AppError::NotFound("Video not found".to_string()))?;

    Ok(ShareResponse {
        share_count,
        share_url: public_share_url(&state.config, video_id),
    })
}

/// Registers a view, de-duplicated per `(video, user)` inside a 30 min window
/// (see [`view_dedup`]).  Duplicates still return the current count so the
/// client can reconcile its optimistic display.
pub async fn register_view(
    state: &AppState,
    user_id: Uuid,
    video_id: &str,
) -> Result<ViewCountResponse, AppError> {
    let now = chrono::Utc::now().timestamp();

    let view_count = match view_dedup::claim_view(video_id, &user_id.to_string(), now) {
        Some(claim) => {
            // The claim marks the slot before the write so parallel duplicates
            // cannot double count. Only a successful write commits it; on a
            // database error or an unknown video the claim is dropped and
            // releases the slot for a later retry.
            let count = repository::record_view(&state.db, video_id).await?;
            if count.is_some() {
                claim.commit();
            }
            count
        }
        None => repository::read_view_count(&state.db, video_id).await?,
    }
    .ok_or_else(|| AppError::NotFound("Video not found".to_string()))?;

    Ok(ViewCountResponse { view_count })
}

/// Full interaction snapshot for the current viewer (drives the rail badges).
pub async fn video_stats(
    state: &AppState,
    user_id: Uuid,
    video_id: &str,
) -> Result<VideoStatsResponse, AppError> {
    let stats = repository::get_stats(&state.db, video_id, &user_id.to_string())
        .await?
        .ok_or_else(|| AppError::NotFound("Video not found".to_string()))?;

    Ok(VideoStatsResponse {
        view_count: stats.view_count,
        like_count: stats.like_count,
        dislike_count: stats.dislike_count,
        share_count: stats.share_count,
        comment_count: stats.comment_count,
        saves_count: stats.save_count,
        my_reaction: stats.my_reaction(),
        saved: stats.saved,
    })
}

/// Public video metadata for deep links (share target of `/video/{id}`).
///
/// Top-5 private accounts: the route stays public, but `viewer_id` (best-effort
/// from the `Authorization` header, resolved by the handler) decides whether a
/// private-account video is visible.  Without a viewer — or for a viewer who is
/// neither the creator nor an approved follower — the repository returns `None`
/// and the response is a 404 so the stream URL never leaks.
pub async fn video_detail(
    state: &AppState,
    video_id: &str,
    viewer_id: Option<&str>,
) -> Result<FeedVideo, AppError> {
    let mut video = repository::get_video_detail(&state.db, video_id, viewer_id)
        .await?
        .ok_or_else(|| AppError::NotFound("Video not found".to_string()))?;

    // The repository query is intentionally not filtered (the feed DTO is also
    // used for the owner's pending preview). Enforce the private/unlisted and
    // processing rules here so a leaked UUID cannot expose someone else's
    // private or not-yet-ready video. Public/unlisted ready videos stay
    // reachable by deep link; private and in-flight ones are owner-only.
    let meta = sqlx::query("SELECT creator_id, status, visibility FROM videos WHERE id = ?")
        .bind(video_id)
        .fetch_optional(&state.db)
        .await?
        .ok_or_else(|| AppError::NotFound("Video not found".to_string()))?;

    let creator_id: String = meta.try_get("creator_id")?;
    if viewer_id != Some(creator_id.as_str()) {
        let status: String = meta.try_get("status")?;
        let visibility: String = meta.try_get("visibility")?;
        if status != "ready" || !matches!(visibility.as_str(), "public" | "unlisted") {
            return Err(AppError::NotFound("Video not found".to_string()));
        }
    }

    video.share_url = public_share_url(&state.config, video_id);
    Ok(video)
}
