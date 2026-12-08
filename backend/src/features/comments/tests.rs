//! Backend tests for the comments feature.
//!
//! Reuses the in-memory database helpers from `features::interactions::tests`.

use sqlx::SqlitePool;
#[cfg(feature = "moderation")]
use std::sync::Arc;
use uuid::Uuid;

use crate::core::error::AppError;
use crate::core::types::MediaUploadMode;
use crate::features::comments::error::CommentError;
use crate::features::comments::service::{self, parse_mentions, valid_comment_image_key};
use crate::features::comments::types::{
    CommentImagePresignRequest, CommentSort, CreateCommentRequest, ListCommentsQuery,
    MAX_COMMENT_IMAGE_BYTES,
};
#[cfg(feature = "moderation")]
use crate::features::interactions::tests::{FakeImageInspector, test_state_with_moderator};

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
        vec![
            "lena.moves".to_string(),
            "Jörg".to_string(),
            "max".to_string()
        ]
    );
    assert_eq!(
        parse_mentions("mail@web.de is not a mention"),
        Vec::<String>::new()
    );
    assert_eq!(parse_mentions("@"), Vec::<String>::new());
    assert_eq!(parse_mentions("@@max"), vec!["max".to_string()]);
    assert_eq!(
        parse_mentions("@max_ @max- @max.!"),
        vec!["max".to_string()]
    );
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

    assert!(valid_comment_image_key(
        &format!("comments/{user}/abc-123.png"),
        user
    ));
    assert!(!valid_comment_image_key(
        &format!("comments/{other}/abc-123.png"),
        user
    ));
    assert!(!valid_comment_image_key(
        &format!("comments/{user}/../{other}/x.png"),
        user
    ));
    assert!(!valid_comment_image_key(&format!("comments/{user}/"), user));
    assert!(!valid_comment_image_key(
        &format!("videos/comments/{user}/x.png"),
        user
    ));
    assert!(!valid_comment_image_key(
        &format!("avatars/{user}/x.png"),
        user
    ));
}

