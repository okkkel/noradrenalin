"""Unit tests for the bot's SQLite state (stdlib unittest, no extra deps)."""

import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from state import BotState  # noqa: E402


class BotStateTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.state = BotState(os.path.join(self.tmp.name, "state.db"))

    def tearDown(self):
        self.state.close()
        self.tmp.cleanup()

    def test_imported_videos_are_deduplicated(self):
        self.assertFalse(self.state.is_imported("pexels", "1"))
        self.state.add_imported_video("pexels", "1", "creator", "vid", "sw-creator", "Title")
        self.assertTrue(self.state.is_imported("pexels", "1"))

        # Inserting the same source id again is a no-op (UNIQUE constraint).
        self.state.add_imported_video("pexels", "1", "creator", "vid", "sw-creator", "Title")
        self.assertEqual(self.state.stats()["total_videos"], 1)

    def test_creators_are_tracked_per_source(self):
        self.assertIsNone(self.state.get_creator("pexels", "c1"))
        self.state.add_creator("pexels", "c1", "u1", "Name")
        self.assertEqual(self.state.get_creator("pexels", "c1"), "u1")
        self.assertIsNone(self.state.get_creator("pixabay", "c1"))

    def test_runs_record_counts(self):
        run_id = self.state.start_run("pexels")
        self.state.finish_run(run_id, imported=2, skipped=1, errors=0)
        self.assertEqual(self.state.stats()["total_runs"], 1)


if __name__ == "__main__":
    unittest.main()
