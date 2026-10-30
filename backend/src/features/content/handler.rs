use axum::{Extension, Json, extract::Query};
use uuid::Uuid;

use crate::core::config::AppState;

use std::sync::Arc;

use crate::core::error::AppError;
use crate::features::content::service;
use crate::features::content::types::{
    DiscoverSearchQuery, FeedQuery, FeedResponse, FeedVideo, TrendsQuery, TrendsResponse,
};

#[utoipa::path(
    get,
    path = "/api/feed",
    params(FeedQuery),
    responses(
        (status = 200, description = "Feed video batch loaded successfully", body = FeedResponse)
    ),
    security(("bearer_auth" = [])),
    tag = "content"
)]
#[tracing::instrument(skip(state))]
pub async fn feed(
    Extension(state): Extension<Arc<AppState>>,
    Extension(viewer_id): Extension<Uuid>,
    Query(query): Query<FeedQuery>,
) -> Result<Json<FeedResponse>, AppError> {
    let response =
        service::get_feed(&state.db, &state.config, &viewer_id.to_string(), query).await?;
    Ok(Json(response))
}

#[utoipa::path(
    get,
    path = "/api/feed/discover",
    responses(
        (status = 200, description = "Discover videos loaded successfully", body = Vec<FeedVideo>)
    ),
    security(("bearer_auth" = [])),
    tag = "content"
)]
#[tracing::instrument(skip(state))]
pub async fn discover(
    Extension(state): Extension<Arc<AppState>>,
    Extension(viewer_id): Extension<Uuid>,
) -> Result<Json<Vec<FeedVideo>>, AppError> {
    let response = service::get_discover(&state.db, &state.config, &viewer_id.to_string()).await?;
    Ok(Json(response))
}

#[utoipa::path(
    get,
    path = "/api/feed/discover/search",
    params(DiscoverSearchQuery),
    responses(
        (status = 200, description = "Matching videos loaded successfully", body = FeedResponse)
    ),
    security(("bearer_auth" = [])),
    tag = "content"
)]
#[tracing::instrument(skip(state))]
pub async fn search_videos(
    Extension(state): Extension<Arc<AppState>>,
    Extension(viewer_id): Extension<Uuid>,
    Query(query): Query<DiscoverSearchQuery>,
) -> Result<Json<FeedResponse>, AppError> {
    let response =
        service::search_videos(&state.db, &state.config, &viewer_id.to_string(), query).await?;
    Ok(Json(response))
}

#[utoipa::path(
    get,
    path = "/api/feed/discover/trends",
    params(TrendsQuery),
    responses(
        (status = 200, description = "Trending tags loaded successfully", body = TrendsResponse)
    ),
    security(("bearer_auth" = [])),
    tag = "content"
)]
#[tracing::instrument(skip(state))]
pub async fn trends(
    Extension(state): Extension<Arc<AppState>>,
    Query(query): Query<TrendsQuery>,
) -> Result<Json<TrendsResponse>, AppError> {
    let response = service::get_trends(&state.db, query).await?;
    Ok(Json(response))
}
