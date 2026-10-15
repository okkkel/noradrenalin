CREATE TABLE user_interests (user_id TEXT NOT NULL, tag TEXT NOT NULL, weight REAL NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL, PRIMARY KEY (user_id, tag),
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE);
CREATE INDEX idx_user_interests_user ON user_interests(user_id);

CREATE TABLE video_stats (video_id TEXT PRIMARY KEY, view_count INTEGER NOT NULL DEFAULT 0,
  like_count INTEGER NOT NULL DEFAULT 0, dislike_count INTEGER NOT NULL DEFAULT 0,
  share_count INTEGER NOT NULL DEFAULT 0, comment_count INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL, FOREIGN KEY(video_id) REFERENCES videos(id) ON DELETE CASCADE);
INSERT INTO video_stats (video_id, view_count, like_count, updated_at)
  SELECT id, views_count, likes_count, CAST(strftime('%s','now') AS INTEGER) FROM videos;

-- Normalized tags: source of truth for feed score / trends / user_interests (Review-Fix #3).
-- JSON1 is only needed for this one-time backfill; validated by a Wave-0 smoke test.
CREATE TABLE video_tags (video_id TEXT NOT NULL, tag TEXT NOT NULL,
  PRIMARY KEY (video_id, tag), FOREIGN KEY(video_id) REFERENCES videos(id) ON DELETE CASCADE);
CREATE INDEX idx_video_tags_tag ON video_tags(tag);
INSERT INTO video_tags (video_id, tag)
  SELECT DISTINCT v.id, LTRIM(LOWER(TRIM(je.value)), '#')
  FROM videos v, json_each(CASE WHEN json_valid(v.hashtags) THEN v.hashtags ELSE '[]' END) je
  WHERE LTRIM(LOWER(TRIM(je.value)), '#') <> '';

CREATE TABLE likes (video_id TEXT NOT NULL, user_id TEXT NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY (video_id, user_id),
  FOREIGN KEY(video_id) REFERENCES videos(id) ON DELETE CASCADE,
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE);
CREATE TABLE dislikes (video_id TEXT NOT NULL, user_id TEXT NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY (video_id, user_id),
  FOREIGN KEY(video_id) REFERENCES videos(id) ON DELETE CASCADE,
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE);
CREATE TABLE shares (id TEXT PRIMARY KEY, video_id TEXT NOT NULL, user_id TEXT, created_at INTEGER NOT NULL,
  FOREIGN KEY(video_id) REFERENCES videos(id) ON DELETE CASCADE);

CREATE TABLE follows (follower_id TEXT NOT NULL, following_id TEXT NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY (follower_id, following_id), CHECK (follower_id <> following_id),
  FOREIGN KEY(follower_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY(following_id) REFERENCES users(id) ON DELETE CASCADE);
CREATE INDEX idx_follows_following ON follows(following_id);

CREATE TABLE friendships (user_low TEXT NOT NULL, user_high TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', requested_by TEXT NOT NULL,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_low, user_high), CHECK (user_low < user_high),
  FOREIGN KEY(user_low) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY(user_high) REFERENCES users(id) ON DELETE CASCADE);

CREATE TABLE comments (id TEXT PRIMARY KEY, video_id TEXT NOT NULL, user_id TEXT NOT NULL, parent_id TEXT,
  body TEXT NOT NULL, image_url TEXT, like_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'visible' CHECK (status IN ('visible','deleted')),
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  FOREIGN KEY(video_id) REFERENCES videos(id) ON DELETE CASCADE,
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE);
CREATE INDEX idx_comments_video ON comments(video_id, created_at);
CREATE TABLE comment_mentions (comment_id TEXT NOT NULL, mentioned_user_id TEXT NOT NULL,
  PRIMARY KEY (comment_id, mentioned_user_id),
  FOREIGN KEY(comment_id) REFERENCES comments(id) ON DELETE CASCADE);
CREATE TABLE comment_likes (comment_id TEXT NOT NULL, user_id TEXT NOT NULL, created_at INTEGER NOT NULL,
  PRIMARY KEY (comment_id, user_id),
  FOREIGN KEY(comment_id) REFERENCES comments(id) ON DELETE CASCADE,
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE);

CREATE TABLE conversations (id TEXT PRIMARY KEY, created_at INTEGER NOT NULL);
CREATE TABLE conversation_members (conversation_id TEXT NOT NULL, user_id TEXT NOT NULL, joined_at INTEGER NOT NULL,
  PRIMARY KEY (conversation_id, user_id),
  FOREIGN KEY(conversation_id) REFERENCES conversations(id) ON DELETE CASCADE);
CREATE TABLE messages (id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL, sender_id TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'text', body TEXT, video_id TEXT, created_at INTEGER NOT NULL,
  FOREIGN KEY(conversation_id) REFERENCES conversations(id) ON DELETE CASCADE,
  FOREIGN KEY(sender_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY(video_id) REFERENCES videos(id) ON DELETE SET NULL);
CREATE INDEX idx_messages_conversation ON messages(conversation_id, created_at);
CREATE TABLE message_receipts (message_id TEXT NOT NULL, user_id TEXT NOT NULL,
  delivered_at INTEGER, read_at INTEGER, PRIMARY KEY (message_id, user_id),
  FOREIGN KEY(message_id) REFERENCES messages(id) ON DELETE CASCADE);

CREATE TABLE upload_jobs (id TEXT PRIMARY KEY, video_id TEXT NOT NULL UNIQUE, user_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued', error_message TEXT,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  FOREIGN KEY(video_id) REFERENCES videos(id) ON DELETE CASCADE,
  FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE);
CREATE INDEX idx_upload_jobs_user ON upload_jobs(user_id, status);
CREATE TABLE upload_job_events (job_id TEXT NOT NULL, status TEXT NOT NULL, detail TEXT, at INTEGER NOT NULL,
  FOREIGN KEY(job_id) REFERENCES upload_jobs(id) ON DELETE CASCADE);
