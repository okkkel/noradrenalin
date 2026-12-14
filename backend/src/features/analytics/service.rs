//! Visitor analytics service: request sanitising, privacy hash and admin gate.

use axum::http::{
    HeaderMap,
    header::{AUTHORIZATION, USER_AGENT},
};
use chrono::Utc;
use hmac::{Hmac, Mac};
use sha2::Sha256;
use sqlx::SqlitePool;
use std::net::IpAddr;
use tracing::warn;
use uuid::Uuid;

use crate::core::config::AppState;
use crate::core::net::client_ip;
use crate::core::security;
use crate::features::analytics::repository;
use crate::features::analytics::types::{
    StatsQuery, VisitKind, VisitRequest, VisitorStatsResponse,
};

type HmacSha256 = Hmac<Sha256>;

/// Records one beacon. Invalid paths/referrers are silently dropped: this is
/// a best-effort analytics endpoint and must never surface errors to a page.
pub async fn record(
    state: &AppState,
    headers: &HeaderMap,
    payload: VisitRequest,
) -> Result<(), sqlx::Error> {
    let Some(path) = sanitize_path(&payload.path) else {
        return Ok(());
    };

    let ip = client_ip(headers);
    let user_agent = headers
        .get(USER_AGENT)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("")
        .chars()
        .take(256)
        .collect::<String>();
    let day = Utc::now().format("%Y-%m-%d").to_string();
    let visitor_hash = visitor_hash(&state.config.jwt_secret, &day, ip, &user_agent);

    match payload.kind {
        VisitKind::Pageview => {
            let user_id = authenticated_user(state, headers).await;
            let country = sanitize_country(
                headers
                    .get("cf-ipcountry")
                    .and_then(|value| value.to_str().ok()),
            );
            let own_host = headers
                .get(axum::http::header::HOST)
                .and_then(|value| value.to_str().ok());
            let referrer = sanitize_referrer(payload.referrer.as_deref(), own_host);

            repository::insert_page_view(
                &state.db,
                &Uuid::new_v4().to_string(),
                &visitor_hash,
                user_id.as_deref(),
                &path,
                country.as_deref(),
                referrer.as_deref(),
            )
            .await?;
        }
        VisitKind::Heartbeat => {
            let user_id = authenticated_user(state, headers).await;
            repository::touch_visitor(&state.db, &visitor_hash, user_id.as_deref()).await?;
        }
    }

    Ok(())
}

/// Admin dashboard payload.
pub async fn stats(
    state: &AppState,
    query: StatsQuery,
) -> Result<VisitorStatsResponse, sqlx::Error> {
    repository::load_stats(&state.db, query.days, query.tz_offset_minutes).await
}

/// Enforces `users.role = 'admin'` for the dashboard endpoint.
pub async fn is_admin(pool: &SqlitePool, user_id: Uuid) -> Result<bool, sqlx::Error> {
    let role = sqlx::query_scalar::<_, String>("SELECT role FROM users WHERE id = ?")
        .bind(user_id.to_string())
        .fetch_optional(pool)
        .await?;
    Ok(role.as_deref() == Some("admin"))
}

async fn authenticated_user(state: &AppState, headers: &HeaderMap) -> Option<String> {
    let token = headers
        .get(AUTHORIZATION)?
        .to_str()
        .ok()?
        .strip_prefix("Bearer ")?;
    let claims = security::validate_access_token(token, &state.config).ok()?;
    let user_id = Uuid::parse_str(&claims.sub).ok()?;

    // A valid JWT can outlive a soft-deleted or banned account; do not violate
    // the FK and do not report banned users as present.
    let exists = sqlx::query_scalar::<_, i64>(
        "SELECT 1 FROM users WHERE id = ? AND deleted_at IS NULL AND is_banned = 0",
    )
    .bind(user_id.to_string())
    .fetch_optional(&state.db)
    .await;

    match exists {
        Ok(Some(_)) => Some(user_id.to_string()),
        Ok(None) => None,
        Err(err) => {
            warn!(error = %err, "Visitor analytics: user lookup failed");
            None
        }
    }
}

