"""Import orchestration: dedup, creator management, upload pipeline."""

import logging
import os
import tempfile
import time

from state import BotState
from uploader import SwipeUploader
from sources.base import VideoMetadata
from sources.pexels import PexelsSource
from sources.pixabay import PixabaySource
from sources.coverr import CoverrSource

logger = logging.getLogger(__name__)

MAX_TITLE_LENGTH = 100
MAX_DESCRIPTION_LENGTH = 2200


class Importer:
    def __init__(
        self,
        state: BotState,
        uploader: SwipeUploader,
        config: dict,
        *,
        visibility: str | None = None,
        category: str | None = None,
    ):
        self.state = state
        self.uploader = uploader
        self.config = config
        bot_config = config.get("bot", {})
        self.attribution = bot_config.get("attribution", True)
        self.delay = bot_config.get("delay_between_uploads", 5)
        self.visibility = visibility or bot_config.get("visibility", "public")
        self.category = category or bot_config.get("category", "general")

    def _title_with_credit(self, video: VideoMetadata) -> str:
        title = (video.title or "Untitled").strip()[:MAX_TITLE_LENGTH]
        if not self.attribution or not video.creator_name:
            return title
        if video.creator_name.strip().lower() == video.source.strip().lower():
            return title
        suffix = f" — {video.creator_name.strip()}"
        return f"{title[: max(0, MAX_TITLE_LENGTH - len(suffix))].rstrip()}{suffix}"

    def _description_with_credit(self, video: VideoMetadata) -> str:
        description = (video.description or "").strip()
        if self.attribution:
            credit = f"Source: {video.source.replace('_', ' ').title()}"
            if video.creator_name:
                credit += f" | Creator: {video.creator_name}"
            if video.creator_url:
                credit += f" ({video.creator_url})"
            description = f"{description}\n\n{credit}".strip()
        return description[:MAX_DESCRIPTION_LENGTH]

    def import_video(self, video: VideoMetadata, source) -> bool:
        """Import a single video. Returns True on success."""
        if self.state.is_imported(video.source, video.source_id):
            logger.debug("Already imported: %s/%s", video.source, video.source_id)
            return False

        with tempfile.NamedTemporaryFile(suffix=".mp4", delete=False) as tmp:
            tmp_path = tmp.name

        if not source.download(video, tmp_path):
            os.unlink(tmp_path)
            return False

        title = self._title_with_credit(video)
        description = self._description_with_credit(video)
        hashtags = [f"#{tag.lower()}" for tag in video.tags[:10]]

        swipe_video_id = self.uploader.upload_video(
            file_path=tmp_path,
            title=title,
            description=description,
            visibility=self.visibility,
            category=self.category,
            tags=", ".join(video.tags),
            hashtags=hashtags,
        )

        os.unlink(tmp_path)

        if not swipe_video_id:
            logger.error("Upload failed for %s/%s", video.source, video.source_id)
            return False

        creator_id = video.creator_id or "unknown"
        self.state.add_imported_video(
            source=video.source,
            source_id=video.source_id,
            source_creator_id=creator_id,
            swipe_video_id=swipe_video_id,
            swipe_creator_id=creator_id,
            title=title,
        )

        logger.info("Imported: %s/%s → %s", video.source, video.source_id, swipe_video_id)
        return True

    def run(
        self,
        sources: list,
        queries: list[str],
        per_query: int | None = None,
        max_videos: int = 30,
    ) -> dict:
        """Run the stock-source import process.

        `per_query` caps how many videos are imported per search term (the
        config value under `sources.<name>.per_query` is used when omitted).
        """
        stats = {"imported": 0, "skipped": 0, "errors": 0}
        imported_count = 0

        for source_name in sources:
            if imported_count >= max_videos:
                break

            logger.info("Processing source: %s", source_name)
            source = self._create_source(source_name)
            if not source:
                continue

            source_cfg = self.config.get("sources", {}).get(source_name, {})
            source_per_query = per_query or source_cfg.get("per_query", 5)

            run_id = self.state.start_run(source_name)
            run_imported = 0
            run_skipped = 0
            run_errors = 0

            for query in queries:
                if imported_count >= max_videos:
                    break

                logger.info("  Searching: '%s' on %s", query, source_name)
                query_imported = 0
                for page in range(1, 4):
                    if imported_count >= max_videos or query_imported >= source_per_query:
                        break
                    videos = source.search(query, per_page=source_per_query, page=page)
                    if not videos:
                        break

                    for video in videos:
                        if imported_count >= max_videos or query_imported >= source_per_query:
                            break

                        if self.state.is_imported(video.source, video.source_id):
                            stats["skipped"] += 1
                            run_skipped += 1
                            continue

                        try:
                            if self.import_video(video, source):
                                stats["imported"] += 1
                                run_imported += 1
                                imported_count += 1
                                query_imported += 1
                                time.sleep(self.delay)
                            else:
                                stats["errors"] += 1
                                run_errors += 1
                        except Exception as error:
                            logger.error(
                                "Error importing %s/%s: %s",
                                video.source,
                                video.source_id,
                                error,
                            )
                            stats["errors"] += 1
                            run_errors += 1

            source.close()
            self.state.finish_run(run_id, run_imported, run_skipped, run_errors)

        return stats

    def run_popular(
        self,
        source_name: str = "pexels",
        per_page: int = 20,
        max_videos: int = 20,
    ) -> dict:
        """Import the most popular videos of a source (currently Pexels)."""
        stats = {"imported": 0, "skipped": 0, "errors": 0}
        source = self._create_source(source_name)
        if not source or not hasattr(source, "popular"):
            logger.error("Source %s does not support a popular feed", source_name)
            return stats

        run_id = self.state.start_run(source_name)
        imported_count = 0
        page = 1

        while imported_count < max_videos and page <= 20:
            logger.info("Fetching popular page %s from %s", page, source_name)
            videos = source.popular(per_page=per_page, page=page)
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
                except Exception as error:
                    logger.error(
                        "Error importing %s/%s: %s",
                        video.source,
                        video.source_id,
                        error,
                    )
                    stats["errors"] += 1

            page += 1

        source.close()
        self.state.finish_run(run_id, stats["imported"], stats["skipped"], stats["errors"])
        return stats

    def _create_source(self, source_name: str):
        """Create a stock source adapter instance."""
        cfg = self.config.get("sources", {}).get(source_name, {})
        api_key = cfg.get("api_key", "")
        max_duration = cfg.get("max_duration", 60)

        if source_name == "pexels":
            return PexelsSource(api_key, max_duration)
        if source_name == "pixabay":
            return PixabaySource(api_key, max_duration)
        if source_name == "coverr":
            return CoverrSource(api_key, max_duration)

        logger.error("Unknown source: %s", source_name)
        return None
