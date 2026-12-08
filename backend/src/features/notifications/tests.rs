//! Repository/service tests for the notifications feature.
//!
//! Reuses the migrated in-memory SQLite helpers from the interactions tests.

use uuid::Uuid;

use crate::features::comments::service as comments_service;
use crate::features::comments::types::CreateCommentRequest;
use crate::features::interactions::service as interactions_service;
use crate::features::interactions::tests::{seed_user, seed_video, test_env};
use crate::features::interactions::types::Reaction;
use crate::features::notifications::service;
use crate::features::notifications::types::ListNotificationsQuery;
use crate::features::social::service as social_service;

fn user_id(id: &str) -> Uuid {
    Uuid::parse_str(id).expect("seeded ids are UUIDs")
}

#[tokio::test]
async fn insert_list_unread_and_mark_read() {
    let (state, pool) = test_env().await;
    let recipient = seed_user(&pool, Some("recipient")).await;
    let actor = seed_user(&pool, Some("actor")).await;
    let video = seed_video(&pool, &recipient).await;

    service::create_notification(
        &state,
        &recipient,
        Some(&actor),
        "like",
        Some(&video),
        None,
        None,
    )
    .await
    .expect("like notification");
    service::create_notification(&state, &recipient, None, "system", None, None, None)
        .await
        .expect("system notification");

    let page = service::list_notifications(
        &state,
        user_id(&recipient),
        ListNotificationsQuery::default(),
    )
    .await
    .expect("list notifications");
    assert_eq!(page.items.len(), 2);
    assert!(page.next_cursor.is_none());

    let like = page
        .items
        .iter()
        .find(|item| item.kind == "like")
        .expect("like item");
    assert_eq!(like.actor.as_ref().expect("actor").id, actor);
    assert_eq!(like.actor.as_ref().unwrap().display_name, "Test User");
    assert_eq!(like.video_id.as_deref(), Some(video.as_str()));
    assert!(!like.read);

    let system = page
        .items
        .iter()
        .find(|item| item.kind == "system")
        .expect("system item");
    assert!(system.actor.is_none());

    let unread = service::unread_count(&state, user_id(&recipient))
        .await
        .expect("unread count");
    assert_eq!(unread.count, 2);

    service::mark_read(&state, user_id(&recipient), &like.id)
        .await
        .expect("mark one read");
    let unread = service::unread_count(&state, user_id(&recipient))
        .await
        .expect("unread after one read");
    assert_eq!(unread.count, 1);

    // Repeating the read is idempotent.
    service::mark_read(&state, user_id(&recipient), &like.id)
        .await
        .expect("mark one read again");
    let unread = service::unread_count(&state, user_id(&recipient))
        .await
        .expect("unread after repeated read");
    assert_eq!(unread.count, 1);

    service::mark_all_read(&state, user_id(&recipient))
        .await
        .expect("mark all read");
    let unread = service::unread_count(&state, user_id(&recipient))
        .await
        .expect("unread after read-all");
    assert_eq!(unread.count, 0);

    let page = service::list_notifications(
        &state,
        user_id(&recipient),
        ListNotificationsQuery::default(),
    )
    .await
    .expect("list after read-all");
    assert!(page.items.iter().all(|item| item.read));
}

#[tokio::test]
async fn self_notifications_are_skipped() {
    let (state, pool) = test_env().await;
    let user = seed_user(&pool, Some("self")).await;
    let video = seed_video(&pool, &user).await;

    service::create_notification(&state, &user, Some(&user), "like", Some(&video), None, None)
        .await
        .expect("self notification is a no-op");

    let unread = service::unread_count(&state, user_id(&user))
        .await
        .expect("unread count");
    assert_eq!(unread.count, 0);
    let page =
        service::list_notifications(&state, user_id(&user), ListNotificationsQuery::default())
            .await
            .expect("list notifications");
    assert!(page.items.is_empty());
}

