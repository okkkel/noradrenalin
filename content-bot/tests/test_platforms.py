"""Unit tests for the yt-dlp metadata mapping (stdlib unittest, no network)."""

import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from importer import Importer  # noqa: E402
from sources.base import VideoMetadata  # noqa: E402
from sources.platforms import (  # noqa: E402
    MAX_DESCRIPTION_LENGTH,
    MAX_TITLE_LENGTH,
    PlatformVideoRef,
    _source_name,
    build_metadata,
    normalize_tags,
)


def make_ref() -> PlatformVideoRef:
    return PlatformVideoRef(
        source="youtube",
        source_id="abc123",
        url="https://www.youtube.com/watch?v=abc123",
        title="Fallback title",
    )


class BuildMetadataTest(unittest.TestCase):
    def test_maps_platform_info_to_shared_metadata(self):
        info = {
            "id": "abc123",
            "title": "  A   calm   clip  ",
            "description": "Line one\n\nLine two",
            "uploader": "Creator Name",
            "uploader_id": "creator-1",
            "channel_url": "https://example.com/@creator",
            "webpage_url": "https://www.youtube.com/watch?v=abc123",
            "tags": ["Nature", "nature", "slow motion!", "a" * 40],
            "duration": 42,
            "width": 1080,
            "height": 1920,
            "extractor_key": "Youtube",
            "thumbnail": "https://example.com/thumb.jpg",
        }

        video = build_metadata(info, make_ref())

        self.assertIsNotNone(video)
        assert video is not None
        self.assertEqual(video.source, "youtube")
        self.assertEqual(video.source_id, "abc123")
        self.assertEqual(video.title, "A calm clip")
        self.assertEqual(video.description, "Line one Line two")
        self.assertEqual(video.creator_id, "creator-1")
        self.assertEqual(video.creator_name, "Creator Name")
        self.assertEqual(video.creator_url, "https://example.com/@creator")
        self.assertEqual(video.download_url, "https://www.youtube.com/watch?v=abc123")
        self.assertEqual(video.duration, 42)
        self.assertEqual((video.width, video.height), (1080, 1920))
        self.assertEqual(video.tags[0], "Nature")
        self.assertNotIn("nature", video.tags)
        self.assertLessEqual(len(video.tags), 10)
        self.assertTrue(all(len(tag) <= 30 for tag in video.tags))

    def test_skips_videos_over_max_duration(self):
        info = {"id": "long", "title": "Long", "duration": 600}
        self.assertIsNone(build_metadata(info, make_ref(), max_duration=180))

    def test_falls_back_to_reference_and_url_hash(self):
        info = {"duration": 10, "_type": "url"}
        video = build_metadata(info, make_ref())
        assert video is not None
        self.assertEqual(video.source, "youtube")
        self.assertEqual(video.title, "Fallback title")
        self.assertEqual(len(video.source_id), 16)
        self.assertEqual(video.download_url, make_ref().url)

    def test_truncates_title_and_description(self):
        info = {
            "id": "x",
            "title": "t" * 200,
            "description": "d" * 5000,
            "duration": 5,
        }
        video = build_metadata(info, make_ref())
        assert video is not None
        self.assertEqual(len(video.title), MAX_TITLE_LENGTH)
        self.assertEqual(len(video.description), MAX_DESCRIPTION_LENGTH)

    def test_source_name_uses_ie_key_for_flat_playlist_entries(self):
        self.assertEqual(_source_name({"ie_key": "TikTok"}), "tiktok")
        self.assertEqual(_source_name({}, fallback="instagram"), "instagram")


class NormalizeTagsTest(unittest.TestCase):
    def test_sanitizes_deduplicates_and_caps(self):
        tags = normalize_tags(["#one", "two words", "TWO_WORDS", ""] + [f"tag{i}" for i in range(20)])
        self.assertEqual(tags[0], "one")
        self.assertIn("two_words", tags)
        self.assertEqual(len(tags), 10)
        self.assertTrue(all(len(tag) <= 30 for tag in tags))


class ImporterCreditTest(unittest.TestCase):
    def setUp(self):
        self.importer = Importer(
            state=None,  # type: ignore[arg-type]
            uploader=None,  # type: ignore[arg-type]
            config={"bot": {"attribution": True}},
        )

    def test_title_gets_creator_credit_within_limit(self):
        video = VideoMetadata(
            source="youtube",
            source_id="1",
            title="t" * 100,
            description="",
            creator_name="Creator",
        )
        title = self.importer._title_with_credit(video)
        self.assertLessEqual(len(title), MAX_TITLE_LENGTH)
        self.assertTrue(title.endswith("— Creator"))

    def test_description_gets_source_credit(self):
        video = VideoMetadata(
            source="youtube",
            source_id="1",
            title="Title",
            description="Original",
            creator_name="Creator",
            creator_url="https://example.com/video",
        )
        description = self.importer._description_with_credit(video)
        self.assertIn("Original", description)
        self.assertIn("Source: Youtube", description)
        self.assertIn("Creator: Creator", description)
        self.assertIn("https://example.com/video", description)

    def test_credit_can_be_disabled(self):
        importer = Importer(
            state=None,  # type: ignore[arg-type]
            uploader=None,  # type: ignore[arg-type]
            config={"bot": {"attribution": False}},
        )
        video = VideoMetadata(
            source="youtube",
            source_id="1",
            title="Title",
            description="Original",
            creator_name="Creator",
        )
        self.assertEqual(importer._title_with_credit(video), "Title")
        self.assertEqual(importer._description_with_credit(video), "Original")


if __name__ == "__main__":
    unittest.main()
