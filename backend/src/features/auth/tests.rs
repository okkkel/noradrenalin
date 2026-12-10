//! Bootstrap tests for the password-based admin account.
//!
//! The environment (`ADMIN_EMAIL`/`ADMIN_PASSWORD`) is the source of truth and
//! must stay effective across restarts: first boot creates the account, later
//! boots pick up a rotated password, and unrelated admin accounts stay
//! untouched.

use crate::core::config::Config;
use crate::features::auth::{password, repository, service};
use crate::features::interactions::tests::{test_config, test_pool, test_state_with};
use sqlx::SqlitePool;

fn config_with_admin(email: &str, password_raw: &str) -> Config {
    let mut config = test_config();
    config.admin_email = Some(email.to_string());
    config.admin_password = Some(password_raw.to_string());
    config
}

async fn stored_hash(pool: &SqlitePool, email: &str) -> String {
    repository::find_admin_by_email(pool, email)
        .await
        .expect("admin lookup")
        .expect("admin exists")
        .password_hash
}

#[tokio::test]
async fn bootstraps_the_initial_admin() {
    let pool = test_pool().await;
    let state = test_state_with(
        config_with_admin("Admin@Noradrenalin.tech", "initial-secret"),
        pool.clone(),
    )
    .await;

    service::bootstrap_admin_if_needed(&state)
        .await
        .expect("bootstrap");

    let hash = stored_hash(&pool, "admin@noradrenalin.tech").await;
    assert!(password::verify_password("initial-secret", &hash).expect("verify"));
    assert_eq!(
        repository::count_admin_users(&pool).await.expect("count"),
        1
    );
}

#[tokio::test]
async fn applies_a_rotated_password_on_the_next_start() {
    let pool = test_pool().await;

    let initial = test_state_with(
        config_with_admin("admin@noradrenalin.tech", "old-secret"),
        pool.clone(),
    )
    .await;
    service::bootstrap_admin_if_needed(&initial)
        .await
        .expect("initial bootstrap");

    let rotated = test_state_with(
        config_with_admin("admin@noradrenalin.tech", "new-secret"),
        pool.clone(),
    )
    .await;
    service::bootstrap_admin_if_needed(&rotated)
        .await
        .expect("password sync");

    let hash = stored_hash(&pool, "admin@noradrenalin.tech").await;
    assert!(password::verify_password("new-secret", &hash).expect("verify new"));
    assert!(!password::verify_password("old-secret", &hash).expect("verify old"));
    assert_eq!(
        repository::count_admin_users(&pool).await.expect("count"),
        1
    );
}

#[tokio::test]
async fn leaves_unrelated_admin_accounts_alone() {
    let pool = test_pool().await;
    let other_hash = password::hash_password("keep-me").expect("hash");
    repository::create_admin_user(&pool, "other@noradrenalin.tech", "other", &other_hash)
        .await
        .expect("create other admin");

    let state = test_state_with(
        config_with_admin("admin@noradrenalin.tech", "new-secret"),
        pool.clone(),
    )
    .await;
    service::bootstrap_admin_if_needed(&state)
        .await
        .expect("bootstrap");

    assert_eq!(
        stored_hash(&pool, "other@noradrenalin.tech").await,
        other_hash
    );
    assert_eq!(
        repository::count_admin_users(&pool).await.expect("count"),
        1
    );
}