#[test]
fn create_request_accepts_body_and_content_aliases() {
    // Frontend WIP sends `{ content, imageUrl }`; the canonical wire name of
    // the comment DTO is `body`. Both must deserialize, serialization stays
    // `body`.
    let from_content: CreateCommentRequest = serde_json::from_value(serde_json::json!({
        "content": "hello",
        "imageUrl": "/media/comments/u/x.jpg"
    }))
    .expect("content alias");
    assert_eq!(from_content.body, "hello");
    assert_eq!(
        from_content.image_url.as_deref(),
        Some("/media/comments/u/x.jpg")
    );

    let from_body: CreateCommentRequest =
        serde_json::from_value(serde_json::json!({ "body": "hi" })).expect("body");
    assert_eq!(from_body.body, "hi");
    assert_eq!(from_body.image_url, None);

    let serialized = serde_json::to_value(&from_body).expect("serialize");
    assert_eq!(serialized["body"], "hi");
    assert_eq!(serialized["imageUrl"], serde_json::Value::Null);
    assert!(serialized.get("content").is_none());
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
            image_url: None,
        },
    )
    .await
    .expect("comment created");

    assert_eq!(response.comment_count, 1);
    assert_eq!(
        response.comment.body,
        "great clip @JÖRG and @lena.moves + @unknown_person and @Jörg again"
    );

    let mentioned: Vec<String> = sqlx::query_scalar(
        "SELECT mentioned_user_id FROM comment_mentions WHERE comment_id = ? ORDER BY mentioned_user_id",
    )
    .bind(&response.comment.id)
    .fetch_all(&pool)
    .await
    .expect("mentions");

    let mut expected = vec![lena.clone(), jorg.clone()];
    expected.sort();
    assert_eq!(
        mentioned, expected,
        "duplicates collapse, unknown users are skipped"
    );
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
            image_url: None,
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

    let count: i64 = sqlx::query_scalar("SELECT comment_count FROM video_stats WHERE video_id = ?")
        .bind(&video)
        .fetch_one(&pool)
        .await
        .expect("count");
    assert_eq!(count, 0);

    // Repeating the delete is idempotent for the author.
    service::delete_comment(&state, author_uuid, &created.comment.id)
        .await
        .expect("repeat delete");
    let count: i64 = sqlx::query_scalar("SELECT comment_count FROM video_stats WHERE video_id = ?")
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
            image_url: None,
        },
    )
    .await;
    assert!(matches!(empty, Err(CommentError::Api(AppError::Upload(_)))));

    let too_long = service::create_comment(
        &state,
        user,
        &video,
        CreateCommentRequest {
            body: "a".repeat(2001),
            parent_id: None,
            image_url: None,
        },
    )
    .await;
    assert!(matches!(
        too_long,
        Err(CommentError::Api(AppError::Upload(_)))
    ));

    // `imageUrl` follows the avatar/banner rules: absolute http(s) or `/…`.
    for bad_url in [
        "javascript:alert(1)",
        "ftp://cdn.example.com/x.png",
        "data:image/png;base64,AAAA",
        "relative-without-slash.png",
    ] {
        let result = service::create_comment(
            &state,
            user,
            &video,
            CreateCommentRequest {
                body: "with image".to_string(),
                parent_id: None,
                image_url: Some(bad_url.to_string()),
            },
        )
        .await;
        assert!(
            matches!(result, Err(CommentError::Api(AppError::Upload(_)))),
            "'{bad_url}' must be rejected"
        );
    }

    let oversized_url = service::create_comment(
        &state,
        user,
        &video,
        CreateCommentRequest {
            body: "with image".to_string(),
            parent_id: None,
            image_url: Some(format!("/{}", "a".repeat(512))),
        },
    )
    .await;
    assert!(matches!(
        oversized_url,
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
            image_url: None,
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
            image_url: None,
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
            image_url: None,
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
    assert_eq!(
        (repeat_removed.like_count, repeat_removed.liked),
        (0, false)
    );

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
    insert_raw_comment(
        &pool,
        "c-reply",
        &video,
        &bob,
        Some("c-new"),
        "reply",
        0,
        350,
    )
    .await;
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
        CommentImagePresignRequest {
            content_type: "image/gif".to_string(),
            file_size: 1024,
        },
    )
    .await;
    assert!(matches!(
        bad_type,
        Err(AppError::Upload(
            crate::core::error::UploadError::InvalidContentType(_)
        ))
    ));

    for bad_size in [0, -1, MAX_COMMENT_IMAGE_BYTES + 1] {
        let too_large = service::presign_image(
            &state,
            user,
            CommentImagePresignRequest {
                content_type: "image/jpeg".to_string(),
                file_size: bad_size,
            },
        )
        .await;
        assert!(
            matches!(
                too_large,
                Err(AppError::Upload(
                    crate::core::error::UploadError::FileTooLarge(_)
                ))
            ),
            "fileSize {bad_size} must be rejected"
        );
    }

    let ok = service::presign_image(
        &state,
        user,
        CommentImagePresignRequest {
            content_type: "image/PNG; charset=binary".to_string(),
            file_size: MAX_COMMENT_IMAGE_BYTES,
        },
    )
    .await
    .expect("presign");
    assert_eq!(ok.mode, MediaUploadMode::Local);
    assert!(ok.key.starts_with(&format!("comments/{user}/")));
    assert!(ok.key.ends_with(".png"));
    let expected_upload_url = format!("/api/comment-images/local/{}", ok.key);
    assert_eq!(ok.upload_url.as_deref(), Some(expected_upload_url.as_str()));
    assert_eq!(
        ok.public_url,
        format!("http://localhost:8000/media/{}", ok.key)
    );
}

