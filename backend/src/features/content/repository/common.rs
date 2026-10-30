use std::sync::OnceLock;

use tracing::warn;

/// Base URL used for absolute share/deep links when `public_app_url` is unset.
pub const DEFAULT_PUBLIC_APP_URL: &str = "http://localhost:5173";

/// Weight of the recency term. Fixed in code: `core/config.rs` (frozen) only
/// exposes the interaction weights + follow boost.
pub const RECENCY_WEIGHT: f64 = 1.0;

/// Weight of the viewer-interest match term. Fixed in code (see above).
pub const INTEREST_WEIGHT: f64 = 1.0;

/// Separator used with `GROUP_CONCAT` to encode tag lists in a single column.
const TAG_SEPARATOR: char = '\u{1f}';

/// Splits a `GROUP_CONCAT`-encoded tag list back into individual tags.
pub fn split_tags(raw: &str) -> Vec<String> {
    raw.split(TAG_SEPARATOR)
        .filter(|tag| !tag.is_empty())
        .map(str::to_string)
        .collect()
}

/// Resolves the public base URL for share links: trims, strips a trailing
/// slash and falls back to [`DEFAULT_PUBLIC_APP_URL`] (warned once per process).
pub fn resolve_public_base_url(public_app_url: Option<&str>) -> String {
    match public_app_url
        .map(str::trim)
        .filter(|base| !base.is_empty())
    {
        Some(base) => base.trim_end_matches('/').to_string(),
        None => {
            static WARNED: OnceLock<()> = OnceLock::new();
            WARNED.get_or_init(|| {
                warn!(
                    "public_app_url is not configured – share links fall back to {DEFAULT_PUBLIC_APP_URL}"
                );
            });
            DEFAULT_PUBLIC_APP_URL.to_string()
        }
    }
}

/// Builds the absolute share/deep link for a video.
pub fn build_share_url(share_base: &str, video_id: &str) -> String {
    format!("{share_base}/video/{video_id}")
}

/// Epoch seconds → RFC3339 (fallback: raw number as string).
pub(crate) fn format_created_at(created_at: i64) -> String {
    chrono::DateTime::from_timestamp(created_at, 0)
        .map(|dt| dt.to_rfc3339())
        .unwrap_or_else(|| created_at.to_string())
}
