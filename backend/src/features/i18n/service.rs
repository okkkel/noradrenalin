//! Business logic of the i18n feature (wave 4, agent E1).
//!
//! The DB (`translations`) is the runtime master. The JSON catalog is only an
//! authors' source: `import_catalog*` inserts *missing* pairs and never
//! overwrites existing rows — a DB value always beats a catalog value.

use sqlx::SqlitePool;
use std::fs;
use tracing::{debug, info, warn};
use uuid::Uuid;

use crate::core::config::AppState;
use crate::features::i18n::error::I18nError;
use crate::features::i18n::repository::{self, LanguageRow, TranslationRow};
use crate::features::i18n::types::{
    BundleResponse, Catalog, DEFAULT_LIST_LIMIT, LanguageAdminDto, LanguageDto, MAX_LIST_LIMIT,
    MAX_VALUE_CHARS, TranslationItem, TranslationListResponse, TranslationsQuery,
    UpdateLanguageRequest, UpsertTranslationRequest, is_valid_key,
};

impl From<LanguageRow> for LanguageDto {
    fn from(row: LanguageRow) -> Self {
        LanguageDto {
            code: row.code,
            name: row.name,
            is_default: row.is_default,
        }
    }
}

impl From<LanguageRow> for LanguageAdminDto {
    fn from(row: LanguageRow) -> Self {
        LanguageAdminDto {
            code: row.code,
            name: row.name,
            is_active: row.is_active,
            is_default: row.is_default,
        }
    }
}

impl From<TranslationRow> for TranslationItem {
    fn from(row: TranslationRow) -> Self {
        TranslationItem {
            key: row.key,
            language: row.language,
            value: row.value,
            updated_at: row.updated_at,
        }
    }
}

/// Summary of one catalog import run (logged at startup).
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct CatalogImportReport {
    /// Missing pairs inserted by this run.
    pub inserted: u64,
    /// Pairs that already existed — the DB value wins and stays untouched.
    pub skipped_existing: u64,
    /// Pairs whose language is unknown in the `languages` table.
    pub skipped_unknown_languages: u64,
    /// Catalog entries rejected by key/value validation.
    pub skipped_invalid: u64,
}

/// Enforces `users.role = 'admin'` (403 for everyone else).
pub async fn ensure_admin(state: &AppState, user_id: Uuid) -> Result<(), I18nError> {
    let role = repository::user_role(&state.db, &user_id.to_string()).await?;
    match role.as_deref() {
        Some("admin") => Ok(()),
        _ => {
            warn!(user_id = %user_id, "i18n service: non-admin access to admin endpoint denied");
            Err(I18nError::Forbidden)
        }
    }
}

/// Active languages of the public switcher (default first).
pub async fn list_languages(state: &AppState) -> Result<Vec<LanguageDto>, I18nError> {
    let rows = repository::list_active_languages(&state.db).await?;
    Ok(rows.into_iter().map(LanguageDto::from).collect())
}

/// Bundle of one *active* language; unknown/inactive codes answer 404.
pub async fn get_bundle(state: &AppState, code: &str) -> Result<BundleResponse, I18nError> {
    let language = repository::find_language(&state.db, code)
        .await?
        .filter(|language| language.is_active)
        .ok_or_else(|| I18nError::NotFound(format!("Language '{code}' is not available")))?;

    let rows = repository::bundle_rows(&state.db, code).await?;
    let (max_updated, count) = repository::bundle_stats(&state.db, code).await?;
    let translations = rows.into_iter().map(|row| (row.key, row.value)).collect();

    Ok(BundleResponse {
        language: language.code,
        version: bundle_version(max_updated, count),
        translations,
    })
}

/// Cheap content version: `MAX(updated_at)` + key count (see wave-4 plan).
fn bundle_version(max_updated_at: i64, count: i64) -> String {
    format!("{max_updated_at}-{count}")
}

/// Admin translation list (language filter, substring search, limit).
pub async fn list_translations(
    state: &AppState,
    user_id: Uuid,
    query: TranslationsQuery,
) -> Result<TranslationListResponse, I18nError> {
    ensure_admin(state, user_id).await?;

    let limit = query
        .limit
        .unwrap_or(DEFAULT_LIST_LIMIT)
        .clamp(1, MAX_LIST_LIMIT);
    let language = query
        .language
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let pattern = query
        .q
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(like_pattern);

    let total = repository::count_translations(&state.db, language, pattern.as_deref()).await?;
    let rows =
        repository::list_translations(&state.db, language, pattern.as_deref(), limit).await?;

    Ok(TranslationListResponse {
        items: rows.into_iter().map(TranslationItem::from).collect(),
        total,
    })
}

