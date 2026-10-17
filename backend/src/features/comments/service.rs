use std::collections::HashSet;
use std::path::Path;

use sqlx::SqlitePool;
use uuid::Uuid;

use crate::core::config::AppState;
use crate::core::error::{AppError, AuthError, UploadError};
use crate::features::comments::error::CommentError;
use crate::features::comments::repository::{self, CommentCursor};
use crate::features::comments::types::{
    ALLOWED_IMAGE_CONTENT_TYPES, COMMENT_PAGE_DEFAULT, COMMENT_PAGE_MAX, CommentLikeResponse,
    CommentListResponse, CommentSort, CreateCommentRequest, CreateCommentResponse,
    IMAGE_PRESIGN_EXPIRES_SECS, ImagePresignRequest, ImagePresignResponse, ListCommentsQuery,
    MAX_COMMENT_CHARS, MAX_IMAGE_BYTES,
};

/// Builds a `400 Bad Request` application error with a client-facing message.
fn invalid_payload(message: impl Into<String>) -> AppError {
    AppError::Upload(UploadError::InvalidPayload(message.into()))
}

/// Characters allowed inside an @-username token (Unicode-alphanumeric plus
/// the separators seen in this app's usernames).
fn is_username_char(character: char) -> bool {
    character.is_alphanumeric() || matches!(character, '.' | '_' | '-')
}

/// Extracts `@username` tokens from a comment body.
///
/// Unicode-safe manual scan (the project does not ship a regex dependency): a
/// mention starts with `@` at the beginning of the body or after a
/// non-username character and consumes username characters. Trailing
/// `.`/`_`/`-` are trimmed so "hi @max." still resolves to `max`, tokens are
/// capped at 64 characters, and duplicates collapse case-insensitively.
/// Unknown usernames are ignored during resolution, not here.
pub fn parse_mentions(body: &str) -> Vec<String> {
    let characters: Vec<char> = body.chars().collect();
    let mut mentions = Vec::new();
    let mut seen = HashSet::new();
    let mut index = 0;

    while index < characters.len() {
        let at_boundary = index == 0 || !is_username_char(characters[index - 1]);
        if characters[index] == '@' && at_boundary {
            let start = index + 1;
            let mut end = start;
            while end < characters.len() && is_username_char(characters[end]) {
                end += 1;
            }

            let mut trimmed_end = end;
            while trimmed_end > start && matches!(characters[trimmed_end - 1], '.' | '_' | '-') {
                trimmed_end -= 1;
            }

            let length = trimmed_end - start;
            if (1..=64).contains(&length) {
                let token: String = characters[start..trimmed_end].iter().collect();
                if seen.insert(token.to_lowercase()) {
                    mentions.push(token);
                }
            }

            index = end.max(index + 1);
        } else {
            index += 1;
        }
    }

    mentions
}

/// Parses the opaque list cursor into the sort-specific keyset bound.
fn parse_cursor(raw: &str, sort: CommentSort) -> Result<CommentCursor, String> {
    match sort {
        CommentSort::New => raw
            .parse::<i64>()
            .map(|created_at| CommentCursor::New { created_at })
            .map_err(|_| format!("invalid cursor '{raw}'")),
        CommentSort::Top => {
            let (like, created) = raw
                .split_once(':')
                .ok_or_else(|| format!("invalid cursor '{raw}'"))?;
            let like_count = like
                .parse::<i64>()
                .map_err(|_| format!("invalid cursor '{raw}'"))?;
            let created_at = created
                .parse::<i64>()
                .map_err(|_| format!("invalid cursor '{raw}'"))?;
            Ok(CommentCursor::Top {
                like_count,
                created_at,
            })
        }
    }
}

/// Encodes the last row of a page into the opaque cursor for the next page.
fn encode_cursor(row: &repository::CommentRow, sort: CommentSort) -> String {
    match sort {
        CommentSort::New => row.created_at.to_string(),
        CommentSort::Top => format!("{}:{}", row.like_count, row.created_at),
    }
}

/// Resolves parsed @-mentions to user ids; unknown usernames are ignored.
async fn resolve_mentions(pool: &SqlitePool, body: &str) -> Result<Vec<String>, sqlx::Error> {
    let mentions = parse_mentions(body);
    let mut user_ids = Vec::with_capacity(mentions.len());

    for username in mentions {
        match repository::find_user_id_by_username(pool, &username).await? {
            Some(id) => user_ids.push(id),
            None => tracing::debug!(username = %username, "comment mention ignored: unknown username"),
        }
    }

    Ok(user_ids)
}

