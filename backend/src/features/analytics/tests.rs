use sqlx::SqlitePool;
use uuid::Uuid;

use crate::features::analytics::repository;
use crate::features::analytics::service;
use crate::features::upload::test_support::seed_user;

#[sqlx::test(migrations = "./migrations")]
async fn stats_roll_up_page_views_and_logged_in_users(pool: SqlitePool) {
    let user = Uuid::new_v4();
    seed_user(&pool, user, "Alice").await;
    let user_id = user.to_string();

    repository::insert_page_view(
        &pool,
        "visit-1",
        "hash-a",
        Some(&user_id),
        "/for-you",
        Some("DE"),
        Some("google.com"),
    )
    .await
    .expect("insert logged-in visit");

    repository::insert_page_view(
        &pool,
        "visit-2",
        "hash-b",
        None,
        "/for-you",
        Some("US"),
        None,
    )
    .await
    .expect("insert anonymous visit");

    let stats = repository::load_stats(&pool, 7, 60)
        .await
        .expect("load stats");

    assert_eq!(stats.range_days, 7);
    assert_eq!(stats.daily.len(), 7, "zero days are filled");
    assert_eq!(stats.hourly.len(), 24, "zero hours are filled");
    assert_eq!(stats.totals.page_views, 2);
    assert_eq!(stats.totals.unique_visitors, 2);
    assert_eq!(stats.totals.logged_in_visitors, 1);
    assert_eq!(stats.totals.page_views_today, 2);
    assert_eq!(stats.totals.online_now, 2);
    assert_eq!(stats.totals.logged_in_online, 1);

    let countries: Vec<_> = stats
        .countries
        .iter()
        .map(|country| country.country.as_str())
        .collect();
    assert!(countries.contains(&"DE"));
    assert!(countries.contains(&"US"));

    assert_eq!(stats.recent_users.len(), 1);
    assert_eq!(stats.recent_users[0].id, user_id);
    assert!(stats.recent_users[0].online);

    assert_eq!(
        stats
            .paths
            .iter()
            .find(|path| path.path == "/for-you")
            .map(|path| path.page_views),
        Some(2)
    );
    assert_eq!(
        stats
            .referrers
            .iter()
            .find(|referrer| referrer.host == "google.com")
            .map(|referrer| referrer.page_views),
        Some(1)
    );
}

#[sqlx::test(migrations = "./migrations")]
async fn duplicate_beacon_within_five_seconds_is_ignored(pool: SqlitePool) {
    repository::insert_page_view(&pool, "visit-1", "hash-a", None, "/for-you", None, None)
        .await
        .expect("first insert");
    let inserted =
        repository::insert_page_view(&pool, "visit-2", "hash-a", None, "/for-you", None, None)
            .await
            .expect("duplicate insert");

    assert_eq!(inserted, 0, "StrictMode-style double beacon is deduped");
    let stats = repository::load_stats(&pool, 7, 0).await.expect("stats");
    assert_eq!(stats.totals.page_views, 1);
}

#[sqlx::test(migrations = "./migrations")]
async fn heartbeat_attributes_anonymous_page_view_to_user(pool: SqlitePool) {
    let user = Uuid::new_v4();
    seed_user(&pool, user, "Alice").await;
    let user_id = user.to_string();

    repository::insert_page_view(
        &pool,
        "visit-1",
        "hash-a",
        None,
        "/for-you",
        Some("DE"),
        None,
    )
    .await
    .expect("insert anonymous visit");

    repository::touch_visitor(&pool, "hash-a", Some(&user_id))
        .await
        .expect("heartbeat with auth");

    let stats = repository::load_stats(&pool, 7, 0)
        .await
        .expect("load stats");
    assert_eq!(stats.totals.page_views, 1, "heartbeat does not add a view");
    assert_eq!(stats.totals.logged_in_visitors, 1);
    assert_eq!(stats.totals.logged_in_online, 1);
    assert_eq!(stats.recent_users.len(), 1);
    assert_eq!(stats.recent_users[0].id, user_id);
    assert!(stats.recent_users[0].online);

    // Anonymous heartbeats must not clear the attribution again.
    repository::touch_visitor(&pool, "hash-a", None)
        .await
        .expect("anonymous heartbeat");
    let stats = repository::load_stats(&pool, 7, 0)
        .await
        .expect("load stats");
    assert_eq!(stats.totals.logged_in_visitors, 1);
}

#[sqlx::test(migrations = "./migrations")]
async fn only_admins_pass_the_dashboard_gate(pool: SqlitePool) {
    let user = Uuid::new_v4();
    seed_user(&pool, user, "Alice").await;
    assert!(!service::is_admin(&pool, user).await.expect("role lookup"));

    sqlx::query("UPDATE users SET role = 'admin' WHERE id = ?")
        .bind(user.to_string())
        .execute(&pool)
        .await
        .expect("promote to admin");

    assert!(service::is_admin(&pool, user).await.expect("role lookup"));
}
