//! Server-side de-duplication for view counting.
//!
//! Mechanik (documented contract decision): at most one counted view per
//! `(video, user)` per sliding 30-minute window.  The window is tracked
//! in-process because the frozen schema has no view-event table and
//! migrations are orchestrator-owned.  Consequences:
//!
//! * a process restart clears the window (a view may be counted again), and
//! * multiple backend instances do not share the window.
//!
//! Both are acceptable here: the frontend flushes at most one view per
//! session and this window is the second line of defence against replayed
//! `POST /api/videos/{id}/view` calls.

use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};

/// Sliding window in which repeat views of the same video by the same user
/// are not counted again.
pub const VIEW_DEDUP_WINDOW_SECS: i64 = 30 * 60;

/// Soft upper bound before stale entries are pruned.
const MAX_TRACKED_VIEWS: usize = 8192;

static SEEN_VIEWS: LazyLock<Mutex<HashMap<(String, String), i64>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

/// Pure decision helper: should a view be counted given the previous view time?
///
/// `saturating_sub` also guards against clock jumps backwards: a "negative
/// age" counts as just-seen, i.e. a duplicate.
fn is_new_view(last_seen: Option<i64>, now: i64) -> bool {
    match last_seen {
        Some(last) => now.saturating_sub(last) >= VIEW_DEDUP_WINDOW_SECS,
        None => true,
    }
}

/// Records the view attempt and reports whether it should increment the counter.
pub fn should_count_view(video_id: &str, user_id: &str, now: i64) -> bool {
    let mut seen = SEEN_VIEWS
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    prune_stale(&mut seen, now);

    let key = (video_id.to_string(), user_id.to_string());
    if is_new_view(seen.get(&key).copied(), now) {
        seen.insert(key, now);
        true
    } else {
        false
    }
}

/// Drops entries older than the window once the map grows past the soft bound.
fn prune_stale(seen: &mut HashMap<(String, String), i64>, now: i64) {
    if seen.len() >= MAX_TRACKED_VIEWS {
        seen.retain(|_, last| now.saturating_sub(*last) < VIEW_DEDUP_WINDOW_SECS);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn first_view_is_always_new() {
        assert!(is_new_view(None, 1_000));
    }

    #[test]
    fn repeated_view_inside_window_is_duplicate() {
        assert!(!is_new_view(Some(1_000), 1_000));
        assert!(!is_new_view(Some(1_000), 1_000 + VIEW_DEDUP_WINDOW_SECS - 1));
    }

    #[test]
    fn view_after_window_is_new_again() {
        assert!(is_new_view(Some(1_000), 1_000 + VIEW_DEDUP_WINDOW_SECS));
    }

    #[test]
    fn backwards_clock_counts_as_duplicate() {
        assert!(!is_new_view(Some(2_000), 1_000));
    }

    #[test]
    fn window_tracking_is_per_video_and_user() {
        let video = format!("view-dedup-video-{}", uuid::Uuid::new_v4());
        let user = format!("view-dedup-user-{}", uuid::Uuid::new_v4());
        let other_user = format!("view-dedup-user-{}", uuid::Uuid::new_v4());
        let now = 5_000_000;

        assert!(should_count_view(&video, &user, now));
        assert!(!should_count_view(&video, &user, now + 10));
        assert!(should_count_view(&video, &other_user, now + 10));
        assert!(should_count_view(
            &format!("{video}-other"),
            &user,
            now + 10
        ));
        assert!(should_count_view(
            &video,
            &user,
            now + VIEW_DEDUP_WINDOW_SECS
        ));
    }
}