/// Validates ownership and format of a comment image object key.
///
/// Keys are minted by [`presign_image`] as
/// `videos/comments/{user_id}/{uuid}.{ext}`. The prefix check matters for
/// security: rejected images are *deleted*, so a forged key must never point
/// at another user's object. (The `/videos/` prefix keeps local-mode files
/// servable through the existing `/media/videos` static route.)
pub fn valid_image_key(object_key: &str, user_id: Uuid) -> bool {
    let expected_prefix = format!("videos/comments/{user_id}/");
    if object_key.len() > 256 || !object_key.starts_with(&expected_prefix) {
        return false;
    }

    let suffix = &object_key[expected_prefix.len()..];
    !suffix.is_empty()
        && !object_key.contains("..")
        && suffix
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || matches!(character, '.' | '-' | '_'))
}

/// Runs the synchronous moderation decision for one downloaded image file.
///
/// Fail-closed semantics (frozen contract decision): the image is only
/// accepted when the moderator explicitly reports it as safe. Without a
/// loaded moderator the config flag `moderation_allow_fallback` decides
/// (mirrors the video pipeline); when disabled or when inspection errors the
/// image is rejected and the object is deleted.
fn inspect_image_file(state: &AppState, path: &Path) -> Result<(), String> {
    let Some(moderator) = state.moderator.as_ref() else {
        if state.config.moderation_allow_fallback {
            tracing::warn!(
                "comment image moderation skipped: no moderator loaded and moderation_allow_fallback=true"
            );
            return Ok(());
        }
        return Err("moderator unavailable and moderation_allow_fallback is disabled".to_string());
    };

    match moderator.evaluate_image(path) {
        Ok(result) if result.is_safe => Ok(()),
        Ok(result) => Err(result.reason.clone().unwrap_or_else(|| {
            format!(
                "nsfw_score={:.3} violence_score={:.3}",
                result.nsfw_score, result.violence_score
            )
        })),
        Err(err) => Err(format!("image inspection failed: {err}")),
    }
}

/// Moderates an uploaded comment image and returns its public URL.
///
/// Downloads the object to a temp file, decides via [`inspect_image_file`],
/// deletes the object on rejection and always removes the temp file.
async fn moderate_image(
    state: &AppState,
    user_id: Uuid,
    object_key: &str,
) -> Result<String, CommentError> {
    if !valid_image_key(object_key, user_id) {
        return Err(invalid_payload("invalid image object key").into());
    }

    let temp_dir = state.config.storage_dir.join("tmp");
    tokio::fs::create_dir_all(&temp_dir).await?;
    // Keep a recognizable suffix: the image decoder sniffs the format from
    // the file extension, so a generic `.bin` name would reject every image
    // by construction (found in integration smoke on 2026-10-16).
    let extension = std::path::Path::new(object_key)
        .extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or("img");
    let temp_path = temp_dir.join(format!("comment-image-{}.{extension}", Uuid::new_v4()));

    state
        .r2_client
        .download_file(object_key, &temp_path)
        .await
        .map_err(|err| {
            tracing::warn!(
                object_key = %object_key,
                error = %err,
                "comment image could not be downloaded for moderation"
            );
            invalid_payload("uploaded image object not found")
        })?;

    let moderation = inspect_image_file(state, &temp_path);

    if let Err(err) = tokio::fs::remove_file(&temp_path).await {
        tracing::warn!(
            path = %temp_path.display(),
            error = %err,
            "failed to remove temporary comment image"
        );
    }

    match moderation {
        // `public_url` is storage-mode aware (local canon, wave 2): local mode
        // yields `{LOCAL_MEDIA_BASE_URL}/videos/comments/…`, which the
        // `/media/videos` mount serves directly.
        Ok(()) => Ok(state.r2_client.public_url(object_key)),
        Err(reason) => {
            if let Err(err) = state.r2_client.delete_file(object_key).await {
                tracing::warn!(
                    object_key = %object_key,
                    error = %err,
                    "failed to delete rejected comment image"
                );
            }
            tracing::info!(object_key = %object_key, reason = %reason, "comment image rejected");
            Err(CommentError::ImageRejected)
        }
    }
}

