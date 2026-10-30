//! Upload job status endpoint, short-lived SSE tickets and the event stream.
//!
//! Contract (agent C, wave 1):
//! - `GET  /api/uploads/{id}/status`       → `{ status, errorMessage, videoId }`
//! - `POST /api/uploads/{id}/event-ticket` → `{ ticket, expiresAt }` (JWT HS256,
//!   scope `upload_events`, TTL 15 min, reusable within the TTL because
//!   `EventSource` reconnects with the same URL)
//! - `GET  /api/uploads/{id}/events?ticket=…` → SSE `event: status`,
//!   data `{ "status": …, "errorMessage": …, "videoId": … }`; first a catch-up
//!   replay from `upload_job_events` (`at ASC`), then the live broadcast stream.
//!
//! `{id}` accepts both the upload job id and the video id (see
//! [`super::jobs::find_job`]). Tickets are never logged.

use std::convert::Infallible;
use std::time::Duration;

use axum::Extension;
use axum::Json;
use axum::extract::{Path, Query};

use axum::http::{HeaderValue, StatusCode, header};
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::response::{IntoResponse, Response};
use futures::StreamExt;
use jsonwebtoken::{Algorithm, DecodingKey, EncodingKey, Header, Validation, decode, encode};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::sync::Arc;
use tokio::sync::broadcast::error::RecvError;
use uuid::Uuid;

use super::auth::AuthedUser;
use super::jobs;
use crate::core::config::{AppState, Config};
use crate::core::types::UploadJobEvent;

/// Frozen ticket TTL for the upload SSE stream (reusable within the TTL).
pub const EVENT_TICKET_TTL_SECS: i64 = 15 * 60;

/// Frozen ticket scope for upload event streams.
pub const SCOPE_UPLOAD_EVENTS: &str = "upload_events";

/// Frozen ticket claims shared by upload SSE and chat WebSocket tickets.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TicketClaims {
    /// User id the ticket was issued for.
    pub sub: String,
    /// Ticket scope (`upload_events` or `chat`).
    pub scope: String,
    /// Upload id (video id) the ticket grants access to.
    pub target_id: String,
    /// Issued-at (Unix seconds).
    pub iat: usize,
    /// Expiration (Unix seconds).
    pub exp: usize,
}

/// Response body of `POST /api/uploads/{id}/event-ticket`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EventTicketResponse {
    pub ticket: String,
    pub expires_at: i64,
}

/// Response body of `GET /api/uploads/{id}/status`.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UploadStatusResponse {
    pub status: String,
    pub error_message: Option<String>,
    pub video_id: String,
}

/// Query parameters of the SSE endpoint.
#[derive(Debug, Deserialize)]
pub struct EventsQuery {
    pub ticket: Option<String>,
}

/// Errors of the upload status/ticket/SSE endpoints.
#[derive(Debug)]
pub enum SseError {
    Unauthorized(String),
    Forbidden(String),
    NotFound(String),
    Database(sqlx::Error),
}

impl From<sqlx::Error> for SseError {
    fn from(err: sqlx::Error) -> Self {
        Self::Database(err)
    }
}

impl IntoResponse for SseError {
    fn into_response(self) -> Response {
        let (status, message) = match self {
            Self::Unauthorized(message) => (StatusCode::UNAUTHORIZED, message),
            Self::Forbidden(message) => (StatusCode::FORBIDDEN, message),
            Self::NotFound(message) => (StatusCode::NOT_FOUND, message),
            Self::Database(err) => {
                tracing::error!(error = %err, "Upload SSE endpoint database error");
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "An internal server error occurred".to_string(),
                )
            }
        };
        (status, Json(json!({ "error": message }))).into_response()
    }
}