#[tokio::test]
async fn mark_read_only_touches_own_rows() {
    let (state, pool) = test_env().await;
    let owner = seed_user(&pool, Some("owner")).await;
    let other = seed_user(&pool, Some("other")).await;

    service::create_notification(&state, &owner, None, "system", None, None, None)
        .await
        .expect("notification");
    let page =
        service::list_notifications(&state, user_id(&owner), ListNotificationsQuery::default())
            .await
            .expect("list");
    let notification_id = &page.items[0].id;

    // Another user must not be able to mark it read.
    service::mark_read(&state, user_id(&other), notification_id)
        .await
        .expect("foreign mark read is a no-op");
    let unread = service::unread_count(&state, user_id(&owner))
        .await
        .expect("owner unread");
    assert_eq!(unread.count, 1);

    service::mark_read(&state, user_id(&owner), notification_id)
        .await
        .expect("owner mark read");
    let unread = service::unread_count(&state, user_id(&owner))
        .await
        .expect("owner unread after read");
    assert_eq!(unread.count, 0);
}

#[tokio::test]
async fn list_pagination_is_stable_and_has_no_duplicates() {
    let (state, pool) = test_env().await;
    let recipient = seed_user(&pool, Some("pager")).await;
    let actor = seed_user(&pool, Some("actor")).await;

    for _ in 0..5 {
        service::create_notification(
            &state,
            &recipient,
            Some(&actor),
            "comment",
            None,
            None,
            None,
        )
        .await
        .expect("notification");
    }

    let mut seen = Vec::new();
    let mut cursor = None;
    loop {
        let page = service::list_notifications(
            &state,
            user_id(&recipient),
            ListNotificationsQuery {
                cursor,
                limit: Some(2),
            },
        )
        .await
        .expect("page");
        seen.extend(page.items.into_iter().map(|item| item.id));
        cursor = page.next_cursor;
        if cursor.is_none() {
            break;
        }
    }

    assert_eq!(seen.len(), 5);
    let unique: std::collections::HashSet<_> = seen.iter().collect();
    assert_eq!(unique.len(), 5, "pages must not repeat notifications");
}

#[tokio::test]
async fn like_hook_notifies_the_creator_once() {
    let (state, pool) = test_env().await;
    let creator = seed_user(&pool, Some("creator")).await;
    let liker = seed_user(&pool, Some("liker")).await;
    let video = seed_video(&pool, &creator).await;

    interactions_service::toggle_reaction(&state, user_id(&liker), &video, Reaction::Like, true)
        .await
        .expect("like");
    // A repeated idempotent like must not create a second notification.
    interactions_service::toggle_reaction(&state, user_id(&liker), &video, Reaction::Like, true)
        .await
        .expect("repeat like");

    // Liking your own video never notifies yourself.
    interactions_service::toggle_reaction(&state, user_id(&creator), &video, Reaction::Like, true)
        .await
        .expect("self like");

    let page =
        service::list_notifications(&state, user_id(&creator), ListNotificationsQuery::default())
            .await
            .expect("creator notifications");
    assert_eq!(page.items.len(), 1);
    assert_eq!(page.items[0].kind, "like");
    assert_eq!(page.items[0].video_id.as_deref(), Some(video.as_str()));
    assert_eq!(page.items[0].actor.as_ref().expect("actor").id, liker);
}

