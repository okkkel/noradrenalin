-- Wave 2 foundation: saved/bookmarked videos, per-user settings and profile
-- bio + soft-delete. Never edit previous migrations (checksummed); follow-ups
-- go into new files.

-- Saved/bookmarked videos (Wave 2)
CREATE TABLE saved_videos (
    user_id TEXT NOT NULL,
    video_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, video_id),
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY(video_id) REFERENCES videos(id) ON DELETE CASCADE
);
CREATE INDEX idx_saved_videos_user ON saved_videos(user_id, created_at DESC);

-- Per-user settings (Wave 2): DM policy is enforced by the chat feature.
CREATE TABLE user_settings (
    user_id TEXT PRIMARY KEY,
    private_account INTEGER NOT NULL DEFAULT 0,
    dm_policy TEXT NOT NULL DEFAULT 'everyone' CHECK (dm_policy IN ('everyone','friends','nobody')),
    allow_downloads INTEGER NOT NULL DEFAULT 1,
    notify_push INTEGER NOT NULL DEFAULT 1,
    notify_email INTEGER NOT NULL DEFAULT 0,
    notify_mentions INTEGER NOT NULL DEFAULT 1,
    autoplay_muted INTEGER NOT NULL DEFAULT 1,
    updated_at INTEGER NOT NULL,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- Wave 2: profile bio + soft-delete for account removal
ALTER TABLE users ADD COLUMN bio TEXT;
ALTER TABLE users ADD COLUMN deleted_at INTEGER;
