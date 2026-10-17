-- Wave 4 (agent E1): DB-backed i18n (languages + translations).
--
-- Runtime source of truth: the `translations` table. The JSON catalog under
-- `frontend/src/i18n/catalog.json` is only a seed/authors' source: the startup
-- import inserts missing (key, language) pairs and never overwrites existing
-- rows (DB wins). Timestamps are unix seconds (INTEGER), like the wave-2
-- feature schema. Never edit previous migrations (checksummed); follow-ups go
-- into new files.

CREATE TABLE languages (
    code TEXT PRIMARY KEY NOT NULL,         -- BCP-47: 'en', 'de'
    name TEXT NOT NULL,                     -- 'English', 'Deutsch'
    is_active INTEGER NOT NULL DEFAULT 1,
    is_default INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX idx_languages_default ON languages(is_default) WHERE is_default = 1;

CREATE TABLE translations (
    key TEXT NOT NULL,                      -- dotted: 'nav.for_you'
    language TEXT NOT NULL REFERENCES languages(code) ON DELETE CASCADE,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (key, language)
);

CREATE INDEX idx_translations_language ON translations(language, key);

-- Seed: English is the default and active; Deutsch is active as well.
INSERT INTO languages (code, name, is_active, is_default, created_at) VALUES
    ('en', 'English', 1, 1, CAST(strftime('%s', 'now') AS INTEGER)),
    ('de', 'Deutsch', 1, 0, CAST(strftime('%s', 'now') AS INTEGER));
