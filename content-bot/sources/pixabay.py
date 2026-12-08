"""Pixabay video source adapter.

API docs: https://pixabay.com/api/docs
License: Pixabay Content License (free for commercial use)
Rate limit: 5000/hour
"""

import logging
from dataclasses import dataclass

import httpx

logger = logging.getLogger(__name__)

API_BASE = "https://pixabay.com/api/videos/"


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


class PixabaySource:
    def __init__(self, api_key: str, max_duration: int = 60):
        self.api_key = api_key
        self.max_duration = max_duration
        self.client = httpx.Client(timeout=30.0)

    def search(self, query: str, per_page: int = 10, page: int = 1) -> list[VideoMetadata]:
        try:
            resp = self.client.get(
                API_BASE,
                params={
                    "key": self.api_key,
                    "q": query,
                    "per_page": per_page,
                    "page": page,
                    "video_type": "all",
                },
            )
            resp.raise_for_status()
            data = resp.json()
        except Exception as e:
            logger.error(f"Pixabay search failed for '{query}': {e}")
            return []

        results = []
        for video in data.get("hits", []):
            if video.get("duration", 0) > self.max_duration:
                continue
            # Pick medium quality (1920x1080 or best available)
            videos = video.get("videos", {})
            best = None
            for quality in ["medium", "small", "tiny", "large"]:
                if quality in videos and videos[quality].get("url"):
                    best = videos[quality]
                    break
            if not best:
                continue

            tags = [t.strip() for t in video.get("tags", "").split(",") if t.strip()]
            creator = video.get("user", "Unknown")
            results.append(VideoMetadata(
                source="pixabay",
                source_id=str(video["id"]),
                title=f"Pixabay Video {video['id']}",
                description=f"Source: Pixabay | Creator: {creator} | Tags: {', '.join(tags[:5])}",
                tags=tags[:5] if tags else [query],
                creator_id=str(video.get("user_id", "")),
                creator_name=creator,
                creator_url=f"https://pixabay.com/users/{creator}-{video.get('user_id', '')}/",
                download_url=best["url"] + "&download=1",
                thumbnail_url=best.get("thumbnail", ""),
                duration=video.get("duration", 0),
                width=best.get("width", 0),
                height=best.get("height", 0),
            ))
        return results

    def download(self, video: VideoMetadata, dest_path: str) -> bool:
        try:
            resp = self.client.get(video.download_url, follow_redirects=True)
            resp.raise_for_status()
            with open(dest_path, "wb") as f:
                f.write(resp.content)
            logger.info(f"Downloaded Pixabay video {video.source_id} to {dest_path}")
            return True
        except Exception as e:
            logger.error(f"Failed to download Pixabay video {video.source_id}: {e}")
            return False

    def close(self):
        self.client.close()