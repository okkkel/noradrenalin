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
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{LazyLock, Mutex};

/// Sliding window in which repeat views of the same video by the same user
/// are not counted again.
pub const VIEW_DEDUP_WINDOW_SECS: i64 = 30 * 60;

/// Soft upper bound before stale entries are pruned.
const MAX_TRACKED_VIEWS: usize = 8192;

#[derive(Debug, Clone, Copy)]
struct SeenView {
    at: i64,
    token: u64,
}

static SEEN_VIEWS: LazyLock<Mutex<HashMap<(String, String), SeenView>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));
static NEXT_TOKEN: AtomicU64 = AtomicU64::new(1);

/// Reservation for one countable view.
///
/// The slot is marked as seen immediately so parallel duplicate requests cannot
/// count twice. The mark only becomes permanent when [`ViewClaim::commit`] is
/// called; dropping an uncommitted claim (DB error, unknown video, …) releases
/// it so a later retry is still counted.
#[derive(Debug)]
pub struct ViewClaim {
    key: (String, String),
    token: u64,
    committed: bool,
}

impl ViewClaim {
    /// Keeps the dedup window entry after the view was counted successfully.
    pub fn commit(mut self) {
        self.committed = true;
    }
}

impl Drop for ViewClaim {
    fn drop(&mut self) {
        if self.committed {
            return;
        }

        let mut seen = SEEN_VIEWS
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if seen
            .get(&self.key)
            .is_some_and(|entry| entry.token == self.token)
        {
            seen.remove(&self.key);
        }
    }
}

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

/// Reserves a view slot and reports whether the caller should increment the
/// counter. Returns `None` for a duplicate inside the sliding window.
pub fn claim_view(video_id: &str, user_id: &str, now: i64) -> Option<ViewClaim> {
    let mut seen = SEEN_VIEWS
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    prune_stale(&mut seen, now);

    let key = (video_id.to_string(), user_id.to_string());
    if !is_new_view(seen.get(&key).map(|entry| entry.at), now) {
        return None;
    }

    let token = NEXT_TOKEN.fetch_add(1, Ordering::Relaxed);
    seen.insert(key.clone(), SeenView { at: now, token });

    Some(ViewClaim {
        key,
        token,
        committed: false,
    })
}

/// Drops entries older than the window once the map grows past the soft bound.
fn prune_stale(seen: &mut HashMap<(String, String), SeenView>, now: i64) {
    if seen.len() >= MAX_TRACKED_VIEWS {
        seen.retain(|_, entry| now.saturating_sub(entry.at) < VIEW_DEDUP_WINDOW_SECS);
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
        assert!(!is_new_view(
            Some(1_000),
            1_000 + VIEW_DEDUP_WINDOW_SECS - 1
        ));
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

        claim_view(&video, &user, now)
            .expect("first view is new")
            .commit();
        assert!(claim_view(&video, &user, now + 10).is_none());
        claim_view(&video, &other_user, now + 10)
            .expect("dedup is per user")
            .commit();
        claim_view(&format!("{video}-other"), &user, now + 10)
            .expect("dedup is per video")
            .commit();
        claim_view(&video, &user, now + VIEW_DEDUP_WINDOW_SECS)
            .expect("view after the window is new again")
            .commit();
    }

    #[test]
    fn uncommitted_claim_is_released_for_a_retry() {
        let video = format!("view-dedup-video-{}", uuid::Uuid::new_v4());
        let user = format!("view-dedup-user-{}", uuid::Uuid::new_v4());
        let now = 6_000_000;

        let failed_write = claim_view(&video, &user, now).expect("first view is new");
        assert!(
            claim_view(&video, &user, now + 1).is_none(),
            "parallel duplicate is rejected while the first write is in flight"
        );
        drop(failed_write);

        claim_view(&video, &user, now + 2)
            .expect("a failed write must not consume the dedup window")
            .commit();
        assert!(claim_view(&video, &user, now + 3).is_none());
    }

    #[test]
    fn releasing_a_stale_claim_keeps_a_newer_claim() {
        let video = format!("view-dedup-video-{}", uuid::Uuid::new_v4());
        let user = format!("view-dedup-user-{}", uuid::Uuid::new_v4());
        let now = 7_000_000;

        let stale = claim_view(&video, &user, now).expect("first view is new");
        let fresh = claim_view(&video, &user, now + VIEW_DEDUP_WINDOW_SECS)
            .expect("view after the window is new");
        drop(stale);
        assert!(
            claim_view(&video, &user, now + VIEW_DEDUP_WINDOW_SECS + 1).is_none(),
            "releasing the stale claim must not remove the newer one"
        );
        fresh.commit();
    }
}
