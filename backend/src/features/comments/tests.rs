//! Backend tests for the comments feature.
//!
//! Reuses the in-memory database helpers from `features::interactions::tests`.

use sqlx::SqlitePool;
use uuid::Uuid;

use crate::core::error::AppError;
use crate::features::comments::error::CommentError;
use crate::features::comments::service::{self, parse_mentions, valid_image_key};
use crate::features::comments::types::{
    CommentSort, CreateCommentRequest, ImagePresignRequest, ListCommentsQuery,
};
use crate::features::interactions::tests::{
    seed_user, seed_video, seed_video_with_creator, test_config, test_env, test_pool,
    test_state_with,
};

/// Raw comment insert with explicit ordering keys for pagination tests.
#[allow(clippy::too_many_arguments)]
async fn insert_raw_comment(
    pool: &SqlitePool,
    id: &str,
    video_id: &str,
    user_id: &str,
    parent_id: Option<&str>,
    body: &str,
    like_count: i64,
    created_at: i64,
) {
    sqlx::query(
        "INSERT INTO comments (id, video_id, user_id, parent_id, body, like_count, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(id)
    .bind(video_id)
    .bind(user_id)
    .bind(parent_id)
    .bind(body)
    .bind(like_count)
    .bind(created_at)
    .bind(created_at)
    .execute(pool)
    .await
    .expect("insert comment");
}

#[test]
fn mention_parsing_is_unicode_safe_and_dedupes_case_insensitively() {
    assert_eq!(
        parse_mentions("hey @lena.moves and @Jörg! cc @LENA.MOVES @  @max."),
        vec!["lena.moves".to_string(), "Jörg".to_string(), "max".to_string()]
    );
    assert_eq!(parse_mentions("mail@web.de is not a mention"), Vec::<String>::new());
    assert_eq!(parse_mentions("@"), Vec::<String>::new());
    assert_eq!(parse_mentions("@@max"), vec!["max".to_string()]);
    assert_eq!(parse_mentions("@max_ @max- @max.!"), vec!["max".to_string()]);
    assert_eq!(
        parse_mentions(&format!("@{}", "a".repeat(65))),
        Vec::<String>::new(),
        "tokens longer than 64 characters are ignored"
    );
}

#[test]
fn image_keys_are_scoped_to_the_owning_user() {
    let user = Uuid::new_v4();
    let other = Uuid::new_v4();

    assert!(valid_image_key(
        &format!("videos/comments/{user}/abc-123.png"),
        user
    ));
    assert!(!valid_image_key(
        &format!("videos/comments/{other}/abc-123.png"),
        user
    ));
    assert!(!valid_image_key(
        &format!("videos/comments/{user}/../{other}/x.png"),
        user
    ));
    assert!(!valid_image_key(&format!("videos/comments/{user}/"), user));
}

#[tokio::test]
async fn mentions_are_stored_and_unknown_usernames_ignored() {
    let (state, pool) = test_env().await;
    let (_, video) = seed_video_with_creator(&pool).await;
    let commenter = seed_user(&pool, None).await;
    let lena = seed_user(&pool, Some("lena.moves")).await;
    let jorg = seed_user(&pool, Some("jörg")).await;

    let response = service::create_comment(
        &state,
        Uuid::parse_str(&commenter).unwrap(),
        &video,
        CreateCommentRequest {
            body: "great clip @JÖRG and @lena.moves + @unknown_person and @Jörg again".to_string(),
            parent_id: None,
            image_object_key: None,
        },
    )
    .await
    .expect("comment created");

    assert_eq!(response.comment_count, 1);
    assert_eq!(response.comment.body, "great clip @JÖRG and @lena.moves + @unknown_person and @Jörg again");

    let mentioned: Vec<String> = sqlx::query_scalar(
        "SELECT mentioned_user_id FROM comment_mentions WHERE comment_id = ? ORDER BY mentioned_user_id",
    )
    .bind(&response.comment.id)
    .fetch_all(&pool)
    .await
    .expect("mentions");

    let mut expected = vec![lena.clone(), jorg.clone()];
    expected.sort();
    assert_eq!(mentioned, expected, "duplicates collapse, unknown users are skipped");
}

#[tokio::test]
async fn create_and_delete_move_the_comment_counter_transactionally() {
    let (state, pool) = test_env().await;
    let (_, video) = seed_video_with_creator(&pool).await;
    let author = seed_user(&pool, None).await;
    let author_uuid = Uuid::parse_str(&author).unwrap();
    let other = Uuid::parse_str(&seed_user(&pool, None).await).unwrap();

    let created = service::create_comment(
        &state,
        author_uuid,
        &video,
        CreateCommentRequest {
            body: "  hello world  ".to_string(),
            parent_id: None,
            image_object_key: None,
        },
    )
    .await
    .expect("create");
    assert_eq!(created.comment.body, "hello world", "body is trimmed");
    assert_eq!(created.comment.author.id, author);
    assert_eq!(created.comment.like_count, 0);
    assert!(!created.comment.liked);
    assert_eq!(created.comment_count, 1);

    // Non-authors cannot delete.
    let forbidden = service::delete_comment(&state, other, &created.comment.id).await;
    assert!(matches!(
        forbidden,
        Err(AppError::Auth(crate::core::error::AuthError::Forbidden))
    ));

    service::delete_comment(&state, author_uuid, &created.comment.id)
        .await
        .expect("delete");

    let count: i64 =
        sqlx::query_scalar("SELECT comment_count FROM video_stats WHERE video_id = ?")
            .bind(&video)
            .fetch_one(&pool)
            .await
            .expect("count");
    assert_eq!(count, 0);

    // Repeating the delete is idempotent for the author.
    service::delete_comment(&state, author_uuid, &created.comment.id)
        .await
        .expect("repeat delete");
    let count: i64 =
        sqlx::query_scalar("SELECT comment_count FROM video_stats WHERE video_id = ?")
            .bind(&video)
            .fetch_one(&pool)
            .await
            .expect("count");
    assert_eq!(count, 0, "repeat delete must not double-decrement");

    // Unknown comment ids are 404.
    assert!(matches!(
        service::delete_comment(&state, author_uuid, "does-not-exist").await,
        Err(AppError::NotFound(_))
    ));
}

#[tokio::test]
async fn create_rejects_invalid_payloads() {
    let (state, pool) = test_env().await;
    let (_, video) = seed_video_with_creator(&pool).await;
    let user = Uuid::parse_str(&seed_user(&pool, None).await).unwrap();

    let empty = service::create_comment(
        &state,
        user,
        &video,
        CreateCommentRequest {
            body: "   ".to_string(),
            parent_id: None,
            image_object_key: None,
        },
    )
    .await;
    assert!(matches!(
        empty,
        Err(CommentError::Api(AppError::Upload(_)))
    ));

    let too_long = service::create_comment(
        &state,
        user,
        &video,
        CreateCommentRequest {
            body: "a".repeat(2001),
            parent_id: None,
            image_object_key: None,
        },
    )
    .await;
    assert!(matches!(
        too_long,
        Err(CommentError::Api(AppError::Upload(_)))
    ));

    // Parent must exist and belong to the same video.
    let other_video = seed_video(&pool, &seed_user(&pool, None).await).await;
    let reply = service::create_comment(
        &state,
        user,
        &other_video,
        CreateCommentRequest {
            body: "reply".to_string(),
            parent_id: Some("missing-parent".to_string()),
            image_object_key: None,
        },
    )
    .await;
    assert!(matches!(reply, Err(CommentError::Api(AppError::Upload(_)))));

    let missing_video = service::create_comment(
        &state,
        user,
        "00000000-0000-0000-0000-000000000000",
        CreateCommentRequest {
            body: "hi".to_string(),
            parent_id: None,
            image_object_key: None,
        },
    )
    .await;
    assert!(matches!(
        missing_video,
        Err(CommentError::Api(AppError::NotFound(_)))
    ));
}

#[tokio::test]
async fn comment_likes_are_idempotent() {
    let (state, pool) = test_env().await;
    let (_, video) = seed_video_with_creator(&pool).await;
    let author = seed_user(&pool, None).await;
    let liker = Uuid::parse_str(&seed_user(&pool, None).await).unwrap();

    let created = service::create_comment(
        &state,
        Uuid::parse_str(&author).unwrap(),
        &video,
        CreateCommentRequest {
            body: "like me".to_string(),
            parent_id: None,
            image_object_key: None,
        },
    )
    .await
    .expect("create");
    let comment_id = created.comment.id.clone();

    let first = service::toggle_comment_like(&state, liker, &comment_id, true)
        .await
        .expect("like");
    assert_eq!((first.like_count, first.liked), (1, true));

    let repeat = service::toggle_comment_like(&state, liker, &comment_id, true)
        .await
        .expect("repeat like");
    assert_eq!((repeat.like_count, repeat.liked), (1, true));

    let removed = service::toggle_comment_like(&state, liker, &comment_id, false)
        .await
        .expect("unlike");
    assert_eq!((removed.like_count, removed.liked), (0, false));

    let repeat_removed = service::toggle_comment_like(&state, liker, &comment_id, false)
        .await
        .expect("repeat unlike");
    assert_eq!((repeat_removed.like_count, repeat_removed.liked), (0, false));

    let rows: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM comment_likes WHERE comment_id = ?")
        .bind(&comment_id)
        .fetch_one(&pool)
        .await
        .expect("rows");
    assert_eq!(rows, 0);

    assert!(matches!(
        service::toggle_comment_like(&state, liker, "missing", true).await,
        Err(AppError::NotFound(_))
    ));
}

#[tokio::test]
async fn list_filters_deleted_counts_replies_and_paginates() {
    let (state, pool) = test_env().await;
    let (creator, video) = seed_video_with_creator(&pool).await;
    let alice = seed_user(&pool, None).await;
    let bob = seed_user(&pool, None).await;
    let viewer = Uuid::parse_str(&creator).unwrap();

    insert_raw_comment(&pool, "c-old", &video, &alice, None, "old", 5, 100).await;
    insert_raw_comment(&pool, "c-mid", &video, &bob, None, "mid", 9, 200).await;
    insert_raw_comment(&pool, "c-new", &video, &alice, None, "new", 9, 300).await;
    insert_raw_comment(&pool, "c-reply", &video, &bob, Some("c-new"), "reply", 0, 350).await;
    insert_raw_comment(&pool, "c-gone", &video, &alice, None, "gone", 99, 400).await;
    sqlx::query("UPDATE comments SET status = 'deleted' WHERE id = 'c-gone'")
        .execute(&pool)
        .await
        .expect("soft delete");

    // `new`: newest first, deleted excluded, replies counted, cursor paginates.
    let page1 = service::list_comments(
        &state,
        viewer,
        &video,
        ListCommentsQuery {
            cursor: None,
            sort: Some(CommentSort::New),
            limit: Some(2),
        },
    )
    .await
    .expect("page 1");
    let ids: Vec<&str> = page1.comments.iter().map(|c| c.id.as_str()).collect();
    assert_eq!(ids, vec!["c-reply", "c-new"]);
    assert_eq!(page1.comments[0].parent_id.as_deref(), Some("c-new"));
    assert_eq!(page1.comments[1].replies_count, 1);
    assert_eq!(page1.next_cursor.as_deref(), Some("300"));

    let page2 = service::list_comments(
        &state,
        viewer,
        &video,
        ListCommentsQuery {
            cursor: page1.next_cursor.clone(),
            sort: Some(CommentSort::New),
            limit: Some(2),
        },
    )
    .await
    .expect("page 2");
    let ids: Vec<&str> = page2.comments.iter().map(|c| c.id.as_str()).collect();
    assert_eq!(ids, vec!["c-mid", "c-old"]);
    assert!(page2.next_cursor.is_none());

    // `top`: most liked first with the composite cursor.
    let top1 = service::list_comments(
        &state,
        viewer,
        &video,
        ListCommentsQuery {
            cursor: None,
            sort: Some(CommentSort::Top),
            limit: Some(2),
        },
    )
    .await
    .expect("top page 1");
    let ids: Vec<&str> = top1.comments.iter().map(|c| c.id.as_str()).collect();
    assert_eq!(ids, vec!["c-new", "c-mid"]);
    assert_eq!(top1.next_cursor.as_deref(), Some("9:200"));

    let top2 = service::list_comments(
        &state,
        viewer,
        &video,
        ListCommentsQuery {
            cursor: top1.next_cursor.clone(),
            sort: Some(CommentSort::Top),
            limit: Some(2),
        },
    )
    .await
    .expect("top page 2");
    let ids: Vec<&str> = top2.comments.iter().map(|c| c.id.as_str()).collect();
    assert_eq!(ids, vec!["c-old", "c-reply"]);
    assert!(top2.next_cursor.is_none());

    // Invalid cursors are a client error.
    assert!(matches!(
        service::list_comments(
            &state,
            viewer,
            &video,
            ListCommentsQuery {
                cursor: Some("not-a-cursor".to_string()),
                sort: Some(CommentSort::New),
                limit: None,
            },
        )
        .await,
        Err(AppError::Upload(_))
    ));

    // Unknown video -> 404.
    assert!(matches!(
        service::list_comments(
            &state,
            viewer,
            "00000000-0000-0000-0000-000000000000",
            ListCommentsQuery {
                cursor: None,
                sort: None,
                limit: None,
            },
        )
        .await,
        Err(AppError::NotFound(_))
    ));
}

#[tokio::test]
async fn image_presign_validates_type_and_size_and_mints_scoped_keys() {
    let (state, pool) = test_env().await;
    let user = Uuid::parse_str(&seed_user(&pool, None).await).unwrap();

    let bad_type = service::presign_image(
        &state,
        user,
        ImagePresignRequest {
            content_type: "image/gif".to_string(),
            size: 1024,
        },
    )
    .await;
    assert!(matches!(
        bad_type,
        Err(AppError::Upload(crate::core::error::UploadError::InvalidContentType(_)))
    ));

    let too_large = service::presign_image(
        &state,
        user,
        ImagePresignRequest {
            content_type: "image/jpeg".to_string(),
            size: 6 * 1024 * 1024,
        },
    )
    .await;
    assert!(matches!(
        too_large,
        Err(AppError::Upload(crate::core::error::UploadError::FileTooLarge(_)))
    ));

    let ok = service::presign_image(
        &state,
        user,
        ImagePresignRequest {
            content_type: "image/PNG; charset=binary".to_string(),
            size: 2048,
        },
    )
    .await
    .expect("presign");
    assert!(ok.object_key.starts_with(&format!("videos/comments/{user}/")));
    assert!(ok.object_key.ends_with(".png"));
    assert!(
        ok.upload_url
            .starts_with("/api/comments/images/local/"),
        "local fallback mode returns the backend path, got {}",
        ok.upload_url
    );
    assert_eq!(ok.expires_in, 3600);
}

#[tokio::test]
async fn rejected_image_is_deleted_and_nothing_is_stored() {
    let tempdir = tempfile::tempdir().expect("tempdir");
    let mut config = test_config();
    config.storage_dir = tempdir.path().to_path_buf();
    config.moderation_allow_fallback = false;
    let pool = test_pool().await;
    let state = test_state_with(config, pool.clone()).await;

    let (_, video) = seed_video_with_creator(&pool).await;
    let user = Uuid::parse_str(&seed_user(&pool, None).await).unwrap();

    // Upload through the local-mode endpoint, then submit for moderation.
    let object_key = format!("videos/comments/{user}/{}.png", Uuid::new_v4());
    service::store_local_image(&state, user, &object_key, b"fake-image-bytes")
        .await
        .expect("local store");
    let stored_path = state.r2_client.local_storage_root().join(&object_key);
    assert!(stored_path.exists());

    let result = service::create_comment(
        &state,
        user,
        &video,
        CreateCommentRequest {
            body: "with image".to_string(),
            parent_id: None,
            image_object_key: Some(object_key.clone()),
        },
    )
    .await;

    assert!(matches!(result, Err(CommentError::ImageRejected)));
    assert!(
        !stored_path.exists(),
        "rejected image object must be deleted"
    );

    let comments: i64 =
        sqlx::query_scalar("SELECT COUNT(*) FROM comments WHERE video_id = ?")
            .bind(&video)
            .fetch_one(&pool)
            .await
            .expect("comments");
    assert_eq!(comments, 0, "nothing may be persisted on rejection");

    // Forged keys never touch another user's object.
    let forged = service::create_comment(
        &state,
        Uuid::new_v4(),
        &video,
        CreateCommentRequest {
            body: "forged".to_string(),
            parent_id: None,
            image_object_key: Some(object_key),
        },
    )
    .await;
    assert!(matches!(
        forged,
        Err(CommentError::Api(AppError::Upload(_)))
    ));
}

#[tokio::test]
async fn safe_image_path_stores_comment_with_public_url() {
    let tempdir = tempfile::tempdir().expect("tempdir");
    let mut config = test_config();
    config.storage_dir = tempdir.path().to_path_buf();
    config.moderation_allow_fallback = true;
    let pool = test_pool().await;
    let state = test_state_with(config, pool.clone()).await;

    let (_, video) = seed_video_with_creator(&pool).await;
    let user = Uuid::parse_str(&seed_user(&pool, None).await).unwrap();

    let object_key = format!("videos/comments/{user}/{}.jpg", Uuid::new_v4());
    service::store_local_image(&state, user, &object_key, b"fake-image-bytes")
        .await
        .expect("local store");

    let response = service::create_comment(
        &state,
        user,
        &video,
        CreateCommentRequest {
            body: "with image".to_string(),
            parent_id: None,
            image_object_key: Some(object_key.clone()),
        },
    )
    .await
    .expect("create with image");

    assert_eq!(response.comment_count, 1);
    let expected_url = state.r2_client.public_url(&object_key);
    assert_eq!(
        response.comment.image_url.as_deref(),
        Some(expected_url.as_str())
    );

    let stored_path = state.r2_client.local_storage_root().join(&object_key);
    assert!(stored_path.exists(), "accepted image stays stored");
}

#[tokio::test]
async fn image_only_comment_is_accepted_but_textless_without_image_is_rejected() {
    let tempdir = tempfile::tempdir().expect("tempdir");
    let mut config = test_config();
    config.storage_dir = tempdir.path().to_path_buf();
    config.moderation_allow_fallback = true;
    let pool = test_pool().await;
    let state = test_state_with(config, pool.clone()).await;

    let (_, video) = seed_video_with_creator(&pool).await;
    let user = Uuid::parse_str(&seed_user(&pool, None).await).unwrap();

    // Whitespace-only text without an image still fails validation.
    let textless = service::create_comment(
        &state,
        user,
        &video,
        CreateCommentRequest {
            body: "   ".to_string(),
            parent_id: None,
            image_object_key: None,
        },
    )
    .await;
    assert!(matches!(
        textless,
        Err(CommentError::Api(AppError::Upload(_)))
    ));

    // With an attached image an empty text body is allowed.
    let object_key = format!("videos/comments/{user}/{}.jpg", Uuid::new_v4());
    service::store_local_image(&state, user, &object_key, b"fake-image-bytes")
        .await
        .expect("local store");

    let response = service::create_comment(
        &state,
        user,
        &video,
        CreateCommentRequest {
            body: String::new(),
            parent_id: None,
            image_object_key: Some(object_key.clone()),
        },
    )
    .await
    .expect("image-only comment");

    assert_eq!(response.comment_count, 1);
    assert_eq!(response.comment.body, "");
    assert_eq!(
        response.comment.image_url.as_deref(),
        Some(state.r2_client.public_url(&object_key).as_str())
    );
}

#[tokio::test]
async fn local_upload_rejects_invalid_keys_and_remote_mode() {
    let tempdir = tempfile::tempdir().expect("tempdir");
    let mut config = test_config();
    config.storage_dir = tempdir.path().to_path_buf();
    let pool = test_pool().await;
    let state = test_state_with(config, pool).await;

    let user = Uuid::parse_str(&seed_user(&state.db, None).await).unwrap();

    let foreign = service::store_local_image(
        &state,
        user,
        &format!("videos/comments/{}/x.png", Uuid::new_v4()),
        b"bytes",
    )
    .await;
    assert!(matches!(foreign, Err(AppError::Upload(_))));

    let empty = service::store_local_image(
        &state,
        user,
        &format!("videos/comments/{user}/x.png"),
        b"",
    )
    .await;
    assert!(matches!(empty, Err(AppError::Upload(_))));
}

/// Service-level guard that the comments feature only ever writes
/// `video_stats.comment_count` (single source of truth).
#[tokio::test]
async fn comment_creation_does_not_touch_legacy_counters() {
    let (state, pool) = test_env().await;
    let (_, video) = seed_video_with_creator(&pool).await;
    let user = Uuid::parse_str(&seed_user(&pool, None).await).unwrap();

    service::create_comment(
        &state,
        user,
        &video,
        CreateCommentRequest {
            body: "hello".to_string(),
            parent_id: None,
            image_object_key: None,
        },
    )
    .await
    .expect("create");

    let legacy: (i64, i64) =
        sqlx::query_as("SELECT views_count, likes_count FROM videos WHERE id = ?")
            .bind(&video)
            .fetch_one(&pool)
            .await
            .expect("legacy counters");
    assert_eq!(legacy, (0, 0), "legacy videos.* counters stay untouched");

    let comment_count: i64 =
        sqlx::query_scalar("SELECT comment_count FROM video_stats WHERE video_id = ?")
            .bind(&video)
            .fetch_one(&pool)
            .await
            .expect("comment count");
    assert_eq!(comment_count, 1);
}

/// Top-5 private accounts: comments of a locked video 404 for non-followers on
/// both list and create; the owner and approved followers keep full access.
#[tokio::test]
async fn comments_are_locked_for_private_account_videos() {
    let (state, pool) = test_env().await;
    let creator = seed_user(&pool, Some("private.creator")).await;
    let creator_uuid = Uuid::parse_str(&creator).unwrap();
    let video = seed_video(&pool, &creator).await;
    sqlx::query(
        "INSERT INTO user_settings (user_id, private_account, updated_at) VALUES (?, 1, 0)",
    )
    .bind(&creator)
    .execute(&pool)
    .await
    .expect("enable private account");
    let stranger = seed_user(&pool, None).await;
    let stranger_uuid = Uuid::parse_str(&stranger).unwrap();

    // A stranger cannot list or create comments on the locked video.
    let locked_list = service::list_comments(
        &state,
        stranger_uuid,
        &video,
        ListCommentsQuery {
            sort: None,
            cursor: None,
            limit: None,
        },
    )
    .await;
    assert!(matches!(locked_list, Err(AppError::NotFound(_))));

    let locked_create = service::create_comment(
        &state,
        stranger_uuid,
        &video,
        CreateCommentRequest {
            body: "let me in".to_string(),
            parent_id: None,
            image_object_key: None,
        },
    )
    .await;
    assert!(matches!(
        locked_create,
        Err(CommentError::Api(AppError::NotFound(_)))
    ));

    // The owner can comment and list.
    service::create_comment(
        &state,
        creator_uuid,
        &video,
        CreateCommentRequest {
            body: "owner here".to_string(),
            parent_id: None,
            image_object_key: None,
        },
    )
    .await
    .expect("owner comment");
    let owner_list = service::list_comments(
        &state,
        creator_uuid,
        &video,
        ListCommentsQuery {
            sort: None,
            cursor: None,
            limit: None,
        },
    )
    .await
    .expect("owner list");
    assert_eq!(owner_list.comments.len(), 1);

    // An approved follower gets access as well.
    sqlx::query("INSERT INTO follows (follower_id, following_id, created_at) VALUES (?, ?, 0)")
        .bind(&stranger)
        .bind(&creator)
        .execute(&pool)
        .await
        .expect("follow edge");
    let follower_list = service::list_comments(
        &state,
        stranger_uuid,
        &video,
        ListCommentsQuery {
            sort: None,
            cursor: None,
            limit: None,
        },
    )
    .await
    .expect("follower list");
    assert_eq!(follower_list.comments.len(), 1);
}
