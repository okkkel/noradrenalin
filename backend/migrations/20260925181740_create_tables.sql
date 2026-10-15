-- Create Users Table
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY NOT NULL,
    google_id TEXT NOT NULL UNIQUE,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    picture_url TEXT,
    role TEXT NOT NULL DEFAULT 'user',
    is_banned INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    last_login_at TEXT,
    username TEXT
);

-- Index for fast lookup during Google OAuth login
CREATE INDEX IF NOT EXISTS idx_users_google_id ON users(google_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users(username) WHERE username IS NOT NULL;

-- Create Refresh Tokens Table
CREATE TABLE IF NOT EXISTS refresh_tokens (
    id TEXT PRIMARY KEY NOT NULL,          -- Unique UUID for the token record
    user_id TEXT NOT NULL,                 -- Foreign key referencing the user
    token_hash TEXT NOT NULL UNIQUE,       -- SHA-256 hash of the refresh token (indexed automatically via UNIQUE)
    expires_at TEXT NOT NULL,              -- Expiration date in ISO-8601 UTC format
    revoked INTEGER NOT NULL DEFAULT 0,    -- Soft-deletion flag (0 = active, 1 = revoked)
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- Index for fast user session lookups and efficient foreign key cascade operations
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user_id ON refresh_tokens(user_id);

-- Create Videos Table
CREATE TABLE IF NOT EXISTS videos (
    id TEXT PRIMARY KEY NOT NULL,                         -- UUID as String
    creator_id TEXT NOT NULL,                             -- Foreign key referencing users(id)

    -- Content metadata
    title TEXT NOT NULL,
    description TEXT,
    hashtags TEXT NOT NULL,                             -- JSON Array as text (e.g. '["gaming", "rust"]')
    visibility TEXT NOT NULL DEFAULT 'public',          -- 'public', 'private', 'unlisted'
    allow_comments INTEGER NOT NULL DEFAULT 1,          -- 1 = true, 0 = false
    language TEXT,                                      -- Optional language code
    category TEXT,                                      -- Video category (e.g., 'Pets', 'Tech', 'Food')
    tags TEXT,                                          -- Comma-separated tags

    -- Status & Pipeline
    status TEXT NOT NULL DEFAULT 'pending',             -- 'pending', 'processing', 'ready', 'rejected'
    raw_file_key TEXT NOT NULL,                         -- Temp R2 path for raw video
    hls_playlist_url TEXT,                              -- Final HLS stream URL (null until ready)
    thumbnail_url TEXT,                                 -- Custom or generated thumbnail URL

    -- Stats
    views_count INTEGER NOT NULL DEFAULT 0,
    likes_count INTEGER NOT NULL DEFAULT 0,

    -- Timestamps (Unix epoch seconds matching i64 in Rust)
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,

    FOREIGN KEY(creator_id) REFERENCES users(id) ON DELETE CASCADE
);

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_videos_creator_id ON videos(creator_id);
CREATE INDEX IF NOT EXISTS idx_videos_status ON videos(status);

-- Create Telemetry Events Table
CREATE TABLE IF NOT EXISTS telemetry_events (
    id TEXT PRIMARY KEY NOT NULL,
    user_id TEXT NOT NULL,
    video_id TEXT NOT NULL,
    event_type TEXT NOT NULL,
    watch_time_ms INTEGER DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    FOREIGN KEY(video_id) REFERENCES videos(id) ON DELETE CASCADE,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- Indexes for telemetry queries
CREATE INDEX IF NOT EXISTS idx_telemetry_video_id ON telemetry_events(video_id);
CREATE INDEX IF NOT EXISTS idx_telemetry_user_id ON telemetry_events(user_id);