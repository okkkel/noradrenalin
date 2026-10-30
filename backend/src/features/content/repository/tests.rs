use super::*;

async fn seed_user(pool: &SqlitePool, id: &str) {
    sqlx::query!(
        r#"
        INSERT INTO users (id, google_id, email, name, username)
        VALUES (?, ?, ?, ?, ?)
        "#,
        id,
        format!("google-{id}"),
        format!("{id}@example.com"),
        format!("User {id}"),
        id
    )
    .execute(pool)
    .await
    .expect("seed user");
}

async fn seed_video(
    pool: &SqlitePool,
    id: &str,
    creator: &str,
    created_at: i64,
    duration_seconds: i64,
) {
    sqlx::query!(
        r#"
        INSERT INTO videos
            (id, creator_id, title, description, hashtags, raw_file_key, status, visibility, created_at, updated_at, duration_seconds)
        VALUES (?, ?, ?, ?, '[]', ?, 'ready', 'public', ?, ?, ?)
        "#,
        id,
        creator,
        format!("Video {id}"),
        format!("Description of {id}"),
        format!("raw/{id}.mp4"),
        created_at,
        created_at,
        duration_seconds
    )
    .execute(pool)
    .await
    .expect("seed video");
}

async fn seed_tag(pool: &SqlitePool, video_id: &str, tag: &str) {
    sqlx::query!(
        "INSERT INTO video_tags (video_id, tag) VALUES (?, ?)",
        video_id,
        tag
    )
    .execute(pool)
    .await
    .expect("seed tag");
}

async fn seed_stats(
    pool: &SqlitePool,
    video_id: &str,
    views: i64,
    likes: i64,
    shares: i64,
    saves: i64,
) {
    sqlx::query!(
        r#"
        INSERT INTO video_stats (video_id, view_count, like_count, share_count, save_count, updated_at)
        VALUES (?, ?, ?, ?, ?, 0)
        "#,
        video_id,
        views,
        likes,
        shares,
        saves
    )
    .execute(pool)
    .await
    .expect("seed stats");
}

async fn seed_interest(pool: &SqlitePool, user_id: &str, tag: &str, weight: f64) {
    sqlx::query!(
        "INSERT INTO user_interests (user_id, tag, weight, updated_at) VALUES (?, ?, ?, 0)",
        user_id,
        tag,
        weight
    )
    .execute(pool)
    .await
    .expect("seed interest");
}

async fn seed_follow(pool: &SqlitePool, follower: &str, following: &str, created_at: i64) {
    sqlx::query!(
        "INSERT INTO follows (follower_id, following_id, created_at) VALUES (?, ?, ?)",
        follower,
        following,
        created_at
    )
    .execute(pool)
    .await
    .expect("seed follow");
}

/// Enables the private-account flag for `user_id` (`user_settings` upsert).
async fn seed_private(pool: &SqlitePool, user_id: &str) {
    sqlx::query!(
        r#"
        INSERT INTO user_settings (user_id, private_account, updated_at)
        VALUES (?, 1, 0)
        ON CONFLICT(user_id) DO UPDATE SET private_account = 1
        "#,
        user_id
    )
    .execute(pool)
    .await
    .expect("enable private account");
}

/// Inserts a `saved_videos` membership row.
async fn seed_saved(pool: &SqlitePool, user_id: &str, video_id: &str, created_at: i64) {
    sqlx::query!(
        "INSERT INTO saved_videos (user_id, video_id, created_at) VALUES (?, ?, ?)",
        user_id,
        video_id,
        created_at
    )
    .execute(pool)
    .await
    .expect("seed saved");
}

/// Inserts a `likes` membership row.
async fn seed_like(pool: &SqlitePool, user_id: &str, video_id: &str, created_at: i64) {
    sqlx::query!(
        "INSERT INTO likes (video_id, user_id, created_at) VALUES (?, ?, ?)",
        video_id,
        user_id,
        created_at
    )
    .execute(pool)
    .await
    .expect("seed like");
}

async fn seed_watch_time(pool: &SqlitePool, user_id: &str, video_id: &str, ms: i64) {
    sqlx::query!(
        r#"
        INSERT INTO telemetry_events (id, user_id, video_id, event_type, watch_time_ms)
        VALUES (?, ?, ?, 'watch_time', ?)
        "#,
        uuid::Uuid::new_v4().to_string(),
        user_id,
        video_id,
        ms
    )
    .execute(pool)
    .await
    .expect("seed watch time");
}

const REF_TS: i64 = 2_000_000;