/// Lists a page of visible comments for one video.
///
/// Top-5 private accounts: locked videos resolve to the same 404 as unknown
/// ones, so comments of a private account never leak to non-followers.
pub async fn list_comments(
    state: &AppState,
    viewer_id: Uuid,
    video_id: &str,
    query: ListCommentsQuery,
) -> Result<CommentListResponse, AppError> {
    if !repository::video_visible_to(&state.db, video_id, &viewer_id.to_string()).await? {
        return Err(AppError::NotFound("Video not found".to_string()));
    }

    let sort = query.sort.unwrap_or_default();
    let limit = query
        .limit
        .unwrap_or(COMMENT_PAGE_DEFAULT)
        .clamp(1, COMMENT_PAGE_MAX);

    let cursor = match query.cursor.as_deref() {
        Some(raw) => Some(parse_cursor(raw, sort).map_err(invalid_payload)?),
        None => None,
    };

    let mut rows = repository::list_comments(
        &state.db,
        video_id,
        &viewer_id.to_string(),
        sort,
        cursor,
        limit + 1,
    )
    .await?;

    let has_more = rows.len() as i64 > limit;
    if has_more {
        rows.truncate(limit as usize);
    }
    let next_cursor = if has_more {
        rows.last().map(|row| encode_cursor(row, sort))
    } else {
        None
    };

    Ok(CommentListResponse {
        comments: rows.into_iter().map(repository::CommentRow::into_dto).collect(),
        next_cursor,
    })
}

/// Creates a comment: validates payload, resolves mentions, moderates an
/// optional image, then stores everything plus the counter bump in one
/// transaction. Locked private-account videos 404 like unknown ones.
pub async fn create_comment(
    state: &AppState,
    user_id: Uuid,
    video_id: &str,
    request: CreateCommentRequest,
) -> Result<CreateCommentResponse, CommentError> {
    let body = request.body.trim().to_string();
    let image_object_key = request
        .image_object_key
        .as_deref()
        .map(str::trim)
        .filter(|key| !key.is_empty());
    if body.is_empty() && image_object_key.is_none() {
        return Err(
            invalid_payload("comment body must not be empty without an attached image").into(),
        );
    }
    if body.chars().count() > MAX_COMMENT_CHARS {
        return Err(
            invalid_payload(format!("comment body exceeds {MAX_COMMENT_CHARS} characters")).into(),
        );
    }

    if !repository::video_visible_to(&state.db, video_id, &user_id.to_string()).await? {
        return Err(AppError::NotFound("Video not found".to_string()).into());
    }

    if let Some(parent_id) = request.parent_id.as_deref() {
        let parent = repository::find_comment_meta(&state.db, parent_id).await?;
        let valid_parent = parent
            .as_ref()
            .is_some_and(|meta| meta.video_id == video_id && meta.status == "visible");
        if !valid_parent {
            return Err(invalid_payload("parent comment not found on this video").into());
        }
    }

    // Mentions and image are resolved before the transaction opens.
    let mentioned_user_ids = resolve_mentions(&state.db, &body).await?;
    let image_url = match image_object_key {
        Some(object_key) => Some(moderate_image(state, user_id, object_key).await?),
        None => None,
    };

    let now = chrono::Utc::now().timestamp();
    let comment_id = Uuid::new_v4().to_string();
    let author_id = user_id.to_string();

    let mut tx = state.db.begin().await?;
    repository::insert_comment(
        &mut tx,
        &comment_id,
        video_id,
        &author_id,
        request.parent_id.as_deref(),
        &body,
        image_url.as_deref(),
        now,
    )
    .await?;

    for mentioned in &mentioned_user_ids {
        repository::insert_mention_ignore(&mut tx, &comment_id, mentioned).await?;
    }

    repository::bump_comment_count(&mut tx, video_id, 1, now).await?;

    let row = repository::fetch_comment_row(&mut tx, &comment_id, &author_id)
        .await?
        .ok_or_else(|| {
            AppError::Internal(anyhow::anyhow!("comment {comment_id} missing after insert"))
        })?;
    let comment_count = repository::read_comment_count(&mut tx, video_id).await?;

    tx.commit().await?;

    tracing::info!(
        comment_id = %comment_id,
        video_id = %video_id,
        mentions = mentioned_user_ids.len(),
        has_image = image_url.is_some(),
        "comment created"
    );

    Ok(CreateCommentResponse {
        comment: row.into_dto(),
        comment_count,
    })
}

