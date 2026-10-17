-- Terminal upload failures (rejected/failed) must leave no video row and no
-- stored files behind, but the uploader still needs a readable failure status
-- (GET /api/uploads/{id}/status, SSE history). `upload_jobs.video_id` therefore
-- loses its `ON DELETE CASCADE` foreign key to `videos`: the job row (and its
-- event history) survives the deletion of a terminally failed video while the
-- user FK keeps cascading on account deletion.
--
-- SQLite cannot drop a single constraint; both tables are rebuilt. The new
-- event table references `upload_jobs_new` and SQLite renames the reference
-- along with the table (>= 3.25, `legacy_alter_table` off).

CREATE TABLE upload_jobs_new (
    id TEXT PRIMARY KEY,
    video_id TEXT NOT NULL UNIQUE,
    user_id TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued',
    error_message TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);

INSERT INTO upload_jobs_new (id, video_id, user_id, status, error_message, created_at, updated_at)
    SELECT id, video_id, user_id, status, error_message, created_at, updated_at
    FROM upload_jobs;

CREATE TABLE upload_job_events_new (
    job_id TEXT NOT NULL,
    status TEXT NOT NULL,
    detail TEXT,
    at INTEGER NOT NULL,
    FOREIGN KEY(job_id) REFERENCES upload_jobs_new(id) ON DELETE CASCADE
);

INSERT INTO upload_job_events_new (job_id, status, detail, at)
    SELECT job_id, status, detail, at
    FROM upload_job_events;

DROP TABLE upload_job_events;
DROP TABLE upload_jobs;

ALTER TABLE upload_jobs_new RENAME TO upload_jobs;
ALTER TABLE upload_job_events_new RENAME TO upload_job_events;

CREATE INDEX idx_upload_jobs_user ON upload_jobs(user_id, status);
