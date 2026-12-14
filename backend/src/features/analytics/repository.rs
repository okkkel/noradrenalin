//! SQL access for visitor analytics.
//!
//! All timestamps are stored as UTC ISO-8601 strings
//! (`YYYY-MM-DDTHH:MM:SSZ`), which sort lexicographically and can be compared
//! as text in SQLite. Day/hour buckets are shifted by the caller's UTC offset
//! at read time; the stored data stays timezone-neutral.

use chrono::{Duration, SecondsFormat, Utc};
use sqlx::{Row, SqlitePool};

use crate::features::analytics::types::{
    ActiveVisitor, CountryVisitors, DailyVisitors, HourlyVisitors, PathVisitors, ReferrerVisitors,
    VisitorStatsResponse, VisitorTotals,
};

/// Raw rows older than this are pruned by the existing maintenance loop.
pub const VISITOR_RETENTION_DAYS: i64 = 365;

/// Inserts one page view. A duplicate beacon for the same visitor and route
/// within five seconds is ignored (React StrictMode / accidental double
/// effects), but real reloads still count.
pub async fn insert_page_view(
    pool: &SqlitePool,
    id: &str,
    visitor_hash: &str,
    user_id: Option<&str>,
    path: &str,
    country: Option<&str>,
    referrer_host: Option<&str>,
) -> Result<u64, sqlx::Error> {
    let result = sqlx::query(
        r#"
        INSERT INTO site_visits (id, visitor_hash, user_id, path, country, referrer_host)
        SELECT ?, ?, ?, ?, ?, ?
        WHERE NOT EXISTS (
            SELECT 1 FROM site_visits
            WHERE visitor_hash = ?
              AND path = ?
              AND first_seen_at >= strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-5 seconds')
        )
        "#,
    )
    .bind(id)
    .bind(visitor_hash)
    .bind(user_id)
    .bind(path)
    .bind(country)
    .bind(referrer_host)
    .bind(visitor_hash)
    .bind(path)
    .execute(pool)
    .await?;

    Ok(result.rows_affected())
}

/// Refreshes the presence timestamp of the visitor's most recent page view.
/// Heartbeats never create rows, so page-view counts stay honest.
///
/// A heartbeat can also attribute the row to a logged-in user: the first page
/// view after a reload often fires before the SPA has restored its access
/// token, so without this the user would only show up after navigating again.
pub async fn touch_visitor(
    pool: &SqlitePool,
    visitor_hash: &str,
    user_id: Option<&str>,
) -> Result<u64, sqlx::Error> {
    let result = sqlx::query(
        r#"
        UPDATE site_visits
        SET last_seen_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now'),
            user_id = COALESCE(?, user_id)
        WHERE id = (
            SELECT id FROM site_visits
            WHERE visitor_hash = ?
            ORDER BY last_seen_at DESC
            LIMIT 1
        )
        "#,
    )
    .bind(user_id)
    .bind(visitor_hash)
    .execute(pool)
    .await?;

    Ok(result.rows_affected())
}

/// Deletes raw visit rows older than `older_than_days` days.
pub async fn prune_old_visits(pool: &SqlitePool, older_than_days: i64) -> Result<u64, sqlx::Error> {
    let modifier = format!("-{} days", older_than_days);
    let result = sqlx::query(
        "DELETE FROM site_visits WHERE first_seen_at < strftime('%Y-%m-%dT%H:%M:%SZ', 'now', ?)",
    )
    .bind(modifier)
    .execute(pool)
    .await?;

    Ok(result.rows_affected())
}