#[tokio::test]
async fn remote_presign_returns_signed_url_and_remote_public_url() {
    let mut config = test_config();
    config.r2_endpoint_url = Some("http://localhost:9000".to_string());
    config.r2_access_key_id = Some("test-key".to_string());
    config.r2_secret_access_key = Some("test-secret".to_string());
    config.r2_public_url_prefix = "https://cdn.example.com".to_string();
    let pool = test_pool().await;
    let state = test_state_with(config, pool.clone()).await;
    assert!(state.r2_client.is_remote());
    let user = Uuid::parse_str(&seed_user(&pool, None).await).unwrap();

    let presigned = service::presign_image(
        &state,
        user,
        CommentImagePresignRequest {
            content_type: "image/webp".to_string(),
            file_size: 2048,
        },
    )
    .await
    .expect("remote presign");

    assert_eq!(presigned.mode, MediaUploadMode::Remote);
    assert!(presigned.key.starts_with(&format!("comments/{user}/")));
    assert!(presigned.key.ends_with(".webp"));
    let upload_url = presigned.upload_url.expect("presigned S3 URL");
    assert!(
        upload_url.starts_with("http"),
        "remote mode must return an absolute URL, got {upload_url}"
    );
    assert!(
        upload_url.contains(&presigned.key),
        "presigned URL must address the minted key: {upload_url}"
    );
    assert_eq!(
        presigned.public_url,
        format!("https://cdn.example.com/{}", presigned.key)
    );
}

#[tokio::test]
async fn local_upload_rejects_invalid_keys_and_payloads() {
    let tempdir = tempfile::tempdir().expect("tempdir");
    let mut config = test_config();
    config.storage_dir = tempdir.path().to_path_buf();
    let pool = test_pool().await;
    let state = test_state_with(config, pool.clone()).await;
    let user = Uuid::parse_str(&seed_user(&pool, None).await).unwrap();

    // Foreign user, legacy video-comment prefix, traversal, non-comment keys,
    // and empty key suffixes are all rejected.
    for key in [
        format!("comments/{}/x.png", Uuid::new_v4()),
        format!("videos/comments/{user}/x.png"),
        format!("comments/{user}/../{}/x.png", Uuid::new_v4()),
        format!("avatars/{user}/x.png"),
        format!("comments/{user}/"),
    ] {
        let result = service::store_local_image(&state, user, &key, b"bytes").await;
        assert!(
            matches!(result, Err(CommentError::Api(AppError::Upload(_)))),
            "'{key}' must be rejected"
        );
    }

    let key = format!("comments/{user}/x.png");
    let empty = service::store_local_image(&state, user, &key, b"").await;
    assert!(matches!(empty, Err(CommentError::Api(AppError::Upload(_)))));

    let oversized = vec![0u8; (MAX_COMMENT_IMAGE_BYTES + 1) as usize];
    let too_large = service::store_local_image(&state, user, &key, &oversized).await;
    assert!(matches!(
        too_large,
        Err(CommentError::Api(AppError::Upload(
            crate::core::error::UploadError::FileTooLarge(_)
        )))
    ));

    assert!(
        !tempdir.path().join(&key).exists(),
        "rejected uploads must not leave files behind"
    );
}

#[tokio::test]
async fn local_upload_is_rejected_when_r2_is_configured() {
    let tempdir = tempfile::tempdir().expect("tempdir");
    let mut config = test_config();
    config.storage_dir = tempdir.path().to_path_buf();
    config.r2_endpoint_url = Some("http://localhost:9000".to_string());
    config.r2_access_key_id = Some("test-key".to_string());
    config.r2_secret_access_key = Some("test-secret".to_string());
    let pool = test_pool().await;
    let state = test_state_with(config, pool.clone()).await;
    assert!(state.r2_client.is_remote());

    let user = Uuid::parse_str(&seed_user(&pool, None).await).unwrap();
    let key = format!("comments/{user}/x.png");
    let result = service::store_local_image(&state, user, &key, b"bytes").await;
    assert!(matches!(
        result,
        Err(CommentError::Api(AppError::Upload(_)))
    ));
    assert!(
        !tempdir.path().join(&key).exists(),
        "remote mode must not write into the local storage root"
    );
}

