//! Database access of the i18n feature (wave 4, agent E1).
//!
//! The `translations` table is the runtime source of truth; the JSON catalog
//! is only seeded through `insert_translation_if_missing` (never overwrites).

use sqlx::{QueryBuilder, Sqlite, SqlitePool};
use std::collections::HashSet;

/// Row projection of `languages`.
#[derive(Debug, Clone)]
pub struct LanguageRow {
    pub code: String,
    pub name: String,
    pub is_active: bool,
    pub is_default: bool,
}

/// Row projection of `translations`.
#[derive(Debug, Clone, sqlx::FromRow)]
pub struct TranslationRow {
    pub key: String,
    pub language: String,
    pub value: String,
    pub updated_at: i64,
}

/// All active languages, default first (public switcher order).
pub async fn list_active_languages(pool: &SqlitePool) -> Result<Vec<LanguageRow>, sqlx::Error> {
    sqlx::query_as!(
        LanguageRow,
        r#"
        SELECT
            code,
            name,
            is_active AS "is_active: bool",
            is_default AS "is_default: bool"
        FROM languages
        WHERE is_active = 1
        ORDER BY is_default DESC, code ASC
        "#,
    )
    .fetch_all(pool)
    .await
}

/// Looks up one language regardless of its activation state.
pub async fn find_language(
    pool: &SqlitePool,
    code: &str,
) -> Result<Option<LanguageRow>, sqlx::Error> {
    sqlx::query_as!(
        LanguageRow,
        r#"
        SELECT
            code,
            name,
            is_active AS "is_active: bool",
            is_default AS "is_default: bool"
        FROM languages
        WHERE code = ?
        "#,
        code
    )
    .fetch_optional(pool)
    .await
}

/// All `(key, value)` pairs of one language, ordered for a deterministic bundle.
pub async fn bundle_rows(
    pool: &SqlitePool,
    language: &str,
) -> Result<Vec<TranslationRow>, sqlx::Error> {
    sqlx::query_as!(
        TranslationRow,
        r#"
        SELECT key, language, value, updated_at
        FROM translations
        WHERE language = ?
        ORDER BY key ASC
        "#,
        language
    )
    .fetch_all(pool)
    .await
}

/// `(max_updated_at, key_count)` of one language — basis of the bundle version.
pub async fn bundle_stats(pool: &SqlitePool, language: &str) -> Result<(i64, i64), sqlx::Error> {
    let row = sqlx::query!(
        r#"
        SELECT
            COUNT(*) AS "count: i64",
            COALESCE(MAX(updated_at), 0) AS "max_updated: i64"
        FROM translations
        WHERE language = ?
        "#,
        language
    )
    .fetch_one(pool)
    .await?;
    Ok((row.max_updated, row.count))
}

/// Number of translations matching the admin filter.
pub async fn count_translations(
    pool: &SqlitePool,
    language: Option<&str>,
    pattern: Option<&str>,
) -> Result<i64, sqlx::Error> {
    let mut builder: QueryBuilder<Sqlite> =
        QueryBuilder::new("SELECT COUNT(*) FROM translations WHERE 1 = 1");
    if let Some(language) = language {
        builder.push(" AND language = ").push_bind(language);
    }
    if let Some(pattern) = pattern {
        builder
            .push(" AND (key LIKE ")
            .push_bind(pattern)
            .push(" ESCAPE '\\' OR value LIKE ")
            .push_bind(pattern)
            .push(" ESCAPE '\\')");
    }
    builder.build_query_scalar::<i64>().fetch_one(pool).await
}

/// Admin list of translations (filtered, ordered, limited).
pub async fn list_translations(
    pool: &SqlitePool,
    language: Option<&str>,
    pattern: Option<&str>,
    limit: i64,
) -> Result<Vec<TranslationRow>, sqlx::Error> {
    let mut builder: QueryBuilder<Sqlite> =
        QueryBuilder::new("SELECT key, language, value, updated_at FROM translations WHERE 1 = 1");
    if let Some(language) = language {
        builder.push(" AND language = ").push_bind(language);
    }
    if let Some(pattern) = pattern {
        builder
            .push(" AND (key LIKE ")
            .push_bind(pattern)
            .push(" ESCAPE '\\' OR value LIKE ")
            .push_bind(pattern)
            .push(" ESCAPE '\\')");
    }
    builder
        .push(" ORDER BY key ASC, language ASC LIMIT ")
        .push_bind(limit);
    builder
        .build_query_as::<TranslationRow>()
        .fetch_all(pool)
        .await
}

/// Upsert of one translation; `updated_at` moves to the current unix seconds.
pub async fn upsert_translation(
    pool: &SqlitePool,
    key: &str,
    language: &str,
    value: &str,
) -> Result<TranslationRow, sqlx::Error> {
    sqlx::query!(
        r#"
        INSERT INTO translations (key, language, value, updated_at)
        VALUES (?, ?, ?, CAST(strftime('%s', 'now') AS INTEGER))
        ON CONFLICT(key, language) DO UPDATE SET
            value = excluded.value,
            updated_at = excluded.updated_at
        "#,
        key,
        language,
        value
    )
    .execute(pool)
    .await?;

    sqlx::query_as!(
        TranslationRow,
        r#"
        SELECT key, language, value, updated_at
        FROM translations
        WHERE key = ? AND language = ?
        "#,
        key,
        language
    )
    .fetch_one(pool)
    .await
}

/// Activates/deactivates a language and returns its fresh row.
pub async fn set_language_active(
    pool: &SqlitePool,
    code: &str,
    is_active: bool,
) -> Result<Option<LanguageRow>, sqlx::Error> {
    sqlx::query!(
        "UPDATE languages SET is_active = ? WHERE code = ?",
        is_active,
        code
    )
    .execute(pool)
    .await?;

    find_language(pool, code).await
}

/// Role of a user (`None` when the user does not exist).
pub async fn user_role(pool: &SqlitePool, user_id: &str) -> Result<Option<String>, sqlx::Error> {
    sqlx::query_scalar!("SELECT role FROM users WHERE id = ?", user_id)
        .fetch_optional(pool)
        .await
}

/// All known language codes (for the catalog import filter).
pub async fn list_language_codes(pool: &SqlitePool) -> Result<HashSet<String>, sqlx::Error> {
    let codes = sqlx::query_scalar!("SELECT code FROM languages")
        .fetch_all(pool)
        .await?;
    Ok(codes.into_iter().collect())
}

/// Inserts a catalog pair only when it is missing (`INSERT OR IGNORE`).
///
/// Returns `true` when a row was inserted, `false` when the existing DB value
/// won (or the pair already existed).
pub async fn insert_translation_if_missing(
    pool: &SqlitePool,
    key: &str,
    language: &str,
    value: &str,
) -> Result<bool, sqlx::Error> {
    let result = sqlx::query!(
        r#"
        INSERT OR IGNORE INTO translations (key, language, value, updated_at)
        VALUES (?, ?, ?, CAST(strftime('%s', 'now') AS INTEGER))
        "#,
        key,
        language,
        value
    )
    .execute(pool)
    .await?;
    Ok(result.rows_affected() > 0)
}
