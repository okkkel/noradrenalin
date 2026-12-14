use serde::{Deserialize, Serialize};
use utoipa::ToSchema;

/// How a tracking beacon should be interpreted.
#[derive(Debug, Clone, Copy, Default, Deserialize, Serialize, PartialEq, Eq, ToSchema)]
#[serde(rename_all = "lowercase")]
pub enum VisitKind {
    /// A route change / page load: counts as a page view.
    #[default]
    Pageview,
    /// A periodic presence ping: only refreshes `last_seen_at`.
    Heartbeat,
}

#[derive(Debug, Clone, Deserialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct VisitRequest {
    /// Client-side route, e.g. `/for-you` or `/video/<id>`. Query strings are
    /// stripped server-side so search terms never reach the analytics table.
    pub path: String,
    #[serde(default)]
    pub kind: VisitKind,
    /// Optional HTTP referrer (host or full URL); reduced to a host.
    #[serde(default)]
    pub referrer: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StatsQuery {
    #[serde(default = "default_days")]
    pub days: u32,
    /// Minutes east of UTC (Berlin in winter = 60). Used for day/hour buckets
    /// so "today" matches the owner's local calendar.
    #[serde(default)]
    pub tz_offset_minutes: i32,
}

fn default_days() -> u32 {
    30
}

#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct VisitorTotals {
    pub page_views: i64,
    pub unique_visitors: i64,
    pub logged_in_visitors: i64,
    pub page_views_today: i64,
    pub unique_visitors_today: i64,
    pub logged_in_visitors_today: i64,
    /// Distinct visitors (logged-in user id or anonymous daily hash) seen in
    /// the last two minutes (60s heartbeat).
    pub online_now: i64,
    pub logged_in_online: i64,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct DailyVisitors {
    pub date: String,
    pub page_views: i64,
    pub unique_visitors: i64,
    pub logged_in_visitors: i64,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct HourlyVisitors {
    /// Local hour (0–23).
    pub hour: u8,
    pub page_views: i64,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct CountryVisitors {
    /// ISO-3166 alpha-2 from `CF-IPCountry`; `??` when Cloudflare did not
    /// provide one (e.g. direct/local requests).
    pub country: String,
    pub page_views: i64,
    pub unique_visitors: i64,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct PathVisitors {
    pub path: String,
    pub page_views: i64,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct ReferrerVisitors {
    pub host: String,
    pub page_views: i64,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct ActiveVisitor {
    pub id: String,
    pub name: String,
    pub username: Option<String>,
    pub avatar_url: Option<String>,
    pub country: Option<String>,
    pub last_seen_at: String,
    pub page_views: i64,
    pub online: bool,
}

#[derive(Debug, Clone, Serialize, ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct VisitorStatsResponse {
    pub range_days: u32,
    pub generated_at: String,
    pub totals: VisitorTotals,
    pub daily: Vec<DailyVisitors>,
    pub hourly: Vec<HourlyVisitors>,
    pub countries: Vec<CountryVisitors>,
    pub paths: Vec<PathVisitors>,
    pub referrers: Vec<ReferrerVisitors>,
    pub recent_users: Vec<ActiveVisitor>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn visit_kind_is_lowercase() {
        let request: VisitRequest =
            serde_json::from_str(r#"{"path":"/for-you","kind":"heartbeat"}"#).unwrap();
        assert_eq!(request.kind, VisitKind::Heartbeat);
    }

    #[test]
    fn visit_kind_defaults_to_pageview() {
        let request: VisitRequest = serde_json::from_str(r#"{"path":"/"}"#).unwrap();
        assert_eq!(request.kind, VisitKind::Pageview);
    }

    #[test]
    fn stats_query_accepts_camel_case() {
        let query: StatsQuery = serde_json::from_str(r#"{"days":7,"tzOffsetMinutes":60}"#).unwrap();
        assert_eq!(query.days, 7);
        assert_eq!(query.tz_offset_minutes, 60);
    }
}
