//! Backend tests for the wave-4 i18n feature (agent E1).
//!
//! Covers the public bundle API (ETag/cache headers, 404 for unknown or
//! inactive languages), the admin guard, upsert validation, language
//! activation including the default-language guard, and the catalog import
//! (idempotent, never overwrites DB values). Everything runs against a fully
//! migrated in-memory SQLite database (helpers from `interactions::tests`).

use std::collections::BTreeMap;
use std::path::PathBuf;

use axum::Extension;
use axum::body::Body;
use axum::http::{Request, StatusCode, header};
use tower::ServiceExt;
use uuid::Uuid;

use crate::features::i18n::error::I18nError;
use crate::features::i18n::service;
use crate::features::i18n::types::{
    Catalog, TranslationsQuery, UpdateLanguageRequest, UpsertTranslationRequest,
};
use crate::features::interactions::tests::{seed_user, test_env};

/// Inserts a translation with a fixed `updated_at` for deterministic versions.
async fn seed_translation(pool: &sqlx::SqlitePool, key: &str, language: &str, value: &str) {
    sqlx::query(
        "INSERT INTO translations (key, language, value, updated_at) VALUES (?, ?, ?, 1000)",
    )
    .bind(key)
    .bind(language)
    .bind(value)
    .execute(pool)
    .await
    .expect("seed translation");
}

/// Promotes a seeded user to the admin role.
async fn make_admin(pool: &sqlx::SqlitePool, user_id: &str) {
    sqlx::query("UPDATE users SET role = 'admin' WHERE id = ?")
        .bind(user_id)
        .execute(pool)
        .await
        .expect("promote user to admin");
}

/// Seeds an admin user and returns its id.
async fn seed_admin(pool: &sqlx::SqlitePool) -> Uuid {
    let user = seed_user(pool, None).await;
    make_admin(pool, &user).await;
    Uuid::parse_str(&user).expect("uuid")
}

fn public_app(state: crate::core::config::AppState) -> axum::Router {
    crate::features::i18n::public_router().layer(axum::Extension(std::sync::Arc::new(state)))
}

fn admin_app(state: crate::core::config::AppState, user_id: Uuid) -> axum::Router {
    crate::features::i18n::admin_router()
        .layer(Extension(user_id))
        .layer(axum::Extension(std::sync::Arc::new(state)))
}

fn get(uri: &str) -> Request<Body> {
    Request::builder().uri(uri).body(Body::empty()).unwrap()
}

fn json_request(method: &str, uri: &str, body: serde_json::Value) -> Request<Body> {
    Request::builder()
        .method(method)
        .uri(uri)
        .header("content-type", "application/json")
        .body(Body::from(body.to_string()))
        .unwrap()
}

async fn body_json(response: axum::response::Response) -> serde_json::Value {
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("read body");
    serde_json::from_slice(&bytes).expect("body is JSON")
}

fn upsert(key: &str, language: &str, value: &str) -> UpsertTranslationRequest {
    UpsertTranslationRequest {
        key: key.to_string(),
        language: language.to_string(),
        value: value.to_string(),
    }
}

#[tokio::test]
async fn bundle_serves_translations_with_etag_and_cache_headers() {
    let (state, pool) = test_env().await;
    seed_translation(&pool, "nav.for_you", "de", "Für dich").await;
    seed_translation(&pool, "nav.discover", "de", "Entdecken").await;

    let app = public_app(state);
    let response = app
        .clone()
        .oneshot(get("/bundle/de"))
        .await
        .expect("router responds");

    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(
        response.headers().get(header::CACHE_CONTROL).unwrap(),
        "public, max-age=300"
    );
    let etag = response
        .headers()
        .get(header::ETAG)
        .and_then(|value| value.to_str().ok())
        .expect("ETag header")
        .to_string();
    assert_eq!(etag, "\"1000-2\"");

    let bundle = body_json(response).await;
    assert_eq!(bundle["language"], "de");
    assert_eq!(bundle["version"], "1000-2");
    assert_eq!(bundle["translations"]["nav.for_you"], "Für dich");
    assert_eq!(bundle["translations"]["nav.discover"], "Entdecken");

    // Matching If-None-Match answers 304 (still with ETag + Cache-Control).
    let request = Request::builder()
        .uri("/bundle/de")
        .header(header::IF_NONE_MATCH, etag)
        .body(Body::empty())
        .unwrap();
    let response = app.clone().oneshot(request).await.expect("router responds");
    assert_eq!(response.status(), StatusCode::NOT_MODIFIED);
    assert!(response.headers().get(header::ETAG).is_some());
}

