-- Privacy-friendly visitor analytics.
--
-- No raw IP addresses are stored: `visitor_hash` is an HMAC over the UTC day,
-- the client IP and the user agent, keyed with the deployment secret. It is
-- stable within one UTC day (daily unique visitors) but not linkable across
-- days. `first_seen_at` marks the page view, `last_seen_at` is refreshed by
-- the 60s heartbeat and drives the "online now" count.
CREATE TABLE IF NOT EXISTS site_visits (
    id TEXT PRIMARY KEY NOT NULL,
    visitor_hash TEXT NOT NULL,
    user_id TEXT,
    path TEXT NOT NULL,
    country TEXT,
    referrer_host TEXT,
    first_seen_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    last_seen_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_site_visits_first_seen ON site_visits(first_seen_at);
CREATE INDEX IF NOT EXISTS idx_site_visits_last_seen ON site_visits(last_seen_at);
CREATE INDEX IF NOT EXISTS idx_site_visits_visitor ON site_visits(visitor_hash);
CREATE INDEX IF NOT EXISTS idx_site_visits_user ON site_visits(user_id);