/// Two viewers with disjoint interests must see the two videos in
/// opposite orders — the interest_match term drives the ranking.
#[sqlx::test]
async fn test_interest_profiles_sort_differently(pool: SqlitePool) {
    seed_user(&pool, "alice").await;
    seed_user(&pool, "bob").await;
    seed_user(&pool, "creator").await;
    seed_video(&pool, "v-skate", "creator", REF_TS - 100, 10).await;
    seed_tag(&pool, "v-skate", "skate").await;
    seed_video(&pool, "v-cook", "creator", REF_TS - 100, 10).await;
    seed_tag(&pool, "v-cook", "cooking").await;

    seed_interest(&pool, "alice", "skate", 1.0).await;
    seed_interest(&pool, "bob", "cooking", 1.0).await;

    let alice_feed = get_ranked_feed(
        &pool,
        "alice",
        false,
        FeedWeights::default(),
        REF_TS,
        None,
        "http://test",
        10,
    )
    .await
    .expect("alice feed");
    assert_eq!(
        alice_feed[0].video.id, "v-skate",
        "alice's skate interest must rank the skate video first"
    );

    let bob_feed = get_ranked_feed(
        &pool,
        "bob",
        false,
        FeedWeights::default(),
        REF_TS,
        None,
        "http://test",
        10,
    )
    .await
    .expect("bob feed");
    assert_eq!(
        bob_feed[0].video.id, "v-cook",
        "bob's cooking interest must rank the cooking video first"
    );
}

/// `following_only` keeps only videos from followed creators; the author
/// DTO carries `isFollowing` for the plain feed.
#[sqlx::test]
async fn test_following_mode_filters_to_followed_creators(pool: SqlitePool) {
    seed_user(&pool, "viewer").await;
    seed_user(&pool, "followed").await;
    seed_user(&pool, "stranger").await;
    seed_video(&pool, "v-followed", "followed", REF_TS - 100, 10).await;
    seed_video(&pool, "v-stranger", "stranger", REF_TS - 100, 10).await;
    seed_follow(&pool, "viewer", "followed", REF_TS - 500).await;

    let all = get_ranked_feed(
        &pool,
        "viewer",
        false,
        FeedWeights::default(),
        REF_TS,
        None,
        "http://test",
        10,
    )
    .await
    .expect("foryou");
    assert_eq!(all.len(), 2);

    let following = get_ranked_feed(
        &pool,
        "viewer",
        true,
        FeedWeights::default(),
        REF_TS,
        None,
        "http://test",
        10,
    )
    .await
    .expect("following");
    assert_eq!(following.len(), 1);
    assert_eq!(following[0].video.id, "v-followed");
    assert_eq!(following[0].video.author.is_following, Some(true));

    let stranger_video = all
        .iter()
        .find(|e| e.video.id == "v-stranger")
        .expect("stranger");
    assert_eq!(stranger_video.video.author.is_following, Some(false));
}

/// Follow boost orders a followed creator's video above an equal one.
#[sqlx::test]
async fn test_follow_boost_ranks_followed_creator_first(pool: SqlitePool) {
    seed_user(&pool, "viewer").await;
    seed_user(&pool, "followed").await;
    seed_user(&pool, "stranger").await;
    seed_video(&pool, "v-a", "stranger", REF_TS - 100, 10).await;
    seed_video(&pool, "v-b", "followed", REF_TS - 100, 10).await;
    seed_follow(&pool, "viewer", "followed", REF_TS - 500).await;

    let feed = get_ranked_feed(
        &pool,
        "viewer",
        false,
        FeedWeights::default(),
        REF_TS,
        None,
        "http://test",
        10,
    )
    .await
    .expect("feed");

    assert_eq!(
        feed[0].video.id, "v-b",
        "followed creator's video ranks first"
    );
}

