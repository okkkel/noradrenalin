use axum::{
    Extension, Json,
    http::{HeaderMap, HeaderValue, header::SET_COOKIE},
};

use axum_extra::extract::cookie::{Cookie, SameSite};
use std::sync::Arc;

use crate::core::{
    config::{AppState, Config},
    error::{AppError, AuthError},
};
use crate::features::auth::service;
use crate::features::auth::types::{AdminLoginRequest, LoginRequest, TokenResponse};

fn build_refresh_cookie(refresh_token: String, config: &Config) -> Cookie<'static> {
    Cookie::build(("refresh_token", refresh_token))
        .path("/api/auth")
        .http_only(true)
        .secure(config.cookie_secure)
        .same_site(SameSite::Lax)
        .max_age(time::Duration::days(
            config.jwt_refresh_expiration_days as i64,
        ))
        .build()
}

fn token_response(
    access_token: String,
    refresh_token: String,
    config: &Config,
) -> Result<(HeaderMap, Json<TokenResponse>), AppError> {
    let cookie = build_refresh_cookie(refresh_token, config);
    let cookie_header = HeaderValue::from_str(&cookie.to_string()).map_err(|err| {
        AppError::Internal(anyhow::anyhow!("invalid refresh cookie header: {err}"))
    })?;

    let mut response_headers = HeaderMap::new();
    response_headers.insert(SET_COOKIE, cookie_header);
    Ok((
        response_headers,
        Json(TokenResponse {
            access_token,
            token_type: "Bearer",
        }),
    ))
}

#[utoipa::path(
    post,
    path = "/api/auth/google",
    request_body = LoginRequest,
    responses(
        (status = 200, description = "Google authentication succeeded", body = TokenResponse),
        (status = 401, description = "The Google ID token is invalid or expired")
    ),
    tag = "auth"
)]
pub async fn google_login(
    Extension(state): Extension<Arc<AppState>>,
    Json(payload): Json<LoginRequest>,
) -> Result<(HeaderMap, Json<TokenResponse>), AppError> {
    let user = service::authenticate_google_user(&state, &state.db, &payload.id_token).await?;

    let (access_token, refresh_token) = service::issue_session_tokens(&state, &user).await?;

    token_response(access_token, refresh_token, &state.config)
}

#[utoipa::path(
    post,
    path = "/api/auth/admin/login",
    request_body = AdminLoginRequest,
    responses(
        (status = 200, description = "Admin authentication succeeded", body = TokenResponse),
        (status = 401, description = "Invalid email or password"),
        (status = 404, description = "Admin password login is disabled (ADMIN_LOGIN_ENABLED not set)")
    ),
    tag = "auth"
)]
pub async fn admin_login(
    Extension(state): Extension<Arc<AppState>>,
    Json(payload): Json<AdminLoginRequest>,
) -> Result<(HeaderMap, Json<TokenResponse>), AppError> {
    // Spec deviation guard (F12-1): password login is opt-in via env flag and
    // hidden as 404 when disabled so the endpoint is not advertised.
    if !state.config.admin_login_enabled {
        return Err(AppError::NotFound(
            "Admin password login is disabled".to_string(),
        ));
    }

    let user = service::authenticate_admin_user(&state, &payload.email, &payload.password).await?;

    let (access_token, refresh_token) = service::issue_session_tokens(&state, &user).await?;

    token_response(access_token, refresh_token, &state.config)
}

#[utoipa::path(
    post,
    path = "/api/auth/refresh",
    responses(
        (status = 200, description = "Token refreshed successfully", body = TokenResponse),
        (status = 401, description = "Invalid or revoked refresh token")
    ),
    tag = "auth"
)]
pub async fn refresh_token(
    Extension(state): Extension<Arc<AppState>>,
    headers: HeaderMap,
) -> Result<(HeaderMap, Json<TokenResponse>), AppError> {
    let old_refresh_token =
        extract_refresh_token_from_headers(&headers).ok_or(AuthError::InvalidRefreshToken)?;

    let tokens = service::refresh_tokens(&state, &old_refresh_token).await?;
    token_response(tokens.access_token, tokens.refresh_token, &state.config)
}

#[utoipa::path(
    post,
    path = "/api/auth/logout",
    responses(
        (status = 204, description = "Logged out; refresh cookie cleared")
    ),
    tag = "auth"
)]
pub async fn logout(
    Extension(state): Extension<Arc<AppState>>,
    headers: HeaderMap,
) -> Result<(HeaderMap, axum::http::StatusCode), AppError> {
    // Revoke the refresh token if one is present (best effort; never fail logout).
    if let Some(old_refresh_token) = extract_refresh_token_from_headers(&headers) {
        let old_token_hash = crate::core::security::hash_token(&old_refresh_token);
        service::revoke_refresh_token(&state, &old_token_hash).await;
    }

    // Clear the refresh cookie.
    let mut cookie = Cookie::build(("refresh_token", ""))
        .path("/api/auth")
        .http_only(true)
        .secure(state.config.cookie_secure)
        .same_site(SameSite::Lax)
        .max_age(time::Duration::seconds(0))
        .build();
    cookie.make_removal();

    let cookie_header = HeaderValue::from_str(&cookie.to_string()).map_err(|err| {
        AppError::Internal(anyhow::anyhow!("invalid refresh cookie header: {err}"))
    })?;

    let mut response_headers = HeaderMap::new();
    response_headers.insert(SET_COOKIE, cookie_header);

    Ok((response_headers, axum::http::StatusCode::NO_CONTENT))
}

fn extract_refresh_token_from_headers(headers: &HeaderMap) -> Option<String> {
    headers
        .get(axum::http::header::COOKIE)?
        .to_str()
        .ok()?
        .split(';')
        .find_map(|cookie| {
            let mut parts = cookie.trim().splitn(2, '=');
            let name = parts.next()?;
            let value = parts.next()?;
            if name == "refresh_token" {
                Some(value.to_string())
            } else {
                None
            }
        })
}
