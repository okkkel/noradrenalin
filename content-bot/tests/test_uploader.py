"""Uploader protocol tests via httpx.MockTransport (no backend required)."""

import os
import sys
import tempfile
import unittest

import httpx

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from uploader import SwipeUploader  # noqa: E402


class SwipeUploaderTest(unittest.TestCase):
    def setUp(self):
        self.uploader = SwipeUploader("http://backend.test", "token")
        self.uploader.client.close()

    def tearDown(self):
        self.uploader.close()

    def test_upload_video_uses_current_api_contract(self):
        requests: list[tuple[str, str, dict]] = []

        def handler(request: httpx.Request) -> httpx.Response:
            body = request.read().decode("utf-8")
            parsed = None
            if "application/json" in request.headers.get("content-type", ""):
                parsed = __import__("json").loads(body)
            requests.append((request.method, request.url.path, parsed))

            if request.url.path == "/api/videos/upload/initiate":
                return httpx.Response(
                    200,
                    json={
                        "session_id": "session-1",
                        "upload_id": "upload-1",
                        "object_key": "videos/raw/file.mp4",
                        "part_size": 8 * 1024 * 1024,
                        "part_count": 1,
                        "parts": [{"part_number": 1, "url": "http://storage.test/part-1"}],
                        "local_mode": True,
                    },
                )
            if request.url.path == "/api/videos/upload/local/session-1/1":
                return httpx.Response(200, headers={"ETag": "etag-1"})
            if request.url.path == "/api/videos/upload/complete":
                return httpx.Response(200, json={"id": "video-1", "status": "pending"})
            return httpx.Response(404)

        self.uploader.client = httpx.Client(
            transport=httpx.MockTransport(handler),
            headers={"Authorization": "Bearer token"},
        )

        with tempfile.NamedTemporaryFile(suffix=".mp4", delete=False) as temp:
            temp.write(b"0123456789")
            path = temp.name

        try:
            video_id = self.uploader.upload_video(
                path,
                "A title",
                "A description",
                category="tech",
                tags="one, two",
                hashtags=["#one", "#two"],
            )
        finally:
            os.unlink(path)

        self.assertEqual(video_id, "video-1")
        self.assertEqual([entry[0] for entry in requests], ["POST", "PUT", "POST"])

        initiate = requests[0][2]
        self.assertEqual(initiate["filename"], os.path.basename(path))
        self.assertEqual(initiate["content_type"], "video/mp4")
        self.assertEqual(initiate["file_size"], 10)
        self.assertNotIn("mime_type", initiate)

        complete = requests[2][2]
        self.assertEqual(complete["session_id"], "session-1")
        self.assertEqual(complete["parts"], [{"part_number": 1, "etag": "etag-1"}])
        self.assertEqual(complete["title"], "A title")
        self.assertEqual(complete["description"], "A description")
        self.assertEqual(complete["hashtags"], ["#one", "#two"])
        self.assertEqual(complete["category"], "tech")
        self.assertEqual(complete["tags"], "one, two")
        self.assertEqual(complete["visibility"], "public")


if __name__ == "__main__":
    unittest.main()