/// Builds the complete admin dashboard payload for the requested window.
pub async fn load_stats(
    pool: &SqlitePool,
    days: u32,
    tz_offset_minutes: i32,
) -> Result<VisitorStatsResponse, sqlx::Error> {
    let days = days.clamp(1, 365);
    let tz = i64::from(tz_offset_minutes.clamp(-840, 840));
    let now = Utc::now();

    // Window and "today" are computed on the owner's local calendar, then
    // converted back to UTC strings for the indexed comparisons.
    let local_today = (now + Duration::minutes(tz)).date_naive();
    let today_start_local = local_today
        .and_hms_opt(0, 0, 0)
        .expect("midnight is always valid");
    let today_start = (today_start_local - Duration::minutes(tz))
        .format("%Y-%m-%dT%H:%M:%SZ")
        .to_string();

    let start_local = local_today - Duration::days(i64::from(days) - 1);
    let since = (start_local
        .and_hms_opt(0, 0, 0)
        .expect("midnight is always valid")
        - Duration::minutes(tz))
    .format("%Y-%m-%dT%H:%M:%SZ")
    .to_string();

    let online_cutoff = (now - Duration::minutes(2))
        .format("%Y-%m-%dT%H:%M:%SZ")
        .to_string();
    let tz_modifier = format!("{tz:+} minutes");

    let totals_row = sqlx::query(
        r#"
        SELECT
            COUNT(*) AS page_views,
            COUNT(DISTINCT visitor_hash) AS unique_visitors,
            COUNT(DISTINCT user_id) AS logged_in_visitors
        FROM site_visits
        WHERE first_seen_at >= ?
        "#,
    )
    .bind(&since)
    .fetch_one(pool)
    .await?;

    let today_row = sqlx::query(
        r#"
        SELECT
            COUNT(*) AS page_views,
            COUNT(DISTINCT visitor_hash) AS unique_visitors,
            COUNT(DISTINCT user_id) AS logged_in_visitors
        FROM site_visits
        WHERE first_seen_at >= ?
        "#,
    )
    .bind(&today_start)
    .fetch_one(pool)
    .await?;

    let online_row = sqlx::query(
        r#"
        SELECT
            COUNT(DISTINCT COALESCE(user_id, visitor_hash)) AS online_now,
            COUNT(DISTINCT user_id) AS logged_in_online
        FROM site_visits
        WHERE last_seen_at >= ?
        "#,
    )
    .bind(&online_cutoff)
    .fetch_one(pool)
    .await?;

    let totals = VisitorTotals {
        page_views: totals_row.try_get("page_views")?,
        unique_visitors: totals_row.try_get("unique_visitors")?,
        logged_in_visitors: totals_row.try_get("logged_in_visitors")?,
        page_views_today: today_row.try_get("page_views")?,
        unique_visitors_today: today_row.try_get("unique_visitors")?,
        logged_in_visitors_today: today_row.try_get("logged_in_visitors")?,
        online_now: online_row.try_get("online_now")?,
        logged_in_online: online_row.try_get("logged_in_online")?,
    };

    let daily_rows = sqlx::query(
        r#"
        SELECT
            date(first_seen_at, ?) AS date,
            COUNT(*) AS page_views,
            COUNT(DISTINCT visitor_hash) AS unique_visitors,
            COUNT(DISTINCT user_id) AS logged_in_visitors
        FROM site_visits
        WHERE first_seen_at >= ?
        GROUP BY date
        ORDER BY date
        "#,
    )
    .bind(&tz_modifier)
    .bind(&since)
    .fetch_all(pool)
    .await?;

    let daily_map: std::collections::HashMap<String, (i64, i64, i64)> = daily_rows
        .iter()
        .filter_map(|row| {
            let date = row.try_get::<String, _>("date").ok()?;
            let page_views = row.try_get::<i64, _>("page_views").ok()?;
            let unique_visitors = row.try_get::<i64, _>("unique_visitors").ok()?;
            let logged_in = row.try_get::<i64, _>("logged_in_visitors").ok()?;
            Some((date, (page_views, unique_visitors, logged_in)))
        })
        .collect();

    let daily = (0..days)
        .rev()
        .map(|offset| {
            let date = (local_today - Duration::days(i64::from(offset)))
                .format("%Y-%m-%d")
                .to_string();
            let (page_views, unique_visitors, logged_in_visitors) =
                daily_map.get(&date).copied().unwrap_or((0, 0, 0));
            DailyVisitors {
                date,
                page_views,
                unique_visitors,
                logged_in_visitors,
            }
        })
        .collect();

    let hourly_rows = sqlx::query(
        r#"
        SELECT
            CAST(strftime('%H', first_seen_at, ?) AS INTEGER) AS hour,
            COUNT(*) AS page_views
        FROM site_visits
        WHERE first_seen_at >= ?
        GROUP BY hour
        ORDER BY hour
        "#,
    )
    .bind(&tz_modifier)
    .bind(&since)
    .fetch_all(pool)
    .await?;

    let hourly_map: std::collections::HashMap<u8, i64> = hourly_rows
        .iter()
        .filter_map(|row| {
            let hour = row.try_get::<i64, _>("hour").ok()?;
            let page_views = row.try_get::<i64, _>("page_views").ok()?;
            Some((hour.clamp(0, 23) as u8, page_views))
        })
        .collect();

    let hourly = (0u8..24)
        .map(|hour| HourlyVisitors {
            hour,
            page_views: hourly_map.get(&hour).copied().unwrap_or(0),
        })
        .collect();

    let country_rows = sqlx::query(
        r#"
        SELECT
            COALESCE(country, '??') AS country,
            COUNT(*) AS page_views,
            COUNT(DISTINCT visitor_hash) AS unique_visitors
        FROM site_visits
        WHERE first_seen_at >= ?
        GROUP BY country
        ORDER BY page_views DESC
        LIMIT 50
        "#,
    )
    .bind(&since)
    .fetch_all(pool)
    .await?;

    let countries = country_rows
        .into_iter()
        .map(|row| {
            Ok(CountryVisitors {
                country: row.try_get("country")?,
                page_views: row.try_get("page_views")?,
                unique_visitors: row.try_get("unique_visitors")?,
            })
        })
        .collect::<Result<Vec<_>, sqlx::Error>>()?;

    let path_rows = sqlx::query(
        r#"
        SELECT path, COUNT(*) AS page_views
        FROM site_visits
        WHERE first_seen_at >= ?
        GROUP BY path
        ORDER BY page_views DESC
        LIMIT 20
        "#,
    )
    .bind(&since)
    .fetch_all(pool)
    .await?;

    let paths = path_rows
        .into_iter()
        .map(|row| {
            Ok(PathVisitors {
                path: row.try_get("path")?,
                page_views: row.try_get("page_views")?,
            })
        })
        .collect::<Result<Vec<_>, sqlx::Error>>()?;

    let referrer_rows = sqlx::query(
        r#"
        SELECT referrer_host AS host, COUNT(*) AS page_views
        FROM site_visits
        WHERE first_seen_at >= ? AND referrer_host IS NOT NULL
        GROUP BY referrer_host
        ORDER BY page_views DESC
        LIMIT 20
        "#,
    )
    .bind(&since)
    .fetch_all(pool)
    .await?;

    let referrers = referrer_rows
        .into_iter()
        .map(|row| {
            Ok(ReferrerVisitors {
                host: row.try_get("host")?,
                page_views: row.try_get("page_views")?,
            })
        })
        .collect::<Result<Vec<_>, sqlx::Error>>()?;

    let user_rows = sqlx::query(
        r#"
        SELECT
            sv.user_id AS id,
            u.name AS name,
            u.username AS username,
            u.picture_url AS avatar_url,
            (
                SELECT x.country FROM site_visits x
                WHERE x.user_id = sv.user_id AND x.country IS NOT NULL
                ORDER BY x.last_seen_at DESC
                LIMIT 1
            ) AS country,
            MAX(sv.last_seen_at) AS last_seen_at,
            COUNT(*) AS page_views,
            CASE WHEN MAX(sv.last_seen_at) >= ? THEN 1 ELSE 0 END AS online
        FROM site_visits sv
        JOIN users u ON u.id = sv.user_id
        WHERE sv.user_id IS NOT NULL AND sv.first_seen_at >= ?
        GROUP BY sv.user_id
        ORDER BY last_seen_at DESC
        LIMIT 100
        "#,
    )
    .bind(&online_cutoff)
    .bind(&since)
    .fetch_all(pool)
    .await?;

    let recent_users = user_rows
        .into_iter()
        .map(|row| {
            Ok(ActiveVisitor {
                id: row.try_get("id")?,
                name: row.try_get("name")?,
                username: row.try_get("username")?,
                avatar_url: row.try_get("avatar_url")?,
                country: row.try_get("country")?,
                last_seen_at: row.try_get("last_seen_at")?,
                page_views: row.try_get("page_views")?,
                online: row.try_get::<i64, _>("online")? != 0,
            })
        })
        .collect::<Result<Vec<_>, sqlx::Error>>()?;

    Ok(VisitorStatsResponse {
        range_days: days,
        generated_at: now.to_rfc3339_opts(SecondsFormat::Secs, true),
        totals,
        daily,
        hourly,
        countries,
        paths,
        referrers,
        recent_users,
    })
}