/// Soft-deletes a comment. Only the author may delete; repeating the delete
/// is idempotent for the author, other users get `403`, unknown comments `404`.
pub async fn delete_comment(
    state: &AppState,
    user_id: Uuid,
    comment_id: &str,
) -> Result<(), AppError> {
    let meta = repository::find_comment_meta(&state.db, comment_id)
        .await?
        .ok_or_else(|| AppError::NotFound("Comment not found".to_string()))?;

    if meta.user_id != user_id.to_string() {
        return Err(AppError::Auth(AuthError::Forbidden));
    }
    if meta.status == "deleted" {
        return Ok(());
    }

    let now = chrono::Utc::now().timestamp();
    let mut tx = state.db.begin().await?;

    let changed = repository::soft_delete_comment(&mut *tx, comment_id, now).await?;
    if changed > 0 {
        repository::bump_comment_count(&mut *tx, &meta.video_id, -1, now).await?;
    }

    tx.commit().await?;

    tracing::info!(comment_id = %comment_id, "comment soft-deleted");

    Ok(())
}

/// Idempotent like/unlike on a visible comment.
pub async fn toggle_comment_like(
    state: &AppState,
    user_id: Uuid,
    comment_id: &str,
    active: bool,
) -> Result<CommentLikeResponse, AppError> {
    repository::set_comment_like(&state.db, comment_id, &user_id.to_string(), active)
        .await?
        .map(|(like_count, liked)| CommentLikeResponse { like_count, liked })
        .ok_or_else(|| AppError::NotFound("Comment not found".to_string()))
}

/// Mints an object key and returns a presigned PUT URL (or the local-mode
/// backend upload path) after validating MIME type and declared size.
pub async fn presign_image(
    state: &AppState,
    user_id: Uuid,
    request: ImagePresignRequest,
) -> Result<ImagePresignResponse, AppError> {
    let content_type = request
        .content_type
        .split(';')
        .next()
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase();

    if !ALLOWED_IMAGE_CONTENT_TYPES.contains(&content_type.as_str()) {
        return Err(AppError::from(UploadError::InvalidContentType(
            request.content_type,
        )));
    }
    if request.size <= 0 || request.size > MAX_IMAGE_BYTES {
        return Err(AppError::from(UploadError::FileTooLarge(
            (MAX_IMAGE_BYTES / (1024 * 1024)) as u32,
        )));
    }

    let extension = match content_type.as_str() {
        "image/png" => "png",
        "image/webp" => "webp",
        _ => "jpg",
    };
    let object_key = format!("videos/comments/{user_id}/{}.{extension}", Uuid::new_v4());

    let upload_url = match state
        .r2_client
        .presign_put_object(&object_key, &content_type)
        .await?
    {
        Some(url) => url,
        None => format!("/api/comments/images/local/{object_key}"),
    };

    Ok(ImagePresignResponse {
        object_key,
        upload_url,
        expires_in: IMAGE_PRESIGN_EXPIRES_SECS,
    })
}

/// Stores an image uploaded through the local-mode endpoint.
///
/// Only reachable when R2 is not configured; writes into the same storage
/// root the R2 client would use so `public_url`/`download_file` work
/// unchanged.
pub async fn store_local_image(
    state: &AppState,
    user_id: Uuid,
    object_key: &str,
    body: &[u8],
) -> Result<(), AppError> {
    if state.r2_client.is_remote() {
        return Err(invalid_payload(
            "local image upload is only available when R2 is not configured",
        ));
    }
    if !valid_image_key(object_key, user_id) {
        return Err(invalid_payload("invalid image object key"));
    }
    if body.is_empty() {
        return Err(invalid_payload("empty image payload"));
    }
    if body.len() as i64 > MAX_IMAGE_BYTES {
        return Err(AppError::from(UploadError::FileTooLarge(
            (MAX_IMAGE_BYTES / (1024 * 1024)) as u32,
        )));
    }

    let path = state.r2_client.local_storage_root().join(object_key);
    if let Some(parent) = path.parent() {
        tokio::fs::create_dir_all(parent).await?;
    }
    tokio::fs::write(&path, body).await?;

    tracing::info!(object_key = %object_key, bytes = body.len(), "comment image stored (local mode)");

    Ok(())
}
