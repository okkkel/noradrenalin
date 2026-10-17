-- Top-5 #1 (Playback, 2026-10-17): persisted autoplay + loop toggles.
--
-- Defaults follow short-video app conventions (TikTok/Instagram feeds autoplay
-- and short clips loop by default): autoplay = 1 (on), loop = 1 (on).
-- `autoplay_muted` (existing) stays the "start muted" option and is the guard
-- against unexpected audio on autoplay.
-- Never edit earlier migrations (checksummed); follow-ups go into new files.
ALTER TABLE user_settings ADD COLUMN autoplay INTEGER NOT NULL DEFAULT 1;
ALTER TABLE user_settings ADD COLUMN loop INTEGER NOT NULL DEFAULT 1;