/// Signs an upload event ticket for the given user and video.
pub fn create_event_ticket(
    config: &Config,
    user_id: Uuid,
    video_id: &str,
) -> Result<EventTicketResponse, SseError> {
    let now = chrono::Utc::now().timestamp();
    let expires_at = now + EVENT_TICKET_TTL_SECS;

    let claims = TicketClaims {
        sub: user_id.to_string(),
        scope: SCOPE_UPLOAD_EVENTS.to_string(),
        target_id: video_id.to_string(),
        iat: now as usize,
        exp: expires_at as usize,
    };

    let ticket = encode(
        &Header::default(),
        &claims,
        &EncodingKey::from_secret(config.ticket_secret().as_bytes()),
    )
    .map_err(|err| {
        tracing::error!(error = %err, "Failed to sign upload event ticket");
        SseError::Unauthorized("Could not issue event ticket".to_string())
    })?;

    Ok(EventTicketResponse { ticket, expires_at })
}

/// Verifies signature, expiry and scope of an upload event ticket.
///
/// `target_id` and the owner (`sub` vs. job owner) are checked by the caller
/// against the loaded job.
pub fn verify_event_ticket(config: &Config, ticket: &str) -> Result<TicketClaims, SseError> {
    let mut validation = Validation::new(Algorithm::HS256);
    // The TTL is explicit, enforce it exactly instead of the 60 s default leeway.
    validation.leeway = 0;
    let claims = decode::<TicketClaims>(
        ticket,
        &DecodingKey::from_secret(config.ticket_secret().as_bytes()),
        &validation,
    )
    .map_err(|err| {
        // Never log the token itself.
        tracing::warn!(kind = ?err.kind(), "Upload event ticket rejected");
        SseError::Unauthorized("Invalid or expired event ticket".to_string())
    })?
    .claims;

    if claims.scope != SCOPE_UPLOAD_EVENTS {
        tracing::warn!(scope = %claims.scope, "Upload event ticket has wrong scope");
        return Err(SseError::Unauthorized(
            "Invalid or expired event ticket".to_string(),
        ));
    }

    Ok(claims)
}

fn status_payload(status: &str, video_id: &str, error_message: Option<&str>) -> String {
    let error = if matches!(status, "rejected" | "failed") {
        error_message
    } else {
        None
    };
    json!({
        "status": status,
        "errorMessage": error,
        "videoId": video_id,
    })
    .to_string()
}

#[utoipa::path(
    get,
    path = "/api/uploads/{id}/status",
    responses((status = 200, description = "Upload job status")),
    tag = "upload"
)]
/// `GET /api/uploads/{id}/status` — current job status for the owner.
pub async fn status(
    Extension(state): Extension<Arc<AppState>>,
    AuthedUser(user_id): AuthedUser,
    Path(id): Path<String>,
) -> Result<Json<UploadStatusResponse>, SseError> {
    let job = jobs::find_job(&state.db, &id)
        .await?
        .ok_or_else(|| SseError::NotFound("Upload not found".to_string()))?;

    if job.user_id != user_id.to_string() {
        return Err(SseError::NotFound("Upload not found".to_string()));
    }

    Ok(Json(UploadStatusResponse {
        status: job.status,
        error_message: job.error_message,
        video_id: job.video_id,
    }))
}

#[utoipa::path(
    post,
    path = "/api/uploads/{id}/event-ticket",
    responses((status = 200, description = "Upload event ticket")),
    tag = "upload"
)]
/// `POST /api/uploads/{id}/event-ticket` — issues a reusable SSE ticket for the owner.
pub async fn event_ticket(
    Extension(state): Extension<Arc<AppState>>,
    AuthedUser(user_id): AuthedUser,
    Path(id): Path<String>,
) -> Result<Json<EventTicketResponse>, SseError> {
    let job = jobs::find_job(&state.db, &id)
        .await?
        .ok_or_else(|| SseError::NotFound("Upload not found".to_string()))?;

    if job.user_id != user_id.to_string() {
        return Err(SseError::NotFound("Upload not found".to_string()));
    }

    let ticket = create_event_ticket(&state.config, user_id, &job.video_id)?;
    Ok(Json(ticket))
}