#[tokio::test]
async fn bundle_unknown_or_inactive_language_is_404() {
    let (state, pool) = test_env().await;
    seed_translation(&pool, "nav.for_you", "de", "Für dich").await;

    let app = public_app(state.clone());
    let response = app
        .clone()
        .oneshot(get("/bundle/fr"))
        .await
        .expect("router responds");
    assert_eq!(response.status(), StatusCode::NOT_FOUND);

    // Deactivate 'de' via SQL and expect 404 for its bundle.
    sqlx::query("UPDATE languages SET is_active = 0 WHERE code = 'de'")
        .execute(&pool)
        .await
        .expect("deactivate de");
    let response = app
        .oneshot(get("/bundle/de"))
        .await
        .expect("router responds");
    assert_eq!(response.status(), StatusCode::NOT_FOUND);

    // Service level mirrors the HTTP behaviour.
    assert!(matches!(
        service::get_bundle(&state, "de").await,
        Err(I18nError::NotFound(_))
    ));
}

#[tokio::test]
async fn languages_list_only_active_with_default_first() {
    let (state, pool) = test_env().await;
    sqlx::query(
        "INSERT INTO languages (code, name, is_active, is_default, created_at)
         VALUES ('fr', 'Français', 1, 0, 1000)",
    )
    .execute(&pool)
    .await
    .expect("seed french");

    let app = public_app(state);
    let response = app
        .clone()
        .oneshot(get("/languages"))
        .await
        .expect("router responds");
    assert_eq!(response.status(), StatusCode::OK);

    let languages = body_json(response).await;
    let codes: Vec<&str> = languages
        .as_array()
        .expect("array")
        .iter()
        .map(|entry| entry["code"].as_str().unwrap())
        .collect();
    assert_eq!(codes, vec!["en", "de", "fr"], "default first, then by code");
    assert_eq!(languages[0]["isDefault"], true);
    assert_eq!(languages[0]["name"], "English");

    // Inactive languages disappear from the public list.
    sqlx::query("UPDATE languages SET is_active = 0 WHERE code = 'de'")
        .execute(&pool)
        .await
        .expect("deactivate de");
    let response = app
        .oneshot(get("/languages"))
        .await
        .expect("router responds");
    let languages = body_json(response).await;
    let codes: Vec<&str> = languages
        .as_array()
        .expect("array")
        .iter()
        .map(|entry| entry["code"].as_str().unwrap())
        .collect();
    assert_eq!(codes, vec!["en", "fr"]);
}

#[tokio::test]
async fn admin_guard_rejects_non_admins_with_403() {
    let (state, pool) = test_env().await;
    let user = seed_user(&pool, None).await;
    let user_id = Uuid::parse_str(&user).expect("uuid");

    assert!(
        matches!(
            service::ensure_admin(&state, user_id).await,
            Err(I18nError::Forbidden)
        ),
        "plain users must not pass the admin guard"
    );

    let app = admin_app(state.clone(), user_id);
    let response = app
        .clone()
        .oneshot(json_request(
            "PUT",
            "/translations",
            serde_json::json!({ "key": "nav.for_you", "language": "de", "value": "X" }),
        ))
        .await
        .expect("router responds");
    assert_eq!(response.status(), StatusCode::FORBIDDEN);

    let response = app
        .clone()
        .oneshot(get("/translations?language=de"))
        .await
        .expect("router responds");
    assert_eq!(response.status(), StatusCode::FORBIDDEN);

    // After the role flip the same token/user passes.
    make_admin(&pool, &user).await;
    assert!(service::ensure_admin(&state, user_id).await.is_ok());

    let response = app
        .oneshot(json_request(
            "PUT",
            "/translations",
            serde_json::json!({ "key": "nav.for_you", "language": "de", "value": "Für dich" }),
        ))
        .await
        .expect("router responds");
    assert_eq!(response.status(), StatusCode::OK);
    let item = body_json(response).await;
    assert_eq!(item["key"], "nav.for_you");
    assert_eq!(item["language"], "de");
    assert_eq!(item["value"], "Für dich");
}