/// Moderation runs before the write: a rejected image answers
/// `422 image_rejected` and a pre-existing object under the key is removed.
#[cfg(feature = "moderation")]
#[tokio::test]
async fn local_upload_moderation_rejects_unsafe_images() {
    let tempdir = tempfile::tempdir().expect("tempdir");
    let mut config = test_config();
    config.storage_dir = tempdir.path().to_path_buf();
    let pool = test_pool().await;
    let state = test_state_with_moderator(
        config,
        pool.clone(),
        Arc::new(FakeImageInspector::rejecting()),
    )
    .await;
    let user = Uuid::parse_str(&seed_user(&pool, None).await).unwrap();
    let key = format!("comments/{user}/{}.jpg", Uuid::new_v4());

    // Simulate a reused key: a previously accepted object exists.
    let path = tempdir.path().join(&key);
    tokio::fs::create_dir_all(path.parent().unwrap())
        .await
        .expect("dirs");
    tokio::fs::write(&path, b"previously-safe")
        .await
        .expect("seed object");

    let result = service::store_local_image(&state, user, &key, b"unsafe-bytes").await;
    assert!(matches!(result, Err(CommentError::ImageRejected)));
    assert!(
        !path.exists(),
        "the object under a rejected key must be removed"
    );
}

/// An inspection error fails closed (no model decision → no storage).
#[cfg(feature = "moderation")]
#[tokio::test]
async fn local_upload_moderation_errors_fail_closed() {
    let tempdir = tempfile::tempdir().expect("tempdir");
    let mut config = test_config();
    config.storage_dir = tempdir.path().to_path_buf();
    let pool = test_pool().await;
    let state = test_state_with_moderator(
        config,
        pool.clone(),
        Arc::new(FakeImageInspector::failing()),
    )
    .await;
    let user = Uuid::parse_str(&seed_user(&pool, None).await).unwrap();
    let key = format!("comments/{user}/x.jpg");

    let result = service::store_local_image(&state, user, &key, b"bytes").await;
    assert!(matches!(result, Err(CommentError::ImageRejected)));
    assert!(!tempdir.path().join(&key).exists());
}

/// Safe verdicts store; a moderator without an image model is the documented
/// skip (accept) — while `moderator = None` + fallback is covered by the
/// roundtrip test above.
#[cfg(feature = "moderation")]
#[tokio::test]
async fn local_upload_moderation_stores_safe_images_and_skips_model_less_inspectors() {
    let tempdir = tempfile::tempdir().expect("tempdir");
    let mut config = test_config();
    config.storage_dir = tempdir.path().to_path_buf();
    let pool = test_pool().await;
    let user = Uuid::parse_str(&seed_user(&pool, None).await).unwrap();

    let safe_key = format!("comments/{user}/safe.jpg");
    let safe = test_state_with_moderator(
        config.clone(),
        pool.clone(),
        Arc::new(FakeImageInspector::accepting()),
    )
    .await;
    service::store_local_image(&safe, user, &safe_key, b"safe-bytes")
        .await
        .expect("safe image is stored");

    let skip_key = format!("comments/{user}/skip.jpg");
    let skipping = test_state_with_moderator(
        config,
        pool.clone(),
        Arc::new(FakeImageInspector {
            has_model: false,
            decision: Ok(None),
        }),
    )
    .await;
    service::store_local_image(&skipping, user, &skip_key, b"skip-bytes")
        .await
        .expect("model-less inspector skips and stores");

    assert!(tempdir.path().join(&safe_key).exists());
    assert!(tempdir.path().join(&skip_key).exists());
}

