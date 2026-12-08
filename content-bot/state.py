"""State management for the content seeding bot.

Tracks imported videos and creators to ensure idempotency.
"""

import sqlite3
import os
from datetime import datetime, timezone
from pathlib import Path


class BotState:
    """SQLite-backed state for tracking imports."""

    def __init__(self, db_path: str = "bot_state.db"):
        self.db_path = db_path
        self.conn = sqlite3.connect(db_path)
        self.conn.row_factory = sqlite3.Row
        self._init_schema()

    def _init_schema(self):
        self.conn.executescript("""
            CREATE TABLE IF NOT EXISTS imported_videos (
                id INTEGER PRIMARY KEY,
                source TEXT NOT NULL,
                source_id TEXT NOT NULL,
                source_creator_id TEXT,
                swipe_video_id TEXT,
                swipe_creator_id TEXT,
                title TEXT,
                imported_at TEXT NOT NULL,
                UNIQUE(source, source_id)
            );
            CREATE TABLE IF NOT EXISTS imported_creators (
                id INTEGER PRIMARY KEY,
                source TEXT NOT NULL,
                source_creator_id TEXT NOT NULL,
                swipe_user_id TEXT NOT NULL,
                creator_name TEXT,
                UNIQUE(source, source_creator_id)
            );
            CREATE TABLE IF NOT EXISTS runs (
                id INTEGER PRIMARY KEY,
                started_at TEXT NOT NULL,
                finished_at TEXT,
                source TEXT,
                videos_imported INTEGER DEFAULT 0,
                videos_skipped INTEGER DEFAULT 0,
                errors INTEGER DEFAULT 0
            );
        """)
        self.conn.commit()

    def is_imported(self, source: str, source_id: str) -> bool:
        cur = self.conn.execute(
            "SELECT 1 FROM imported_videos WHERE source = ? AND source_id = ?",
            (source, source_id),
        )
        return cur.fetchone() is not None

    def get_creator(self, source: str, source_creator_id: str) -> str | None:
        cur = self.conn.execute(
            "SELECT swipe_user_id FROM imported_creators WHERE source = ? AND source_creator_id = ?",
            (source, source_creator_id),
        )
        row = cur.fetchone()
        return row["swipe_user_id"] if row else None

    def add_creator(self, source: str, source_creator_id: str, swipe_user_id: str, creator_name: str):
        self.conn.execute(
            "INSERT OR IGNORE INTO imported_creators (source, source_creator_id, swipe_user_id, creator_name) VALUES (?, ?, ?, ?)",
            (source, source_creator_id, swipe_user_id, creator_name),
        )
        self.conn.commit()

    def add_imported_video(self, source: str, source_id: str, source_creator_id: str,
                           swipe_video_id: str, swipe_creator_id: str, title: str):
        self.conn.execute(
            "INSERT OR IGNORE INTO imported_videos (source, source_id, source_creator_id, swipe_video_id, swipe_creator_id, title, imported_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
            (source, source_id, source_creator_id, swipe_video_id, swipe_creator_id, title,
             datetime.now(timezone.utc).isoformat()),
        )
        self.conn.commit()

    def start_run(self, source: str) -> int:
        cur = self.conn.execute(
            "INSERT INTO runs (started_at, source) VALUES (?, ?)",
            (datetime.now(timezone.utc).isoformat(), source),
        )
        self.conn.commit()
        return cur.lastrowid

    def finish_run(self, run_id: int, imported: int, skipped: int, errors: int):
        self.conn.execute(
            "UPDATE runs SET finished_at = ?, videos_imported = ?, videos_skipped = ?, errors = ? WHERE id = ?",
            (datetime.now(timezone.utc).isoformat(), imported, skipped, errors, run_id),
        )
        self.conn.commit()

    def close(self):
        self.conn.close()

    def stats(self) -> dict:
        cur = self.conn.execute("SELECT COUNT(*) as c FROM imported_videos")
        total = cur.fetchone()["c"]
        cur = self.conn.execute("SELECT COUNT(*) as c FROM imported_creators")
        creators = cur.fetchone()["c"]
        cur = self.conn.execute("SELECT COUNT(*) as c FROM runs")
        runs = cur.fetchone()["c"]
        return {"total_videos": total, "total_creators": creators, "total_runs": runs}