#[tokio::test]
async fn upsert_validates_key_language_and_value() {
    let (state, pool) = test_env().await;
    let admin = seed_admin(&pool).await;

    let bad_keys = ["Nav.ForYou", "nav for you", "nav/for_you", ""];
    for key in bad_keys {
        assert!(
            matches!(
                service::upsert_translation(&state, admin, upsert(key, "de", "x")).await,
                Err(I18nError::BadRequest(_))
            ),
            "key '{key}' must be rejected"
        );
    }
    let long_key = "a".repeat(121);
    assert!(matches!(
        service::upsert_translation(&state, admin, upsert(&long_key, "de", "x")).await,
        Err(I18nError::BadRequest(_))
    ));

    assert!(
        matches!(
            service::upsert_translation(&state, admin, upsert("nav.for_you", "xx", "x")).await,
            Err(I18nError::BadRequest(_))
        ),
        "unknown language must be rejected"
    );

    let oversized = "x".repeat(2001);
    assert!(matches!(
        service::upsert_translation(&state, admin, upsert("nav.for_you", "de", &oversized)).await,
        Err(I18nError::BadRequest(_))
    ));

    // Valid upsert inserts, a second one updates in place.
    let first = service::upsert_translation(&state, admin, upsert("nav.for_you", "de", "Für dich"))
        .await
        .expect("valid upsert");
    assert_eq!(first.value, "Für dich");
    let second =
        service::upsert_translation(&state, admin, upsert("nav.for_you", "de", "Für dich!"))
            .await
            .expect("update upsert");
    assert_eq!(second.value, "Für dich!");

    let count: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM translations WHERE key = 'nav.for_you'")
            .fetch_one(&pool)
            .await
            .expect("count");
    assert_eq!(count, 1, "upsert must not create duplicate rows");

    // The bundle reflects the DB (master) value.
    let bundle = service::get_bundle(&state, "de").await.expect("bundle");
    assert_eq!(bundle.translations.get("nav.for_you").unwrap(), "Für dich!");
}

#[tokio::test]
async fn admin_translation_list_filters_by_language_and_query() {
    let (state, pool) = test_env().await;
    let admin = seed_admin(&pool).await;
    seed_translation(&pool, "nav.for_you", "de", "Für dich").await;
    seed_translation(&pool, "nav.for_you", "en", "For You").await;
    seed_translation(&pool, "settings.language.title", "de", "Sprache").await;

    let list = service::list_translations(
        &state,
        admin,
        TranslationsQuery {
            language: Some("de".to_string()),
            q: None,
            limit: None,
        },
    )
    .await
    .expect("list de");
    assert_eq!(list.total, 2);
    assert_eq!(list.items.len(), 2);

    let search = service::list_translations(
        &state,
        admin,
        TranslationsQuery {
            language: None,
            q: Some("language".to_string()),
            limit: Some(1),
        },
    )
    .await
    .expect("search");
    assert_eq!(search.total, 1, "total counts matches, not the page");
    assert_eq!(search.items[0].key, "settings.language.title");

    // A literal '%' in the search term is escaped, not a wildcard.
    let literal = service::list_translations(
        &state,
        admin,
        TranslationsQuery {
            language: None,
            q: Some("%".to_string()),
            limit: None,
        },
    )
    .await
    .expect("literal search");
    assert_eq!(literal.total, 0);
}

