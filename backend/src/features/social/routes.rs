use crate::core::config::AppState;
use crate::features::social::handler;
use axum::{
    Router,
    routing::{get, post},
};

/// Social routes (follows, friends, user search) — mounted under `/api`.
pub fn router() -> Router<AppState> {
    Router::new()
        .route(
            "/users/{id}/follow",
            post(handler::follow_user).delete(handler::unfollow_user),
        )
        .route("/users/{id}/followers", get(handler::list_followers))
        .route("/users/{id}/following", get(handler::list_following))
        // Top-5 private accounts: incoming follow requests + decisions.
        // Static `me` segments win over `{id}` (matchit priority) — same
        // pattern as `/users/{id}/...` vs the users router's `/me`.
        .route(
            "/users/me/follow-requests",
            get(handler::list_follow_requests),
        )
        .route(
            "/users/me/follow-requests/{id}/accept",
            post(handler::accept_follow_request),
        )
        .route(
            "/users/me/follow-requests/{id}/decline",
            post(handler::decline_follow_request),
        )
        .route("/users/search", get(handler::search_users))
        .route("/friends", get(handler::list_friends))
        .route(
            "/friends/requests",
            get(handler::list_friend_requests).post(handler::send_friend_request),
        )
        .route(
            "/friends/requests/{id}/accept",
            post(handler::accept_friend_request),
        )
        .route(
            "/friends/requests/{id}/decline",
            post(handler::decline_friend_request),
        )
}
