"""Import orchestration: dedup, creator management, upload pipeline."""

import logging
import os
import tempfile
import time

from state import BotState
from uploader import SwipeUploader
from sources.pexels import PexelsSource, VideoMetadata
from sources.pixabay import PixabaySource
from sources.coverr import CoverrSource

logger = logging.getLogger(__name__)


class Importer:
    def __init__(self, state: BotState, uploader: SwipeUploader, config: dict):
        self.state = state
        self.uploader = uploader
        self.config = config
        self.creator_strategy = config.get("bot", {}).get("creator_strategy", "real")
        self.attribution = config.get("bot", {}).get("attribution", True)
        self.delay = config.get("bot", {}).get("delay_between_uploads", 5)

        if self.creator_strategy == "bot":
            # Use a single bot account (must exist already)
            return None  # Bot account ID should be configured

        # Create creator profile via admin API
        # For now, we'll use the admin account as the creator
        # In production, you'd create a dedicated user per creator
        # This requires an admin endpoint to create users, which may not exist.
        # Fallback: use the admin's user ID
        logger.warning(f"Creator creation not implemented via API; using admin account for {video.creator_name}")
        return None

    def import_video(self, video: VideoMetadata, source) -> bool:
        """Import a single video. Returns True on success."""
        if self.state.is_imported(video.source, video.source_id):
            logger.debug(f"Already imported: {video.source}/{video.source_id}")
            return False

        # Download
        with tempfile.NamedTemporaryFile(suffix=".mp4", delete=False) as tmp:
            tmp_path = tmp.name

        if not source.download(video, tmp_path):
            os.unlink(tmp_path)
            return False

        # Build title with attribution
        title = video.title
        if self.attribution and video.creator_name and video.creator_name != "Coverr":
            title = f"{video.title} — {video.creator_name}"

        description = video.description
        if self.attribution and video.creator_url:
            description += f"\n\nSource: {video.source.title()} | Creator: {video.creator_name} ({video.creator_url})"

        # Upload through Swipe pipeline
        swipe_video_id = self.uploader.upload_video(
            file_path=tmp_path,
            title=title,
            description=description,
            visibility="public",
            category="general",
        )

        os.unlink(tmp_path)

        if not swipe_video_id:
            logger.error(f"Upload failed for {video.source}/{video.source_id}")
            return False

        # Track in state
        creator_id = video.creator_id or "unknown"
        self.state.add_imported_video(
            source=video.source,
            source_id=video.source_id,
            source_creator_id=creator_id,
            swipe_video_id=swipe_video_id,
            swipe_creator_id=creator_id,
            title=title,
        )

        logger.info(f"Imported: {video.source}/{video.source_id} → {swipe_video_id}")
        return True

    def run(self, sources: list, queries: list[str], per_query: int = 5,
            max_videos: int = 30) -> dict:
        """Run the import process."""
        stats = {"imported": 0, "skipped": 0, "errors": 0}
        imported_count = 0

        for source_name in sources:
            if imported_count >= max_videos:
                break

            logger.info(f"Processing source: {source_name}")
            source = self._create_source(source_name)
            if not source:
                continue

            run_id = self.state.start_run(source_name)

            for query in queries:
                if imported_count >= max_videos:
                    break

                logger.info(f"  Searching: '{query}' on {source_name}")
                # Paginate through up to 3 pages per query
                for page in range(1, 4):
                    if imported_count >= max_videos:
                        break
                    videos = source.search(query, per_page=per_query, page=page)
                    if not videos:
                        break

                    for video in videos:
                        if imported_count >= max_videos:
                            break

                        if self.state.is_imported(video.source, video.source_id):
                            stats["skipped"] += 1
                            continue

                        try:
                            if self.import_video(video, source):
                                stats["imported"] += 1
                                imported_count += 1
                                time.sleep(self.delay)
                            else:
                                stats["errors"] += 1
                        except Exception as e:
                            logger.error(f"Error importing {video.source}/{video.source_id}: {e}")
                            stats["errors"] += 1

            source.close()
            self.state.finish_run(run_id, stats["imported"], stats["skipped"], stats["errors"])

        return stats

    def _create_source(self, source_name: str):
        """Create a source adapter instance."""
        cfg = self.config.get("sources", {}).get(source_name, {})
        api_key = cfg.get("api_key", "")
        max_duration = cfg.get("max_duration", 60)

        if source_name == "pexels":
            return PexelsSource(api_key, max_duration)
        elif source_name == "pixabay":
            return PixabaySource(api_key, max_duration)
        elif source_name == "coverr":
            return CoverrSource(api_key, max_duration)
        else:
            logger.error(f"Unknown source: {source_name}")
            return None