#[tokio::test]
async fn language_activation_respects_default_guard() {
    let (state, pool) = test_env().await;
    let admin = seed_admin(&pool).await;

    let updated = service::set_language_active(
        &state,
        admin,
        "de",
        UpdateLanguageRequest { is_active: false },
    )
    .await
    .expect("deactivate de");
    assert!(!updated.is_active);
    assert!(
        matches!(
            service::get_bundle(&state, "de").await,
            Err(I18nError::NotFound(_))
        ),
        "inactive language bundle must 404"
    );

    let updated = service::set_language_active(
        &state,
        admin,
        "de",
        UpdateLanguageRequest { is_active: true },
    )
    .await
    .expect("reactivate de");
    assert!(updated.is_active);

    // The default language cannot be deactivated; unknown codes 404.
    assert!(matches!(
        service::set_language_active(
            &state,
            admin,
            "en",
            UpdateLanguageRequest { is_active: false }
        )
        .await,
        Err(I18nError::BadRequest(_))
    ));
    assert!(matches!(
        service::set_language_active(
            &state,
            admin,
            "fr",
            UpdateLanguageRequest { is_active: false }
        )
        .await,
        Err(I18nError::NotFound(_))
    ));
}

#[tokio::test]
async fn catalog_import_is_idempotent_and_never_overwrites_db_values() {
    let (_state, pool) = test_env().await;
    seed_translation(&pool, "nav.for_you", "de", "DB-Wert").await;

    let mut catalog = Catalog::new();
    let mut for_you = BTreeMap::new();
    for_you.insert("de".to_string(), "Katalog-Wert".to_string());
    for_you.insert("en".to_string(), "For You".to_string());
    catalog.insert("nav.for_you".to_string(), for_you);
    let mut fresh = BTreeMap::new();
    fresh.insert("de".to_string(), "Neu".to_string());
    catalog.insert("nav.fresh".to_string(), fresh);
    // Unknown language: skipped, no FK error.
    let mut unknown = BTreeMap::new();
    unknown.insert("xx".to_string(), "Ignored".to_string());
    catalog.insert("nav.unknown_language".to_string(), unknown);

    let report = service::import_catalog(&pool, &catalog)
        .await
        .expect("import");
    assert_eq!(report.inserted, 2, "nav.for_you/en + nav.fresh/de");
    assert_eq!(report.skipped_existing, 1, "nav.for_you/de keeps DB value");
    assert_eq!(report.skipped_unknown_languages, 1);

    let value: String = sqlx::query_scalar(
        "SELECT value FROM translations WHERE key = 'nav.for_you' AND language = 'de'",
    )
    .fetch_one(&pool)
    .await
    .expect("read value");
    assert_eq!(value, "DB-Wert", "the DB value wins over the catalog");

    // Second run: nothing to insert, existing pairs are skipped again.
    let second = service::import_catalog(&pool, &catalog)
        .await
        .expect("reimport");
    assert_eq!(second.inserted, 0);
    assert_eq!(second.skipped_existing, 3);
    assert_eq!(second.skipped_unknown_languages, 1);

    // The DB is still unchanged after the re-run (startup does not overwrite).
    let value: String = sqlx::query_scalar(
        "SELECT value FROM translations WHERE key = 'nav.for_you' AND language = 'de'",
    )
    .fetch_one(&pool)
    .await
    .expect("read value");
    assert_eq!(value, "DB-Wert");
}

#[tokio::test]
async fn catalog_import_from_file_reports_missing_files() {
    let (mut state, _pool) = test_env().await;

    state.config.i18n_catalog_path =
        PathBuf::from(format!("/tmp/swipe-i18n-missing-{}.json", Uuid::new_v4()));
    let error = service::import_catalog_from_file(&state)
        .await
        .expect_err("missing file must error");
    assert!(matches!(error, I18nError::CatalogUnavailable(_)));

    // A valid catalog file imports normally (missing keys only).
    let path = std::env::temp_dir().join(format!("swipe-i18n-catalog-{}.json", Uuid::new_v4()));
    std::fs::write(
        &path,
        r#"{"settings.language.title": {"en": "Language", "de": "Sprache"}}"#,
    )
    .expect("write catalog");
    state.config.i18n_catalog_path = path.clone();

    let report = service::import_catalog_from_file(&state)
        .await
        .expect("import from file");
    assert_eq!(report.inserted, 2);

    let report = service::import_catalog_from_file(&state)
        .await
        .expect("second import");
    assert_eq!(report.inserted, 0);
    assert_eq!(report.skipped_existing, 2);

    let _ = std::fs::remove_file(path);
}
