"""yt-dlp platform source: direct URLs, playlists and channel pages.

Supports every site yt-dlp handles (YouTube, TikTok, Instagram, Vimeo, X, …).

Rights note: yt-dlp is a download tool, not a license. Only import videos you
own or have explicit permission to redistribute. The CLI requires
`--confirm-rights` for exactly that reason.
"""

from __future__ import annotations

import hashlib
import logging
import os
import re
import shutil
import tempfile
from dataclasses import dataclass
from typing import Any, Iterable

from .base import VideoMetadata

logger = logging.getLogger(__name__)

MAX_TITLE_LENGTH = 100
MAX_DESCRIPTION_LENGTH = 1800
MAX_TAGS = 10
MAX_TAG_LENGTH = 30

_TAG_INVALID = re.compile(r"[^0-9A-Za-z_]+")
_SOURCE_INVALID = re.compile(r"[^a-z0-9]+")


@dataclass
class PlatformVideoRef:
    """Lightweight playlist entry, resolved to full metadata on demand."""

    source: str
    source_id: str
    url: str
    title: str


def _clean_text(value: Any, limit: int) -> str:
    text = "" if value is None else str(value)
    text = re.sub(r"\s+", " ", text).strip()
    return text[:limit].strip()


def _source_name(info: dict[str, Any], fallback: str = "platform") -> str:
    raw = info.get("extractor_key") or info.get("ie_key") or info.get("extractor") or fallback
    name = _SOURCE_INVALID.sub("_", str(raw).lower()).strip("_")
    return name or fallback


def _source_id(info: dict[str, Any], url: str) -> str:
    raw = info.get("id") or info.get("display_id")
    if raw:
        return str(raw)
    return hashlib.sha1(url.encode("utf-8")).hexdigest()[:16]


def normalize_tags(values: Iterable[Any] | None) -> list[str]:
    """Sanitizes platform tags for Swipe hashtags (max 10, 30 chars each)."""
    result: list[str] = []
    seen: set[str] = set()
    for value in values or []:
        tag = _TAG_INVALID.sub("_", str(value).strip()).strip("_")[:MAX_TAG_LENGTH]
        if not tag:
            continue
        key = tag.lower()
        if key in seen:
            continue
        seen.add(key)
        result.append(tag)
        if len(result) >= MAX_TAGS:
            break
    return result


def build_metadata(
    info: dict[str, Any],
    ref: PlatformVideoRef,
    max_duration: int = 0,
) -> VideoMetadata | None:
    """Maps a yt-dlp info dict to the source-agnostic metadata type.

    Returns `None` when the video exceeds `max_duration`.
    """
    duration = int(info.get("duration") or 0)
    if max_duration and duration > max_duration:
        logger.info(
            "Skipping %s/%s: duration %ss exceeds %ss",
            ref.source,
            ref.source_id,
            duration,
            max_duration,
        )
        return None

    source = _source_name(info, fallback=ref.source)
    source_id = _source_id(info, ref.url)
    title = _clean_text(info.get("title") or ref.title or f"{source} {source_id}", MAX_TITLE_LENGTH)

    thumbnails = info.get("thumbnails") or []
    thumbnail = info.get("thumbnail") or ""
    if not thumbnail and thumbnails:
        thumbnail = str(thumbnails[-1].get("url") or "")

    return VideoMetadata(
        source=source,
        source_id=source_id,
        title=title or f"{source} {source_id}",
        description=_clean_text(info.get("description"), MAX_DESCRIPTION_LENGTH),
        tags=normalize_tags(info.get("tags")),
        creator_id=str(info.get("uploader_id") or info.get("channel_id") or info.get("uploader") or ""),
        creator_name=_clean_text(
            info.get("uploader") or info.get("channel") or info.get("creator"),
            MAX_TITLE_LENGTH,
        ),
        creator_url=str(
            info.get("channel_url") or info.get("uploader_url") or info.get("webpage_url") or ref.url
        ),
        download_url=str(info.get("webpage_url") or ref.url),
        thumbnail_url=thumbnail,
        duration=duration,
        width=int(info.get("width") or 0),
        height=int(info.get("height") or 0),
    )


