-- Save counter: `video_stats.save_count` is maintained transactionally by
-- `set_saved` (same pattern as like/share) and exposed in video responses as
-- `savesCount`. Never edit previous migrations (checksummed); follow-ups go
-- into new files.

ALTER TABLE video_stats ADD COLUMN save_count INTEGER NOT NULL DEFAULT 0;

-- Idempotent backfill of existing bookmarks: the UPDATE pulls every existing
-- `video_stats` row to the current COUNT, the INSERT creates missing rows for
-- videos that have saves. Re-running writes the same values / inserts nothing.
UPDATE video_stats
SET save_count = (
        SELECT COUNT(*) FROM saved_videos sv WHERE sv.video_id = video_stats.video_id
    ),
    updated_at = CAST(strftime('%s','now') AS INTEGER);

INSERT INTO video_stats (video_id, save_count, updated_at)
SELECT sv.video_id, COUNT(*), CAST(strftime('%s','now') AS INTEGER)
FROM saved_videos sv
WHERE NOT EXISTS (SELECT 1 FROM video_stats vs WHERE vs.video_id = sv.video_id)
GROUP BY sv.video_id;