/// Validated upsert of one translation (`PUT /api/i18n/translations`).
pub async fn upsert_translation(
    state: &AppState,
    user_id: Uuid,
    request: UpsertTranslationRequest,
) -> Result<TranslationItem, I18nError> {
    ensure_admin(state, user_id).await?;

    if !is_valid_key(&request.key) {
        return Err(I18nError::BadRequest(
            "Translation key must match [a-z0-9._]{1,120}".to_string(),
        ));
    }
    if request.value.chars().count() > MAX_VALUE_CHARS {
        return Err(I18nError::BadRequest(format!(
            "Translation value must be at most {MAX_VALUE_CHARS} characters"
        )));
    }
    if repository::find_language(&state.db, &request.language)
        .await?
        .is_none()
    {
        return Err(I18nError::BadRequest(format!(
            "Unknown language '{}'",
            request.language
        )));
    }

    let row =
        repository::upsert_translation(&state.db, &request.key, &request.language, &request.value)
            .await?;
    info!(key = %request.key, language = %request.language, "i18n service: translation upserted");
    Ok(row.into())
}

/// Activates/deactivates a language (`PUT /api/i18n/languages/{code}`).
///
/// The default language cannot be deactivated: without it the frontend has no
/// fallback target (the config migration seeds `en` as default).
pub async fn set_language_active(
    state: &AppState,
    user_id: Uuid,
    code: &str,
    request: UpdateLanguageRequest,
) -> Result<LanguageAdminDto, I18nError> {
    ensure_admin(state, user_id).await?;

    let language = repository::find_language(&state.db, code)
        .await?
        .ok_or_else(|| I18nError::NotFound(format!("Language '{code}' does not exist")))?;
    if !request.is_active && language.is_default {
        return Err(I18nError::BadRequest(
            "The default language cannot be deactivated".to_string(),
        ));
    }

    let updated = repository::set_language_active(&state.db, code, request.is_active)
        .await?
        .ok_or_else(|| I18nError::NotFound(format!("Language '{code}' does not exist")))?;
    info!(code = %code, is_active = request.is_active, "i18n service: language activation updated");
    Ok(updated.into())
}

/// Imports an already parsed catalog: only *missing* pairs are inserted.
///
/// Idempotent by construction (`INSERT OR IGNORE`): re-runs insert nothing,
/// and an existing DB value is never replaced even when the catalog differs.
pub async fn import_catalog(
    pool: &SqlitePool,
    catalog: &Catalog,
) -> Result<CatalogImportReport, I18nError> {
    let known_languages = repository::list_language_codes(pool).await?;
    let mut report = CatalogImportReport::default();

    for (key, entries) in catalog {
        if !is_valid_key(key) {
            warn!(key = %key, "i18n catalog: skipping invalid key");
            report.skipped_invalid += 1;
            continue;
        }
        for (language, value) in entries {
            if value.chars().count() > MAX_VALUE_CHARS {
                warn!(key = %key, language = %language, "i18n catalog: skipping oversized value");
                report.skipped_invalid += 1;
                continue;
            }
            if !known_languages.contains(language) {
                debug!(
                    key = %key,
                    language = %language,
                    "i18n catalog: skipping pair with unknown language"
                );
                report.skipped_unknown_languages += 1;
                continue;
            }
            if repository::insert_translation_if_missing(pool, key, language, value).await? {
                report.inserted += 1;
            } else {
                report.skipped_existing += 1;
            }
        }
    }

    Ok(report)
}

/// Reads and imports the configured catalog file (`I18N_CATALOG_PATH`).
///
/// A missing or malformed file is an `Err`; `main.rs` logs it as a warning and
/// keeps starting — the DB alone is a valid runtime state.
pub async fn import_catalog_from_file(state: &AppState) -> Result<CatalogImportReport, I18nError> {
    let path = &state.config.i18n_catalog_path;
    let raw = fs::read_to_string(path)
        .map_err(|err| I18nError::CatalogUnavailable(format!("{} ({err})", path.display())))?;
    let catalog: Catalog = serde_json::from_str(&raw)
        .map_err(|err| I18nError::CatalogUnavailable(format!("{} ({err})", path.display())))?;
    import_catalog(&state.db, &catalog).await
}

/// Builds a `LIKE` pattern with `\` escaping for `%` and `_`.
fn like_pattern(raw: &str) -> String {
    let mut escaped = String::with_capacity(raw.len() + 2);
    escaped.push('%');
    for ch in raw.chars() {
        if matches!(ch, '\\' | '%' | '_') {
            escaped.push('\\');
        }
        escaped.push(ch);
    }
    escaped.push('%');
    escaped
}