class PlatformSource:
    """yt-dlp adapter for direct video, playlist and channel URLs."""

    def __init__(
        self,
        *,
        max_duration: int = 180,
        video_format: str = "best[ext=mp4]/best",
        cookies_from_browser: str | None = None,
        cookiefile: str | None = None,
        request_delay: float = 0,
        quiet: bool = True,
    ):
        try:
            import yt_dlp
        except ImportError as exc:  # pragma: no cover - depends on environment
            raise RuntimeError(
                "yt-dlp is required for platform imports. "
                "Install it with `pip install -r requirements.txt`."
            ) from exc

        self._yt_dlp = yt_dlp
        self.max_duration = max_duration
        self.video_format = video_format
        self._base_opts: dict[str, Any] = {
            "format": video_format,
            "merge_output_format": "mp4",
            "quiet": quiet,
            "no_warnings": quiet,
            "noprogress": quiet,
            "ignoreerrors": True,
            "retries": 3,
            "fragment_retries": 3,
            "socket_timeout": 30,
            "sleep_interval_requests": request_delay,
        }
        if cookies_from_browser:
            self._base_opts["cookiesfrombrowser"] = tuple(
                part.strip() for part in cookies_from_browser.split(":") if part.strip()
            )
        if cookiefile:
            self._base_opts["cookiefile"] = cookiefile

    def _extract(self, url: str, *, download: bool, extra: dict[str, Any] | None = None):
        options = {**self._base_opts, **(extra or {})}
        with self._yt_dlp.YoutubeDL(options) as ydl:
            return ydl.extract_info(url, download=download)

    def list_videos(self, urls: Iterable[str], limit: int | None = None) -> list[PlatformVideoRef]:
        """Expands direct videos, playlists and channels into flat references."""
        refs: list[PlatformVideoRef] = []
        seen: set[tuple[str, str]] = set()

        for url in urls:
            for ref in self._expand(url):
                key = (ref.source, ref.source_id)
                if key in seen:
                    continue
                seen.add(key)
                refs.append(ref)
                if limit and len(refs) >= limit:
                    return refs

        return refs

    def _expand(self, url: str) -> list[PlatformVideoRef]:
        try:
            info = self._extract(
                url,
                download=False,
                extra={
                    "skip_download": True,
                    "extract_flat": "in_playlist",
                },
            )
        except Exception as error:  # yt-dlp raises many extractor-specific types
            logger.error("Could not read %s: %s", url, error)
            return []

        if not info:
            logger.warning("No metadata returned for %s", url)
            return []

        entries = info.get("entries") if info.get("_type") in ("playlist", "multi_video") else None
        raw_entries = list(entries or []) if entries is not None else [info]

        refs: list[PlatformVideoRef] = []
        for entry in raw_entries:
            if not isinstance(entry, dict):
                continue

            if entry.get("entries"):
                # One level of nested playlists (e.g. channel → playlist).
                for nested in entry.get("entries") or []:
                    if isinstance(nested, dict):
                        ref = self._reference(nested, fallback_url=url, fallback_source=info)
                        if ref:
                            refs.append(ref)
                continue

            ref = self._reference(entry, fallback_url=url, fallback_source=info)
            if ref:
                refs.append(ref)

        logger.info("Found %d video(s) for %s", len(refs), url)
        return refs

    def _reference(
        self,
        entry: dict[str, Any],
        *,
        fallback_url: str,
        fallback_source: dict[str, Any],
    ) -> PlatformVideoRef | None:
        video_url = str(entry.get("webpage_url") or entry.get("url") or "")
        if not video_url.startswith(("http://", "https://")):
            return None

        source = _source_name(entry, fallback=_source_name(fallback_source))
        source_id = _source_id(entry, video_url)
        title = _clean_text(entry.get("title"), MAX_TITLE_LENGTH)
        return PlatformVideoRef(source=source, source_id=source_id, url=video_url, title=title)

    def fetch_video(self, ref: PlatformVideoRef) -> VideoMetadata | None:
        """Fetches full metadata for one playlist entry."""
        try:
            info = self._extract(ref.url, download=False, extra={"skip_download": True, "noplaylist": True})
        except Exception as error:
            logger.error("Could not read metadata for %s: %s", ref.url, error)
            return None

        if not info or info.get("entries"):
            logger.warning("No single video metadata for %s", ref.url)
            return None

        return build_metadata(info, ref, max_duration=self.max_duration)

    def download(self, video: VideoMetadata, dest_path: str) -> bool:
        """Downloads a video with yt-dlp and moves it to `dest_path`."""
        temp_dir = tempfile.mkdtemp(prefix="swipe-platform-")
        try:
            options = {
                "outtmpl": os.path.join(temp_dir, "%(id)s.%(ext)s"),
                "skip_download": False,
                "noplaylist": True,
            }
            with self._yt_dlp.YoutubeDL({**self._base_opts, **options}) as ydl:
                info = ydl.extract_info(video.download_url, download=True)
                if not info:
                    logger.error("yt-dlp returned no info for %s", video.download_url)
                    return False
                prepared = ydl.prepare_filename(info)

            candidates = [
                os.path.join(temp_dir, name)
                for name in os.listdir(temp_dir)
                if not name.endswith((".part", ".ytdl"))
            ]
            source_path = prepared if os.path.exists(prepared) else ""
            if not source_path and candidates:
                source_path = max(candidates, key=os.path.getsize)
            if not source_path or os.path.getsize(source_path) == 0:
                logger.error("Download produced no file for %s", video.download_url)
                return False

            shutil.move(source_path, dest_path)
            logger.info("Downloaded %s/%s", video.source, video.source_id)
            return True
        except Exception as error:
            logger.error("Download failed for %s: %s", video.download_url, error)
            return False
        finally:
            shutil.rmtree(temp_dir, ignore_errors=True)

    def close(self) -> None:
        """No persistent resources; kept for parity with the stock sources."""
