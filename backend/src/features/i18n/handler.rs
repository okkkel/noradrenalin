//! HTTP handlers of the i18n feature (wave 4, agent E1).

use axum::{
    Extension, Json,
    extract::{Path, Query},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
};
use uuid::Uuid;

use crate::core::config::AppState;

use std::sync::Arc;

use crate::features::i18n::error::I18nError;
use crate::features::i18n::service;
use crate::features::i18n::types::{
    BundleResponse, LanguageAdminDto, LanguageDto, TranslationItem, TranslationListResponse,
    TranslationsQuery, UpdateLanguageRequest, UpsertTranslationRequest,
};

/// Bundles may be cached for five minutes; the ETag busts on version changes.
const CACHE_CONTROL_VALUE: &str = "public, max-age=300";

/// `GET /api/i18n/languages` — active languages, default first.
#[utoipa::path(
    get,
    path = "/api/i18n/languages",
    responses(
        (status = 200, description = "Active languages", body = [LanguageDto])
    ),
    tag = "i18n"
)]
pub async fn languages(
    Extension(state): Extension<Arc<AppState>>,
) -> Result<Json<Vec<LanguageDto>>, I18nError> {
    Ok(Json(service::list_languages(&state).await?))
}

/// `GET /api/i18n/bundle/{code}` — translation bundle with ETag + cache headers.
///
/// Unknown or inactive languages answer 404. `If-None-Match` matching the
/// current version answers 304.
#[utoipa::path(
    get,
    path = "/api/i18n/bundle/{code}",
    params(
        ("code" = String, Path, description = "BCP-47 language code (e.g. 'de')")
    ),
    responses(
        (status = 200, description = "Translation bundle", body = BundleResponse),
        (status = 304, description = "Not modified (If-None-Match matched)"),
        (status = 404, description = "Unknown or inactive language")
    ),
    tag = "i18n"
)]
pub async fn bundle(
    Extension(state): Extension<Arc<AppState>>,
    Path(code): Path<String>,
    headers: HeaderMap,
) -> Result<Response, I18nError> {
    let bundle = service::get_bundle(&state, &code).await?;
    let etag = format!("\"{}\"", bundle.version);

    if request_matches_etag(&headers, &etag) {
        let mut response = StatusCode::NOT_MODIFIED.into_response();
        set_cache_headers(response.headers_mut(), &etag);
        return Ok(response);
    }

    let mut response = Json(bundle).into_response();
    set_cache_headers(response.headers_mut(), &etag);
    Ok(response)
}

/// `GET /api/i18n/translations` — admin list with optional filters.
#[utoipa::path(
    get,
    path = "/api/i18n/translations",
    params(
        ("language" = Option<String>, Query, description = "Exact language filter"),
        ("q" = Option<String>, Query, description = "Substring search in key and value"),
        ("limit" = Option<i64>, Query, description = "Page size (default 100, max 500)")
    ),
    responses(
        (status = 200, description = "Filtered translations", body = TranslationListResponse),
        (status = 403, description = "Admin role required")
    ),
    security(
        ("bearer_auth" = [])
    ),
    tag = "i18n"
)]
pub async fn list_translations(
    Extension(state): Extension<Arc<AppState>>,
    Extension(user_id): Extension<Uuid>,
    Query(query): Query<TranslationsQuery>,
) -> Result<Json<TranslationListResponse>, I18nError> {
    Ok(Json(
        service::list_translations(&state, user_id, query).await?,
    ))
}

/// `PUT /api/i18n/translations` — validated upsert (admin).
#[utoipa::path(
    put,
    path = "/api/i18n/translations",
    request_body = UpsertTranslationRequest,
    responses(
        (status = 200, description = "Translation upserted", body = TranslationItem),
        (status = 400, description = "Validation failed (key/language/value)"),
        (status = 403, description = "Admin role required")
    ),
    security(
        ("bearer_auth" = [])
    ),
    tag = "i18n"
)]
pub async fn upsert_translation(
    Extension(state): Extension<Arc<AppState>>,
    Extension(user_id): Extension<Uuid>,
    Json(request): Json<UpsertTranslationRequest>,
) -> Result<Json<TranslationItem>, I18nError> {
    Ok(Json(
        service::upsert_translation(&state, user_id, request).await?,
    ))
}

/// `PUT /api/i18n/languages/{code}` — activate/deactivate (admin).
#[utoipa::path(
    put,
    path = "/api/i18n/languages/{code}",
    params(
        ("code" = String, Path, description = "BCP-47 language code (e.g. 'fr')")
    ),
    request_body = UpdateLanguageRequest,
    responses(
        (status = 200, description = "Language updated", body = LanguageAdminDto),
        (status = 400, description = "Default language cannot be deactivated"),
        (status = 403, description = "Admin role required"),
        (status = 404, description = "Unknown language")
    ),
    security(
        ("bearer_auth" = [])
    ),
    tag = "i18n"
)]
pub async fn update_language(
    Extension(state): Extension<Arc<AppState>>,
    Extension(user_id): Extension<Uuid>,
    Path(code): Path<String>,
    Json(request): Json<UpdateLanguageRequest>,
) -> Result<Json<LanguageAdminDto>, I18nError> {
    Ok(Json(
        service::set_language_active(&state, user_id, &code, request).await?,
    ))
}

/// Checks `If-None-Match` against the bundle ETag (weak prefix tolerated).
fn request_matches_etag(headers: &HeaderMap, etag: &str) -> bool {
    let Some(value) = headers.get(header::IF_NONE_MATCH) else {
        return false;
    };
    let Ok(value) = value.to_str() else {
        return false;
    };
    value.split(',').any(|candidate| {
        let candidate = candidate.trim();
        candidate == etag || candidate == "*" || candidate.strip_prefix("W/") == Some(etag)
    })
}

/// Adds `ETag` + `Cache-Control` to a response.
fn set_cache_headers(headers: &mut HeaderMap, etag: &str) {
    if let Ok(value) = etag.parse() {
        headers.insert(header::ETAG, value);
    }
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static(CACHE_CONTROL_VALUE),
    );
}
