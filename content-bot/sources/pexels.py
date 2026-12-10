"""Pexels video source adapter.

API docs: https://www.pexels.com/api/documentation
License: Pexels License (free for commercial use, attribution appreciated)
Rate limit: 200 req/hour, 20,000/month
"""

import logging
import os
import httpx

from .base import VideoMetadata

logger = logging.getLogger(__name__)

API_BASE = "https://api.pexels.com/videos"


class PexelsSource:
    def __init__(self, api_key: str, max_duration: int = 60):
        self.api_key = api_key
        self.max_duration = max_duration
        self.client = httpx.Client(
            headers={"Authorization": api_key},
            timeout=30.0,
        )

    def search(self, query: str, per_page: int = 10, page: int = 1) -> list[VideoMetadata]:
        """Search for videos matching a query."""
        try:
            resp = self.client.get(
                f"{API_BASE}/search",
                params={
                    "query": query,
                    "per_page": per_page,
                    "page": page,
                    "orientation": "portrait",  # Swipe is vertical
                },
            )
            resp.raise_for_status()
            data = resp.json()
        except Exception as e:
            logger.error(f"Pexels search failed for '{query}': {e}")
            return []

        return self._parse_videos(data, query)

    def popular(self, per_page: int = 10, page: int = 1) -> list[VideoMetadata]:
        """Fetch Pexels' most popular videos (no search query)."""
        try:
            resp = self.client.get(
                f"{API_BASE}/popular",
                params={
                    "per_page": per_page,
                    "page": page,
                    "orientation": "portrait",
                },
            )
            resp.raise_for_status()
            data = resp.json()
        except Exception as e:
            logger.error(f"Pexels popular feed failed: {e}")
            return []

        return self._parse_videos(data, "popular")

    def _parse_videos(self, data: dict, query: str) -> list[VideoMetadata]:
        """Map the shared Pexels video payload (search and popular)."""
        results = []
        for video in data.get("videos", []):
            if video.get("duration", 0) > self.max_duration:
                continue
            # Pick the best HD file
            files = video.get("video_files", [])
            hd_files = [f for f in files if f.get("quality") == "hd"]
            if not hd_files:
                hd_files = files
            if not hd_files:
                continue
            best = max(hd_files, key=lambda f: f.get("width", 0) * f.get("height", 0))

            creator = video.get("user", {})
            video_path = video.get("url", "").rstrip("/")
            title_slug = video_path.rsplit("/", 1)[-1] if video_path else ""
            title = (
                title_slug.replace("-", " ").title()
                if title_slug and title_slug != "video"
                else f"{query.title()} - Clip {len(results) + 1}"
            )
            results.append(VideoMetadata(
                source="pexels",
                source_id=str(video["id"]),
                title=title,
                description="",
                tags=query.lower().split(),
                creator_id=str(creator.get("id", "")),
                creator_name=creator.get("name", "Pexels Creator"),
                creator_url=creator.get("url", ""),
                download_url=best["link"],
                thumbnail_url=video.get("image", ""),
                duration=video.get("duration", 0),
                width=best.get("width", 0),
                height=best.get("height", 0),
            ))
        return results

    def download(self, video: VideoMetadata, dest_path: str) -> bool:
        """Download a video to dest_path."""
        try:
            resp = self.client.get(video.download_url, follow_redirects=True)
            resp.raise_for_status()
            with open(dest_path, "wb") as f:
                f.write(resp.content)
            logger.info(f"Downloaded Pexels video {video.source_id} to {dest_path}")
            return True
        except Exception as e:
            logger.error(f"Failed to download Pexels video {video.source_id}: {e}")
            return False

    def close(self):
        self.client.close()