#[utoipa::path(
    get,
    path = "/api/uploads/{id}/events",
    responses((status = 200, description = "Upload event stream")),
    tag = "upload"
)]
/// `GET /api/uploads/{id}/events?ticket=…` — catch-up replay + live SSE stream.
pub async fn events(
    Extension(state): Extension<Arc<AppState>>,
    Path(id): Path<String>,
    Query(query): Query<EventsQuery>,
) -> Result<Response, SseError> {
    let ticket = query
        .ticket
        .as_deref()
        .filter(|value| !value.is_empty())
        .ok_or_else(|| SseError::Unauthorized("Missing event ticket".to_string()))?;

    let claims = verify_event_ticket(&state.config, ticket)?;

    let job = jobs::find_job(&state.db, &id)
        .await?
        .ok_or_else(|| SseError::NotFound("Upload not found".to_string()))?;

    if job.user_id != claims.sub {
        return Err(SseError::Forbidden(
            "Ticket does not grant access to this upload".to_string(),
        ));
    }
    if claims.target_id != job.video_id {
        return Err(SseError::Unauthorized(
            "Invalid or expired event ticket".to_string(),
        ));
    }

    // Subscribe before loading the history so events committed in between are
    // never lost (duplicates of the latest transition are harmless/idempotent).
    let receiver = state.job_events.subscribe();
    let history = jobs::fetch_events(&state.db, &job.id).await?;

    let video_id = job.video_id.clone();
    let job_id = job.id.clone();
    let current_error = job.error_message.clone();

    let catchup = tokio_stream::iter(history.into_iter().map(move |event| {
        let payload = status_payload(&event.status, &video_id, event.detail.as_deref());
        Ok::<Event, Infallible>(Event::default().event("status").data(payload))
    }));

    let live_video_id = job.video_id.clone();
    let live_error = current_error.clone();
    let live = futures::stream::unfold(
        (receiver, job_id.clone(), live_video_id, live_error),
        |(mut receiver, job_id, video_id, fallback_error)| async move {
            loop {
                match receiver.recv().await {
                    Ok(UploadJobEvent {
                        job_id: event_job_id,
                        status,
                        detail,
                        ..
                    }) if event_job_id == job_id => {
                        let payload = status_payload(
                            &status,
                            &video_id,
                            detail.as_deref().or(fallback_error.as_deref()),
                        );
                        let event =
                            Ok::<Event, Infallible>(Event::default().event("status").data(payload));
                        return Some((event, (receiver, job_id, video_id, fallback_error)));
                    }
                    Ok(_) => continue,
                    Err(RecvError::Lagged(skipped)) => {
                        // The client can always re-connect for a fresh catch-up replay.
                        tracing::warn!(
                            job_id = %job_id,
                            skipped = skipped,
                            "Upload SSE subscriber lagged behind broadcast stream"
                        );
                        continue;
                    }
                    Err(RecvError::Closed) => return None,
                }
            }
        },
    );

    let keep_alive_secs = state.config.sse_keepalive_secs.max(1);
    let stream = catchup.chain(live);
    let sse = Sse::new(stream).keep_alive(
        KeepAlive::new()
            .interval(Duration::from_secs(keep_alive_secs))
            .text("keep-alive"),
    );

    let mut response = sse.into_response();
    response
        .headers_mut()
        .insert("X-Accel-Buffering", HeaderValue::from_static("no"));
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));

    Ok(response)
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::body::BodyDataStream;
    use sqlx::SqlitePool;

    use crate::features::upload::jobs::{self, TransitionSpec, UploadJobStatus};
    use crate::features::upload::test_support::{seed_user, seed_video, test_state};

    /// Reads SSE chunks until the collected text contains `needle`.
    async fn read_until(stream: &mut BodyDataStream, needle: &str) -> String {
        let mut collected = String::new();
        for _ in 0..6 {
            match tokio::time::timeout(Duration::from_secs(2), stream.next()).await {
                Ok(Some(Ok(chunk))) => {
                    collected.push_str(&String::from_utf8_lossy(&chunk));
                    if collected.contains(needle) {
                        return collected;
                    }
                }
                Ok(Some(Err(error))) => panic!("SSE stream error: {error}"),
                Ok(None) => panic!("SSE stream ended before '{needle}': {collected}"),
                Err(_) => panic!("timed out waiting for '{needle}'; got: {collected}"),
            }
        }
        panic!("'{needle}' not seen after 6 chunks; got: {collected}");
    }

    async fn open_events(
        state: &AppState,
        id: &str,
        ticket: Option<String>,
    ) -> Result<Response, SseError> {
        events(
            Extension(Arc::new(state.clone())),
            Path(id.to_string()),
            Query(EventsQuery { ticket }),
        )
        .await
    }

    #[sqlx::test(migrations = "./migrations")]
    async fn test_events_replays_catch_up_then_streams_live(pool: SqlitePool) {
        let user = Uuid::new_v4();
        let video = Uuid::new_v4();
        seed_user(&pool, user, "Uploader").await;
        seed_video(&pool, video, user, "pending").await;

        // Real write path: job + initial queued event, then a processing transition.
        let now = chrono::Utc::now().timestamp();
        let mut conn = pool.acquire().await.unwrap();
        let job_id = jobs::insert_job_conn(
            &mut conn,
            &video.to_string(),
            &user.to_string(),
            UploadJobStatus::Queued,
            None,
            now,
        )
        .await
        .unwrap();
        drop(conn);

        jobs::apply_transition(
            &pool,
            video,
            TransitionSpec::new(UploadJobStatus::Processing),
        )
        .await
        .unwrap()
        .expect("processing transition applied");

        let state = test_state(pool).await;
        let ticket = create_event_ticket(&state.config, user, &video.to_string()).unwrap();

        let response = open_events(&state, &video.to_string(), Some(ticket.ticket.clone()))
            .await
            .expect("SSE stream opens");
        assert_eq!(response.headers().get("X-Accel-Buffering").unwrap(), "no");

        let mut stream = response.into_body().into_data_stream();

        // Catch-up replay in chronological order.
        let catchup = read_until(&mut stream, "\"status\":\"processing\"").await;
        assert!(catchup.contains("event: status"), "chunk: {catchup}");
        assert!(
            catchup.contains("\"status\":\"queued\""),
            "chunk: {catchup}"
        );
        assert!(
            catchup.find("queued").unwrap() < catchup.find("processing").unwrap(),
            "events must replay in chronological order: {catchup}"
        );
        assert!(catchup.contains(&video.to_string()));

        // Live frame published after the handler subscribed.
        state
            .job_events
            .send(UploadJobEvent {
                job_id,
                user_id: user.to_string(),
                status: "ready".to_string(),
                detail: None,
            })
            .expect("SSE handler holds a broadcast receiver");
        let live = read_until(&mut stream, "\"status\":\"ready\"").await;
        assert!(live.contains(&video.to_string()));
    }

    #[sqlx::test(migrations = "./migrations")]
    async fn test_events_rejects_invalid_tickets(pool: SqlitePool) {
        let owner = Uuid::new_v4();
        let stranger = Uuid::new_v4();
        let video = Uuid::new_v4();
        let other_video = Uuid::new_v4();
        seed_user(&pool, owner, "Owner").await;
        seed_user(&pool, stranger, "Stranger").await;
        seed_video(&pool, video, owner, "pending").await;
        seed_video(&pool, other_video, stranger, "pending").await;

        let now = chrono::Utc::now().timestamp();
        let mut conn = pool.acquire().await.unwrap();
        jobs::insert_job_conn(
            &mut conn,
            &video.to_string(),
            &owner.to_string(),
            UploadJobStatus::Queued,
            None,
            now,
        )
        .await
        .unwrap();
        jobs::insert_job_conn(
            &mut conn,
            &other_video.to_string(),
            &stranger.to_string(),
            UploadJobStatus::Queued,
            None,
            now,
        )
        .await
        .unwrap();
        drop(conn);

        let state = test_state(pool).await;

        // Missing and malformed tickets.
        assert!(matches!(
            open_events(&state, &video.to_string(), None).await,
            Err(SseError::Unauthorized(_))
        ));
        assert!(matches!(
            open_events(&state, &video.to_string(), Some("garbage".to_string())).await,
            Err(SseError::Unauthorized(_))
        ));

        // Valid ticket, foreign upload → Forbidden (owner check).
        let ticket = create_event_ticket(&state.config, owner, &video.to_string()).unwrap();
        assert!(matches!(
            open_events(
                &state,
                &other_video.to_string(),
                Some(ticket.ticket.clone())
            )
            .await,
            Err(SseError::Forbidden(_))
        ));

        // Expired ticket.
        let expired_claims = TicketClaims {
            sub: owner.to_string(),
            scope: SCOPE_UPLOAD_EVENTS.to_string(),
            target_id: video.to_string(),
            iat: (now - 120) as usize,
            exp: (now - 60) as usize,
        };
        let expired = encode(
            &Header::default(),
            &expired_claims,
            &EncodingKey::from_secret(state.config.ticket_secret().as_bytes()),
        )
        .unwrap();
        assert!(matches!(
            open_events(&state, &video.to_string(), Some(expired)).await,
            Err(SseError::Unauthorized(_))
        ));

        // Wrong scope (e.g. a chat ticket).
        let wrong_scope_claims = TicketClaims {
            sub: owner.to_string(),
            scope: "chat".to_string(),
            target_id: video.to_string(),
            iat: now as usize,
            exp: (now + 60) as usize,
        };
        let wrong_scope = encode(
            &Header::default(),
            &wrong_scope_claims,
            &EncodingKey::from_secret(state.config.ticket_secret().as_bytes()),
        )
        .unwrap();
        assert!(matches!(
            open_events(&state, &video.to_string(), Some(wrong_scope)).await,
            Err(SseError::Unauthorized(_))
        ));
    }

    #[sqlx::test(migrations = "./migrations")]
    async fn test_status_and_ticket_endpoints_check_owner(pool: SqlitePool) {
        let owner = Uuid::new_v4();
        let stranger = Uuid::new_v4();
        let video = Uuid::new_v4();
        seed_user(&pool, owner, "Owner").await;
        seed_user(&pool, stranger, "Stranger").await;
        seed_video(&pool, video, owner, "pending").await;

        let now = chrono::Utc::now().timestamp();
        let mut conn = pool.acquire().await.unwrap();
        jobs::insert_job_conn(
            &mut conn,
            &video.to_string(),
            &owner.to_string(),
            UploadJobStatus::Queued,
            None,
            now,
        )
        .await
        .unwrap();
        drop(conn);

        let state = test_state(pool).await;

        let status_response = status(
            Extension(Arc::new(state.clone())),
            AuthedUser(owner),
            Path(video.to_string()),
        )
        .await
        .expect("owner reads status");
        assert_eq!(status_response.0.status, "queued");
        assert_eq!(status_response.0.video_id, video.to_string());
        assert!(status_response.0.error_message.is_none());

        assert!(matches!(
            status(
                Extension(Arc::new(state.clone())),
                AuthedUser(stranger),
                Path(video.to_string())
            )
            .await,
            Err(SseError::NotFound(_))
        ));

        let ticket = event_ticket(
            Extension(Arc::new(state.clone())),
            AuthedUser(owner),
            Path(video.to_string()),
        )
        .await
        .expect("owner gets a ticket");
        assert!(
            ticket.0.ticket.split('.').count() == 3,
            "JWT must have 3 segments"
        );
        assert!(ticket.0.expires_at > now);

        assert!(matches!(
            event_ticket(
                Extension(Arc::new(state.clone())),
                AuthedUser(stranger),
                Path(video.to_string())
            )
            .await,
            Err(SseError::NotFound(_))
        ));
    }
}
