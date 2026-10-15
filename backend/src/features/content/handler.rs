use axum::{
    Json,
    extract::{Query, State},
};

use crate::core::config::AppState;
use crate::core::error::AppError;
use crate::features::content::service;
use crate::features::content::types::{FeedQuery, FeedResponse, FeedVideo};

#[utoipa::path(
    get,
    path = "/api/feed",
    params(FeedQuery),
    responses(
        (status = 200, description = "Feed video batch loaded successfully", body = FeedResponse)
    ),
    tag = "content"
)]
#[tracing::instrument(skip(state))]
pub async fn feed(
    State(state): State<AppState>,
    Query(query): Query<FeedQuery>,
) -> Result<Json<FeedResponse>, AppError> {
    let response = service::get_feed(&state.db, query).await?;
    Ok(Json(response))
}

#[utoipa::path(
    get,
    path = "/api/feed/discover",
    responses(
        (status = 200, description = "Discover videos loaded successfully", body = Vec<FeedVideo>)
    ),
    tag = "content"
)]
#[tracing::instrument(skip(state))]
pub async fn discover(State(state): State<AppState>) -> Result<Json<Vec<FeedVideo>>, AppError> {
    let response = service::get_discover(&state.db).await?;
    Ok(Json(response))
}
