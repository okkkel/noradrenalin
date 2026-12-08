"""Coverr video source adapter.

API docs: https://api.coverr.co/docs
License: CC0-like (free for commercial use, no attribution required)
Rate limit: 50/hour Demo, 2000/hour Production
"""

import logging
from dataclasses import dataclass

import httpx

logger = logging.getLogger(__name__)

API_BASE = "https://api.coverr.co"


@dataclass
class VideoMetadata:
    source: str
    source_id: str
    title: str
    description: str
    tags: list[str]
    creator_id: str
    creator_name: str
    creator_url: str
    download_url: str
    thumbnail_url: str
    duration: int
    width: int
    height: int


class CoverrSource:
    def __init__(self, api_key: str, max_duration: int = 60):
        self.api_key = api_key
        self.max_duration = max_duration
        self.client = httpx.Client(
            headers={"Authorization": f"Bearer {api_key}"},
            timeout=30.0,
        )

    def search(self, query: str, per_page: int = 10, page: int = 0) -> list[VideoMetadata]:
        try:
            resp = self.client.get(
                f"{API_BASE}/videos",
                params={
                    "query": query,
                    "page_size": per_page,
                    "page": page,
                },
            )
            resp.raise_for_status()
            data = resp.json()
        except Exception as e:
            logger.error(f"Coverr search failed for '{query}': {e}")
            return []

        videos = data if isinstance(data, list) else data.get("hits", data.get("videos", []))
        results = []
        for video in videos:
            duration = video.get("duration", 0)
            if duration > self.max_duration:
                continue
            urls = video.get("urls", {})
            download_url = urls.get("mp4_download") or urls.get("mp4") or ""
            if not download_url:
                continue
            # Replace token placeholder if needed
            tags = video.get("tags", [])
            if isinstance(tags, str):
                tags = [t.strip() for t in tags.split(",") if t.strip()]
            results.append(VideoMetadata(
                source="coverr",
                source_id=video.get("id", video.get("public_id", "")),
                title=video.get("title", f"Coverr Video {video.get('id', '')}"),
                description=f"Source: Coverr | Tags: {', '.join(tags[:5])}",
                tags=tags[:5] if tags else [query],
                creator_id="coverr",
                creator_name="Coverr",
                creator_url="https://coverr.co",
                download_url=download_url,
                thumbnail_url=urls.get("mp4_preview", video.get("thumbnail", "")),
                duration=duration,
                width=video.get("max_width", 0),
                height=video.get("max_height", 0),
            ))
        return results

    def download(self, video: VideoMetadata, dest_path: str) -> bool:
        try:
            resp = self.client.get(video.download_url, follow_redirects=True)
            resp.raise_for_status()
            with open(dest_path, "wb") as f:
                f.write(resp.content)
            logger.info(f"Downloaded Coverr video {video.source_id} to {dest_path}")
            return True
        except Exception as e:
            logger.error(f"Failed to download Coverr video {video.source_id}: {e}")
            return False

    def close(self):
        self.client.close()