/// Pagination contract: five videos with identical created_at produce
/// identical scores; paging with the (score,id) keyset must visit every
/// video exactly once. The second page uses the frozen `ref_ts` from the
/// cursor even though a newer video was inserted in between (drift case).
#[sqlx::test]
async fn test_score_pagination_no_duplicates_or_gaps_on_ties(pool: SqlitePool) {
    seed_user(&pool, "viewer").await;
    seed_user(&pool, "creator").await;
    let mut ids = Vec::new();
    for i in 0..5 {
        let id = format!("v{i}");
        seed_video(&pool, &id, "creator", REF_TS - 100, 10).await;
        ids.push(id);
    }

    let page1 = get_ranked_feed(
        &pool,
        "viewer",
        false,
        FeedWeights::default(),
        REF_TS,
        None,
        "http://test",
        2,
    )
    .await
    .expect("page1");
    assert_eq!(page1.len(), 2);
    for pair in page1.windows(2) {
        assert!(
            pair[0].score > pair[1].score
                || (pair[0].score == pair[1].score && pair[0].video.id > pair[1].video.id),
            "page1 must be ordered by (score, id) DESC"
        );
    }

    // Drift case: a new video appears between the requests. The frozen
    // ref_ts in the cursor keeps the keyset consistent.
    seed_video(&pool, "v-new", "creator", REF_TS - 10, 10).await;

    let cursor = ScoreCursor {
        ref_ts: REF_TS,
        score: page1[1].score,
        video_id: page1[1].video.id.clone(),
    };
    let page2 = get_ranked_feed(
        &pool,
        "viewer",
        false,
        FeedWeights::default(),
        REF_TS,
        Some(&cursor),
        "http://test",
        2,
    )
    .await
    .expect("page2");
    let cursor = ScoreCursor {
        ref_ts: REF_TS,
        score: page2[1].score,
        video_id: page2[1].video.id.clone(),
    };
    let page3 = get_ranked_feed(
        &pool,
        "viewer",
        false,
        FeedWeights::default(),
        REF_TS,
        Some(&cursor),
        "http://test",
        2,
    )
    .await
    .expect("page3");

    let mut seen: Vec<String> = page1
        .iter()
        .chain(page2.iter())
        .chain(page3.iter())
        .map(|entry| entry.video.id.clone())
        .collect();
    let count = seen.len();
    seen.sort();
    seen.dedup();
    assert_eq!(count, seen.len(), "no duplicates across pages");
    assert_eq!(
        seen.len(),
        5,
        "all five original videos visited exactly once: {seen:?}"
    );
}

/// `avg_completion` averages only `watch_time` events (inclusive of the
/// division by video duration) and lifts the score.
#[sqlx::test]
async fn test_watch_time_average_uses_watch_time_events(pool: SqlitePool) {
    seed_user(&pool, "viewer").await;
    seed_user(&pool, "creator").await;
    seed_video(&pool, "v-watched", "creator", REF_TS - 100, 10).await;
    seed_video(&pool, "v-plain", "creator", REF_TS - 100, 10).await;
    // 100% completion for v-watched; a view event must not count.
    seed_watch_time(&pool, "viewer", "v-watched", 10_000).await;
    seed_watch_time(&pool, "viewer", "v-watched", 8_000).await;
    sqlx::query!(
        r#"
        INSERT INTO telemetry_events (id, user_id, video_id, event_type, watch_time_ms)
        VALUES (?, 'viewer', 'v-plain', 'view', 9000)
        "#,
        uuid::Uuid::new_v4().to_string()
    )
    .execute(&pool)
    .await
    .expect("seed view event");

    let feed = get_ranked_feed(
        &pool,
        "viewer",
        false,
        FeedWeights::default(),
        REF_TS,
        None,
        "http://test",
        10,
    )
    .await
    .expect("feed");

    assert_eq!(feed[0].video.id, "v-watched");
    // interest/stat terms are zero: score = recency + w_watch*avg_completion
    let recency = 1.0 / (1.0 + 100.0 / 3600.0);
    let expected = recency + 1.5 * 0.9; // (10000+8000)/2 / 10000
    assert!(
        (feed[0].score - expected).abs() < 1e-9,
        "score {} != expected {}",
        feed[0].score,
        expected
    );
}

/// Share links are absolute and built from the configured base.
#[sqlx::test]
async fn test_share_url_is_absolute(pool: SqlitePool) {
    seed_user(&pool, "viewer").await;
    seed_user(&pool, "creator").await;
    seed_video(&pool, "v1", "creator", REF_TS - 100, 10).await;

    let feed = get_ranked_feed(
        &pool,
        "viewer",
        false,
        FeedWeights::default(),
        REF_TS,
        None,
        "https://app.example",
        10,
    )
    .await
    .expect("feed");

    assert_eq!(feed[0].video.share_url, "https://app.example/video/v1");
}

