-- Pre-computed feed ranking scores per video (Phase 1 of feed ranking).
CREATE TABLE IF NOT EXISTS video_scores (
    video_id TEXT PRIMARY KEY NOT NULL,
    quality_score REAL NOT NULL DEFAULT 0,
    completion_score REAL NOT NULL DEFAULT 0,
    trending_score REAL NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL DEFAULT (CAST(strftime('%s', 'now') AS INTEGER))
);

CREATE INDEX IF NOT EXISTS idx_video_scores_updated_at ON video_scores (updated_at);
CREATE INDEX IF NOT EXISTS idx_video_scores_trending ON video_scores (trending_score);