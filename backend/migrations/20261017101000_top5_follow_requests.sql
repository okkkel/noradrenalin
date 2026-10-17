-- Top-5 #2 (Private account, 2026-10-17): follow requests.
--
-- Directed request rows: `requester_id` wants to follow `target_id`.
-- The PRIMARY KEY (requester_id, target_id) is the unique constraint that makes
-- concurrent duplicate requests impossible in the database (the service opens
-- with INSERT ... ON CONFLICT DO UPDATE, so the race cannot 500). `declined`
-- rows are kept so a re-request re-opens the same row instead of spamming a
-- fresh one; an explicit unfollow/cancel deletes the row (fresh start).
-- Accepted requests materialise into an ordinary `follows` edge (approved
-- follower), which stays the single source of truth for "is following".
CREATE TABLE follow_requests (
    requester_id TEXT NOT NULL,
    target_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','declined')),
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (requester_id, target_id),
    CHECK (requester_id <> target_id),
    FOREIGN KEY(requester_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY(target_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX idx_follow_requests_target ON follow_requests(target_id, status);