/// Trending tags aggregate over the window and order by summed views.
#[sqlx::test]
async fn test_trending_tags_window_and_order(pool: SqlitePool) {
    seed_user(&pool, "creator").await;
    // Fresh videos inside the 24h window.
    seed_video(&pool, "v1", "creator", REF_TS - 3600, 10).await;
    seed_video(&pool, "v2", "creator", REF_TS - 7200, 10).await;
    // Old video outside the window.
    seed_video(&pool, "v-old", "creator", REF_TS - 48 * 3600, 10).await;

    seed_tag(&pool, "v1", "skate").await;
    seed_tag(&pool, "v2", "skate").await;
    seed_tag(&pool, "v1", "berlin").await;
    seed_tag(&pool, "v-old", "ancient").await;

    seed_stats(&pool, "v1", 100, 0, 0, 0).await;
    seed_stats(&pool, "v2", 30, 0, 0, 0).await;
    seed_stats(&pool, "v-old", 5000, 0, 0, 0).await;

    let trends = get_trending_tags(&pool, REF_TS - 24 * 3600, 10)
        .await
        .expect("trends");

    let tags: Vec<_> = trends.iter().map(|t| t.tag.as_str()).collect();
    assert_eq!(
        tags,
        vec!["skate", "berlin"],
        "ordered by summed views, window excludes old"
    );
    assert_eq!(trends[0].video_count, 2);
    assert_eq!(trends[0].view_count, 130);
    assert_eq!(trends[1].view_count, 100);
}

/// Search matches title, description and tags; keyset pagination on
/// `(created_at, id)` stays duplicate-free for identical timestamps.
#[sqlx::test]
async fn test_search_matches_and_paginates(pool: SqlitePool) {
    seed_user(&pool, "viewer").await;
    seed_user(&pool, "creator").await;
    seed_video(&pool, "v1", "creator", REF_TS - 100, 10).await;
    seed_video(&pool, "v2", "creator", REF_TS - 100, 10).await;
    seed_video(&pool, "v3", "creator", REF_TS - 100, 10).await;
    seed_tag(&pool, "v1", "kickflip").await;
    // v2 matches via description, v3 not at all.
    sqlx::query!("UPDATE videos SET description = 'kickflip tutorial' WHERE id = 'v2'")
        .execute(&pool)
        .await
        .expect("update description");
    sqlx::query!("UPDATE videos SET title = 'Other' WHERE id = 'v3'")
        .execute(&pool)
        .await
        .expect("update title");

    let pattern = "%kickflip%";
    let page1 = search_videos(&pool, "viewer", pattern, None, "http://test", 1)
        .await
        .expect("page1");
    assert_eq!(page1.len(), 1);

    let last = &page1[0];
    let created_at: i64 =
        sqlx::query_scalar!("SELECT created_at FROM videos WHERE id = ?", last.id)
            .fetch_one(&pool)
            .await
            .expect("created_at");
    let page2 = search_videos(
        &pool,
        "viewer",
        pattern,
        Some((created_at, &last.id)),
        "http://test",
        10,
    )
    .await
    .expect("page2");

    let mut ids: Vec<String> = page1
        .iter()
        .chain(page2.iter())
        .map(|v| v.id.clone())
        .collect();
    ids.sort();
    assert_eq!(ids, vec!["v1", "v2"], "both matches, no duplicates");
}

/// Top-5 private accounts: the ranked feed hides a private creator's videos
/// from strangers, but keeps them for the owner and approved followers.
#[sqlx::test]
async fn test_ranked_feed_filters_private_accounts(pool: SqlitePool) {
    seed_user(&pool, "viewer").await;
    seed_user(&pool, "creator").await;
    seed_video(&pool, "v-private", "creator", REF_TS - 100, 10).await;
    seed_private(&pool, "creator").await;

    let stranger_feed = get_ranked_feed(
        &pool,
        "viewer",
        false,
        FeedWeights::default(),
        REF_TS,
        None,
        "http://test",
        10,
    )
    .await
    .expect("stranger feed");
    assert!(
        stranger_feed
            .iter()
            .all(|entry| entry.video.id != "v-private"),
        "strangers must not see private-account videos in the feed"
    );

    seed_follow(&pool, "viewer", "creator", REF_TS - 500).await;
    let follower_feed = get_ranked_feed(
        &pool,
        "viewer",
        false,
        FeedWeights::default(),
        REF_TS,
        None,
        "http://test",
        10,
    )
    .await
    .expect("follower feed");
    assert!(
        follower_feed
            .iter()
            .any(|entry| entry.video.id == "v-private"),
        "approved followers must see the private video"
    );

    let owner_feed = get_ranked_feed(
        &pool,
        "creator",
        false,
        FeedWeights::default(),
        REF_TS,
        None,
        "http://test",
        10,
    )
    .await
    .expect("owner feed");
    assert!(
        owner_feed.iter().any(|entry| entry.video.id == "v-private"),
        "the owner always sees their own videos"
    );
}