/// Frozen 422 body of a moderation rejection.
#[cfg(feature = "moderation")]
#[tokio::test]
async fn moderation_rejection_uses_the_frozen_422_body() {
    use axum::http::StatusCode;
    use axum::response::IntoResponse;

    let response = CommentError::ImageRejected.into_response();
    assert_eq!(response.status(), StatusCode::UNPROCESSABLE_ENTITY);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("body");
    assert_eq!(body.as_ref(), br#"{"error":"image_rejected"}"#);
}

#[tokio::test]
async fn presign_local_upload_create_and_list_roundtrip() {
    let tempdir = tempfile::tempdir().expect("tempdir");
    let mut config = test_config();
    config.storage_dir = tempdir.path().to_path_buf();
    let pool = test_pool().await;
    let state = test_state_with(config, pool.clone()).await;
    let (_, video) = seed_video_with_creator(&pool).await;
    let user = Uuid::parse_str(&seed_user(&pool, None).await).unwrap();

    // 1. Presign mints a user-scoped key and the local upload target.
    let presigned = service::presign_image(
        &state,
        user,
        CommentImagePresignRequest {
            content_type: "image/jpeg".to_string(),
            file_size: 4096,
        },
    )
    .await
    .expect("presign");
    assert_eq!(presigned.mode, MediaUploadMode::Local);

    // 2. The local PUT writes under `storage/comments/…` with the same key.
    service::store_local_image(&state, user, &presigned.key, b"fake-jpeg-bytes")
        .await
        .expect("local store");
    let stored = tempdir.path().join(&presigned.key);
    assert!(stored.exists(), "file must land at storage/comments/…");
    assert_eq!(
        tokio::fs::read(&stored).await.expect("read"),
        b"fake-jpeg-bytes"
    );

    // 3. `/media/comments` serves it, so the public URL is persisted as-is.
    assert_eq!(
        presigned.public_url,
        format!("http://localhost:8000/media/{}", presigned.key)
    );
    let created = service::create_comment(
        &state,
        user,
        &video,
        CreateCommentRequest {
            body: "  with image  ".to_string(),
            parent_id: None,
            image_url: Some(presigned.public_url.clone()),
        },
    )
    .await
    .expect("create with image");
    assert_eq!(created.comment_count, 1);
    assert_eq!(
        created.comment.image_url.as_deref(),
        Some(presigned.public_url.as_str())
    );

    // 4. The list returns the stored image URL unchanged.
    let page = service::list_comments(
        &state,
        user,
        &video,
        ListCommentsQuery {
            cursor: None,
            sort: None,
            limit: None,
        },
    )
    .await
    .expect("list");
    assert_eq!(page.comments.len(), 1);
    assert_eq!(page.comments[0].body, "with image");
    assert_eq!(
        page.comments[0].image_url.as_deref(),
        Some(presigned.public_url.as_str())
    );
}

#[tokio::test]
async fn image_only_comment_is_accepted_but_textless_without_image_is_rejected() {
    let (state, pool) = test_env().await;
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
            image_url: None,
        },
    )
    .await;
    assert!(matches!(
        textless,
        Err(CommentError::Api(AppError::Upload(_)))
    ));

    // With an attached image an empty text body is allowed.
    let image_url = format!("/media/comments/{user}/{}.jpg", Uuid::new_v4());
    let response = service::create_comment(
        &state,
        user,
        &video,
        CreateCommentRequest {
            body: String::new(),
            parent_id: None,
            image_url: Some(image_url.clone()),
        },
    )
    .await
    .expect("image-only comment");

    assert_eq!(response.comment_count, 1);
    assert_eq!(response.comment.body, "");
    assert_eq!(
        response.comment.image_url.as_deref(),
        Some(image_url.as_str())
    );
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
            image_url: None,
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
            image_url: None,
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
            image_url: None,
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
