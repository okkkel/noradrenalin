"""Behaviour tests for the import loop (stdlib unittest, no network)."""

import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from importer import Importer  # noqa: E402
from sources.base import VideoMetadata  # noqa: E402


def make_video(index):
    return VideoMetadata(
        source="pexels",
        source_id=str(index),
        title=f"Video {index}",
        description="",
        download_url=f"https://example.com/{index}.mp4",
    )


class FakeSource:
    def __init__(self, videos):
        self.videos = videos
        self.search_calls = {}

    def search(self, query, per_page=10, page=1):
        self.search_calls[query] = self.search_calls.get(query, 0) + 1
        return self.videos

    def download(self, video, dest_path):
        with open(dest_path, "wb"):
            pass
        return True

    def close(self):
        pass


class FakeState:
    def __init__(self):
        self.imported = set()

    def is_imported(self, source, source_id):
        return (source, source_id) in self.imported

    def add_imported_video(self, **kwargs):
        self.imported.add((kwargs["source"], kwargs["source_id"]))

    def start_run(self, source):
        return 1

    def finish_run(self, run_id, imported, skipped, errors):
        pass


class FakeUploader:
    def upload_video(self, **kwargs):
        return f"swipe-{kwargs['title']}"


class ImporterPerQueryTest(unittest.TestCase):
    def test_imports_at_most_per_query_videos_per_term(self):
        source = FakeSource([make_video(i) for i in range(1, 6)])
        state = FakeState()
        config = {
            "bot": {"delay_between_uploads": 0, "attribution": False},
            "sources": {"pexels": {}},
        }

        importer = Importer(state, FakeUploader(), config)
        importer._create_source = lambda name: source

        stats = importer.run(
            ["pexels"],
            ["nature", "city"],
            per_query=2,
            max_videos=20,
        )

        self.assertEqual(stats["imported"], 4)
        self.assertEqual(len(state.imported), 4)
        # Each term stops after its two videos instead of walking all pages.
        self.assertEqual(source.search_calls, {"nature": 1, "city": 1})

    def test_prefers_the_configured_per_query_value(self):
        source = FakeSource([make_video(i) for i in range(1, 6)])
        state = FakeState()
        config = {
            "bot": {"delay_between_uploads": 0, "attribution": False},
            "sources": {"pexels": {"per_query": 3}},
        }

        importer = Importer(state, FakeUploader(), config)
        importer._create_source = lambda name: source

        stats = importer.run(["pexels"], ["nature"], max_videos=20)

        self.assertEqual(stats["imported"], 3)


if __name__ == "__main__":
    unittest.main()