/// Search hides private-account hits from strangers; followers get them.
#[sqlx::test]
async fn test_search_filters_private_accounts(pool: SqlitePool) {
    seed_user(&pool, "viewer").await;
    seed_user(&pool, "creator").await;
    seed_video(&pool, "v-private", "creator", REF_TS - 100, 10).await;
    seed_private(&pool, "creator").await;

    let pattern = "%Video%";
    let stranger_hits = search_videos(&pool, "viewer", pattern, None, "http://test", 10)
        .await
        .expect("stranger search");
    assert!(
        stranger_hits.is_empty(),
        "private-account videos must not surface in search"
    );

    seed_follow(&pool, "viewer", "creator", REF_TS - 500).await;
    let follower_hits = search_videos(&pool, "viewer", pattern, None, "http://test", 10)
        .await
        .expect("follower search");
    assert_eq!(follower_hits.len(), 1);
    assert_eq!(follower_hits[0].id, "v-private");
}

/// Saved/liked lists apply the same private-account gate as the feed.
#[sqlx::test]
async fn test_saved_and_liked_lists_filter_private_creators(pool: SqlitePool) {
    seed_user(&pool, "viewer").await;
    seed_user(&pool, "creator").await;
    seed_video(&pool, "v-private", "creator", REF_TS - 100, 10).await;
    seed_private(&pool, "creator").await;
    seed_saved(&pool, "viewer", "v-private", 100).await;
    seed_like(&pool, "viewer", "v-private", 100).await;

    let saved = list_saved_videos(&pool, "viewer", None, "http://test", 10)
        .await
        .expect("saved");
    assert!(
        saved.is_empty(),
        "locked private videos leave the saved list"
    );
    let liked = list_liked_videos(&pool, "viewer", None, "http://test", 10)
        .await
        .expect("liked");
    assert!(
        liked.is_empty(),
        "locked private videos leave the liked list"
    );

    seed_follow(&pool, "viewer", "creator", REF_TS - 500).await;
    let saved = list_saved_videos(&pool, "viewer", None, "http://test", 10)
        .await
        .expect("saved as follower");
    assert_eq!(saved.len(), 1);
    assert_eq!(saved[0].video.id, "v-private");
    let liked = list_liked_videos(&pool, "viewer", None, "http://test", 10)
        .await
        .expect("liked as follower");
    assert_eq!(liked.len(), 1);
    assert_eq!(liked[0].video.id, "v-private");
}

/// The save counter from `video_stats` is exposed on every video DTO:
/// ranked feed, discover search, saved list and liked list.
#[sqlx::test]
async fn test_save_count_is_exposed_in_feed_search_and_lists(pool: SqlitePool) {
    seed_user(&pool, "viewer").await;
    seed_user(&pool, "creator").await;
    seed_video(&pool, "v-counter", "creator", REF_TS - 100, 10).await;
    seed_tag(&pool, "v-counter", "counted").await;
    seed_stats(&pool, "v-counter", 0, 0, 0, 3).await;
    seed_saved(&pool, "viewer", "v-counter", 100).await;
    seed_like(&pool, "viewer", "v-counter", 100).await;

    let feed = get_ranked_feed(
        &pool,
        "viewer",
        false,
        FeedWeights::default(),
        REF_TS,
        None,
        "http://test",
        10,
    )
    .await
    .expect("feed");
    assert_eq!(feed[0].video.saves_count, 3, "feed exposes savesCount");

    let hits = search_videos(&pool, "viewer", "%counted%", None, "http://test", 10)
        .await
        .expect("search");
    assert_eq!(hits[0].saves_count, 3, "search exposes savesCount");

    let saved = list_saved_videos(&pool, "viewer", None, "http://test", 10)
        .await
        .expect("saved list");
    assert_eq!(
        saved[0].video.saves_count, 3,
        "saved list exposes savesCount"
    );

    let liked = list_liked_videos(&pool, "viewer", None, "http://test", 10)
        .await
        .expect("liked list");
    assert_eq!(
        liked[0].video.saves_count, 3,
        "liked list exposes savesCount"
    );
}

/// Trends have no viewer context: private-account videos are excluded
/// entirely.
#[sqlx::test]
async fn test_trending_tags_exclude_private_accounts(pool: SqlitePool) {
    seed_user(&pool, "creator").await;
    seed_video(&pool, "v-private", "creator", REF_TS - 100, 10).await;
    seed_tag(&pool, "v-private", "secret").await;
    seed_private(&pool, "creator").await;

    let trends = get_trending_tags(&pool, REF_TS - 1000, 10)
        .await
        .expect("trends");
    assert!(
        trends.is_empty(),
        "private-account tags must not trend: {trends:?}"
    );
}