#[tokio::test]
async fn comment_hook_notifies_creator_and_mentions_respect_settings() {
    let (state, pool) = test_env().await;
    let creator = seed_user(&pool, Some("creator")).await;
    let commenter = seed_user(&pool, Some("commenter")).await;
    let mentioned = seed_user(&pool, Some("mentioned")).await;
    let muted = seed_user(&pool, Some("muted")).await;
    let video = seed_video(&pool, &creator).await;

    sqlx::query(
        "INSERT INTO user_settings (user_id, notify_mentions, updated_at) VALUES (?, 0, 0)",
    )
    .bind(&muted)
    .execute(&pool)
    .await
    .expect("mute mentions");

    let response = comments_service::create_comment(
        &state,
        user_id(&commenter),
        &video,
        CreateCommentRequest {
            body: "hi @mentioned and @muted".to_string(),
            parent_id: None,
            image_url: None,
        },
    )
    .await
    .expect("create comment");
    let comment_id = response.comment.id;

    let creator_page =
        service::list_notifications(&state, user_id(&creator), ListNotificationsQuery::default())
            .await
            .expect("creator notifications");
    let comment = creator_page
        .items
        .iter()
        .find(|item| item.kind == "comment")
        .expect("comment notification");
    assert_eq!(comment.video_id.as_deref(), Some(video.as_str()));
    assert_eq!(comment.comment_id.as_deref(), Some(comment_id.as_str()));

    let mentioned_page = service::list_notifications(
        &state,
        user_id(&mentioned),
        ListNotificationsQuery::default(),
    )
    .await
    .expect("mention notification");
    assert_eq!(mentioned_page.items.len(), 1);
    assert_eq!(mentioned_page.items[0].kind, "mention");
    assert_eq!(
        mentioned_page.items[0].comment_id.as_deref(),
        Some(comment_id.as_str())
    );

    let muted_page =
        service::list_notifications(&state, user_id(&muted), ListNotificationsQuery::default())
            .await
            .expect("muted notifications");
    assert!(
        muted_page.items.is_empty(),
        "notify_mentions = 0 must suppress mention notifications"
    );
}

#[tokio::test]
async fn social_hooks_emit_the_expected_kinds() {
    let (state, pool) = test_env().await;
    let follower = seed_user(&pool, Some("follower")).await;
    let private_target = seed_user(&pool, Some("private_target")).await;
    let public_target = seed_user(&pool, Some("public_target")).await;

    sqlx::query(
        "INSERT INTO user_settings (user_id, private_account, updated_at) VALUES (?, 1, 0)",
    )
    .bind(&private_target)
    .execute(&pool)
    .await
    .expect("enable private account");

    social_service::follow_user(&pool, &follower, &private_target)
        .await
        .expect("private follow");
    let page = service::list_notifications(
        &state,
        user_id(&private_target),
        ListNotificationsQuery::default(),
    )
    .await
    .expect("follow request notification");
    assert_eq!(page.items.len(), 1);
    assert_eq!(page.items[0].kind, "followRequest");
    assert_eq!(page.items[0].actor.as_ref().expect("actor").id, follower);

    social_service::accept_follow_request(&pool, &private_target, &follower)
        .await
        .expect("accept follow");
    let page = service::list_notifications(
        &state,
        user_id(&follower),
        ListNotificationsQuery::default(),
    )
    .await
    .expect("follow accepted notification");
    assert!(page.items.iter().any(|item| {
        item.kind == "followAccepted"
            && item
                .actor
                .as_ref()
                .is_some_and(|actor| actor.id == private_target)
    }));

    social_service::follow_user(&pool, &follower, &public_target)
        .await
        .expect("public follow");
    let page = service::list_notifications(
        &state,
        user_id(&public_target),
        ListNotificationsQuery::default(),
    )
    .await
    .expect("follow notification");
    assert!(page.items.iter().any(|item| item.kind == "follow"));

    social_service::request_friend(&pool, &follower, &public_target)
        .await
        .expect("friend request");
    let page = service::list_notifications(
        &state,
        user_id(&public_target),
        ListNotificationsQuery::default(),
    )
    .await
    .expect("friend request notification");
    assert!(page.items.iter().any(|item| item.kind == "friendRequest"));

    social_service::accept_friend_request(&pool, &public_target, &follower)
        .await
        .expect("accept friend request");
    let page = service::list_notifications(
        &state,
        user_id(&follower),
        ListNotificationsQuery::default(),
    )
    .await
    .expect("friend accepted notification");
    assert!(page.items.iter().any(|item| item.kind == "friendAccepted"));
}