/// HMAC-SHA256(secret, UTC day | IP | user agent), hex encoded.
///
/// The hash is stable within a UTC day for daily uniques but cannot be linked
/// across days. Raw IPs and user agents are never persisted.
fn visitor_hash(secret: &str, day: &str, ip: Option<IpAddr>, user_agent: &str) -> String {
    let mut mac =
        HmacSha256::new_from_slice(secret.as_bytes()).expect("HMAC accepts keys of any length");
    mac.update(day.as_bytes());
    mac.update(b"\x1f");
    if let Some(ip) = ip {
        mac.update(ip.to_string().as_bytes());
    }
    mac.update(b"\x1f");
    mac.update(user_agent.as_bytes());

    let digest = mac.finalize().into_bytes();
    let mut encoded = String::with_capacity(digest.len() * 2);
    for byte in digest {
        use std::fmt::Write as _;
        let _ = write!(encoded, "{byte:02x}");
    }
    encoded
}

fn sanitize_path(raw: &str) -> Option<String> {
    let path = raw.split(['?', '#']).next()?.trim();
    if !path.starts_with('/') || path.len() > 200 {
        return None;
    }
    if !path.bytes().all(|byte| byte.is_ascii_graphic()) {
        return None;
    }
    // Paths are route names; quotes/backslashes never belong here.
    if path
        .chars()
        .any(|character| matches!(character, '\\' | '"' | '\'' | '<' | '>'))
    {
        return None;
    }
    Some(path.to_string())
}

fn sanitize_country(raw: Option<&str>) -> Option<String> {
    let country = raw?.trim().to_ascii_uppercase();
    if country.len() == 2
        && (country == "T1" || country.bytes().all(|byte| byte.is_ascii_uppercase()))
    {
        Some(country)
    } else {
        None
    }
}

/// Accepts either a bare host (`google.com`) or a full URL and returns just
/// the lowercase host (including a non-default port). Same-host referrers are
/// dropped so internal navigation does not pollute the report.
fn sanitize_referrer(raw: Option<&str>, own_host: Option<&str>) -> Option<String> {
    let raw = raw?.trim();
    if raw.is_empty() || raw.len() > 255 {
        return None;
    }

    let without_scheme = raw.split_once("://").map(|(_, rest)| rest).unwrap_or(raw);
    let host = without_scheme
        .split(['/', '?', '#'])
        .next()?
        .trim()
        .to_ascii_lowercase();
    if host.is_empty()
        || !host.bytes().all(|byte| {
            byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'-' | b':' | b'[' | b']')
        })
    {
        return None;
    }

    let normalized_own = own_host.map(|value| {
        value
            .trim()
            .split(':')
            .next()
            .unwrap_or(value)
            .to_ascii_lowercase()
    });
    if normalized_own.as_deref() == Some(host.split(':').next().unwrap_or(&host)) {
        return None;
    }

    Some(host)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hash_is_stable_and_daily_scoped() {
        let ip = "203.0.113.7".parse().unwrap();
        let first = visitor_hash("secret", "2026-12-13", Some(ip), "ua");
        let same = visitor_hash("secret", "2026-12-13", Some(ip), "ua");
        let next_day = visitor_hash("secret", "2026-12-14", Some(ip), "ua");
        let other_ip = visitor_hash(
            "secret",
            "2026-12-13",
            Some("203.0.113.8".parse().unwrap()),
            "ua",
        );
        assert_eq!(first, same);
        assert_ne!(first, next_day);
        assert_ne!(first, other_ip);
        assert_eq!(first.len(), 64);
    }

    #[test]
    fn path_sanitiser_strips_query_and_rejects_escapes() {
        assert_eq!(
            sanitize_path("/for-you?x=1#top").as_deref(),
            Some("/for-you")
        );
        assert!(sanitize_path("for-you").is_none());
        assert!(sanitize_path("/bad\\path").is_none());
        assert!(sanitize_path(&format!("/{}", "a".repeat(300))).is_none());
    }

    #[test]
    fn referrer_sanitiser_reduces_to_host() {
        assert_eq!(
            sanitize_referrer(Some("https://www.google.com/search?q=x"), None).as_deref(),
            Some("www.google.com")
        );
        assert_eq!(
            sanitize_referrer(Some("google.com"), None).as_deref(),
            Some("google.com")
        );
        assert!(
            sanitize_referrer(
                Some("https://noradrenalin.tech/x"),
                Some("noradrenalin.tech")
            )
            .is_none()
        );
        assert!(sanitize_referrer(Some("not a host"), None).is_none());
    }

    #[test]
    fn country_is_two_ascii_letters_or_none() {
        assert_eq!(sanitize_country(Some("de")).as_deref(), Some("DE"));
        assert_eq!(sanitize_country(Some("T1")).as_deref(), Some("T1"));
        assert!(sanitize_country(Some("DEU")).is_none());
        assert!(sanitize_country(Some("1X")).is_none());
    }
}
