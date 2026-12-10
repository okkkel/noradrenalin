"""Unit tests for the Pexels adapter parsing (stdlib unittest, no network)."""

import os
import sys
import unittest

import httpx

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from sources.pexels import PexelsSource  # noqa: E402


def make_video(**overrides):
    video = {
        "id": 101,
        "duration": 12,
        "url": "https://www.pexels.com/video/a-calm-clip-101/",
        "image": "https://images.pexels.com/thumb.jpg",
        "user": {"id": 7, "name": "Ada", "url": "https://www.pexels.com/@ada"},
        "video_files": [
            {"quality": "hd", "width": 1080, "height": 1920, "link": "hd-large"},
            {"quality": "hd", "width": 720, "height": 1280, "link": "hd-small"},
            {"quality": "sd", "width": 540, "height": 960, "link": "sd"},
        ],
    }
    video.update(overrides)
    return video


class PexelsParseTest(unittest.TestCase):
    def setUp(self):
        self.source = PexelsSource("test-key", max_duration=60)

    def tearDown(self):
        self.source.close()

    def test_parses_the_best_hd_file(self):
        videos = self.source._parse_videos({"videos": [make_video()]}, "nature")

        self.assertEqual(len(videos), 1)
        video = videos[0]
        self.assertEqual(video.source, "pexels")
        self.assertEqual(video.source_id, "101")
        self.assertEqual(video.download_url, "hd-large")
        self.assertEqual(video.tags, ["nature"])
        self.assertEqual(video.description, "")
        self.assertEqual(video.creator_name, "Ada")
        self.assertEqual((video.width, video.height), (1080, 1920))

    def test_skips_videos_over_the_duration_limit(self):
        long_video = make_video(id=202, duration=61)

        videos = self.source._parse_videos({"videos": [long_video]}, "nature")

        self.assertEqual(videos, [])

    def test_falls_back_to_any_file_when_no_hd_exists(self):
        video = make_video(
            video_files=[{"quality": "sd", "width": 540, "height": 960, "link": "sd-only"}]
        )

        videos = self.source._parse_videos({"videos": [video]}, "nature")

        self.assertEqual(len(videos), 1)
        self.assertEqual(videos[0].download_url, "sd-only")

    def test_uses_search_term_when_video_has_no_descriptive_url(self):
        videos = self.source._parse_videos(
            {"videos": [make_video(url="https://www.pexels.com/video/")]},
            "basketball trick shot",
        )

        self.assertEqual(videos[0].title, "Basketball Trick Shot - Clip 1")
        self.assertEqual(videos[0].tags, ["basketball", "trick", "shot"])

    def test_popular_uses_the_popular_endpoint(self):
        calls = {}

        def fake_get(url, params=None):
            calls["url"] = url
            calls["params"] = params
            return httpx.Response(
                200,
                json={"videos": [make_video()]},
                request=httpx.Request("GET", url, params=params),
            )

        self.source.client.get = fake_get

        videos = self.source.popular(per_page=5, page=2)

        self.assertEqual(len(videos), 1)
        self.assertTrue(calls["url"].endswith("/videos/popular"))
        self.assertEqual(calls["params"]["per_page"], 5)
        self.assertEqual(calls["params"]["page"], 2)
        self.assertEqual(calls["params"]["orientation"], "portrait")
        self.assertEqual(videos[0].description, "")


if __name__ == "__main__":
    unittest.main()
