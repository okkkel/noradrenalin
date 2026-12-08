-- Notifications (in-app notification inbox).
--
-- One row per recipient (`user_id`). `actor_id` is the user who triggered the
-- notification and is NULL for system/account notifications or when the actor
-- account is deleted (ON DELETE SET NULL). `read_at` is NULL while unread.
CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  kind TEXT NOT NULL,
  video_id TEXT,
  comment_id TEXT,
  conversation_id TEXT,
  read_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notifications_user_created ON notifications(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_user_unread ON notifications(user_id, read_at);
