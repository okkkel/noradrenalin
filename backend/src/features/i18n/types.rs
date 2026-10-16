//! DTOs and validation helpers of the i18n feature (wave 4, agent E1).

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use utoipa::ToSchema;

/// Public language entry (`GET /api/i18n/languages`).
#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct LanguageDto {
    pub code: String,
    pub name: String,
    pub is_default: bool,
}

/// Admin language entry incl. activation state (`PUT /api/i18n/languages/{code}`).
#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct LanguageAdminDto {
    pub code: String,
    pub name: String,
    pub is_active: bool,
    pub is_default: bool,
}

/// `GET /api/i18n/bundle/{code}` — everything the frontend needs for one language.
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct BundleResponse {
    pub language: String,
    /// Cheap content version (`MAX(updated_at)` + key count) for cache busting.
    pub version: String,
    pub translations: BTreeMap<String, String>,
}

/// One translation row for the admin list / upsert response.
#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct TranslationItem {
    pub key: String,
    pub language: String,
    pub value: String,
    pub updated_at: i64,
}

/// `GET /api/i18n/translations` list envelope (admin only).
#[derive(Debug, Clone, Serialize, ToSchema)]
pub struct TranslationListResponse {
    pub items: Vec<TranslationItem>,
    pub total: i64,
}

/// Query of the admin translation list; all filters are optional.
#[derive(Debug, Deserialize)]
pub struct TranslationsQuery {
    pub language: Option<String>,
    pub q: Option<String>,
    pub limit: Option<i64>,
}

/// Body of `PUT /api/i18n/translations` (upsert).
#[derive(Debug, Deserialize, ToSchema)]
pub struct UpsertTranslationRequest {
    pub key: String,
    pub language: String,
    pub value: String,
}

/// Body of `PUT /api/i18n/languages/{code}`.
#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct UpdateLanguageRequest {
    pub is_active: bool,
}

/// Authors' catalog: `{ key: { language: value } }` (only `en` + `de` today).
///
/// `BTreeMap` keeps import logs and iteration deterministic.
pub type Catalog = BTreeMap<String, BTreeMap<String, String>>;

/// Key shape `[a-z0-9._]{1,120}` (dotted namespaces, e.g. `nav.for_you`).
pub const MAX_KEY_CHARS: usize = 120;
/// Longest accepted translation value.
pub const MAX_VALUE_CHARS: usize = 2000;
/// Default page size of the admin translation list.
pub const DEFAULT_LIST_LIMIT: i64 = 100;
/// Hard cap of the admin translation list page size.
pub const MAX_LIST_LIMIT: i64 = 500;

/// Validates a translation key against `[a-z0-9._]{1,120}`.
pub fn is_valid_key(key: &str) -> bool {
    let length = key.chars().count();
    length >= 1
        && length <= MAX_KEY_CHARS
        && key
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '.' || c == '_')
}
