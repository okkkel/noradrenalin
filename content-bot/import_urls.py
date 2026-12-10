#!/usr/bin/env python3
"""Import videos from yt-dlp-supported platforms into the Swipe pipeline.

Pass direct video URLs, playlists or channel pages. Metadata (title,
description, creator, tags, duration, dimensions) is read with yt-dlp before
the file is uploaded through the normal multipart pipeline.

Rights: only import content you own or have explicit permission to
redistribute. The script refuses to run without `--confirm-rights` (or
`sources.platforms.confirm_rights: true` in the config).

Usage:
    python import_urls.py --urls https://youtu.be/… --confirm-rights
    python import_urls.py --urls-file urls.txt --limit 50 --confirm-rights
    python import_urls.py --urls-file urls.txt --dry-run --confirm-rights
"""

import argparse
import logging
import sys
import time
from pathlib import Path

import yaml

from importer import Importer
from run import get_access_token
from sources.platforms import PlatformSource
from state import BotState
from uploader import SwipeUploader

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("platform-import")


def load_config(path: str) -> dict:
    with open(path, encoding="utf-8") as file_handle:
        return yaml.safe_load(file_handle) or {}


def collect_urls(cli_urls: list[str], urls_file: str | None) -> list[str]:
    urls = [url.strip() for url in cli_urls if url.strip()]
    if urls_file:
        path = Path(urls_file)
        if not path.exists():
            raise SystemExit(f"URL file not found: {path}")
        for line in path.read_text(encoding="utf-8").splitlines():
            value = line.strip()
            if value and not value.startswith("#"):
                urls.append(value)
    return list(dict.fromkeys(urls))


def positive_int(value: str) -> int:
    number = int(value)
    if number <= 0:
        raise argparse.ArgumentTypeError("must be greater than 0")
    return number


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Import videos from platforms supported by yt-dlp into Swipe.",
    )
    parser.add_argument("--config", default="config.yaml", help="Config file path")
    parser.add_argument("--urls", nargs="*", default=[], help="Video, playlist or channel URLs")
    parser.add_argument("--urls-file", help="Text file with one URL per line (# comments allowed)")
    parser.add_argument("--limit", type=positive_int, default=None, help="Max videos for this run")
    parser.add_argument("--max-duration", type=positive_int, default=None, help="Skip videos longer than this (seconds)")
    parser.add_argument("--format", default=None, help="yt-dlp format selector (default: best[ext=mp4]/best)")
    parser.add_argument("--category", default=None, help="Category sent to the upload API")
    parser.add_argument(
        "--visibility",
        choices=("public", "unlisted", "private"),
        default=None,
        help="Visibility sent to the upload API",
    )
    parser.add_argument("--cookies-from-browser", default=None, help="Browser name, e.g. chrome or firefox")
    parser.add_argument("--cookies", default=None, help="Netscape cookie file for private/age-gated videos")
    parser.add_argument("--request-delay", type=float, default=None, help="Delay between yt-dlp requests (seconds)")
    parser.add_argument("--dry-run", action="store_true", help="Only print metadata, do not upload")
    parser.add_argument(
        "--confirm-rights",
        action="store_true",
        help="Confirm that you own the content or may redistribute it",
    )
    args = parser.parse_args()

    config = load_config(args.config)
    platform_cfg = config.get("sources", {}).get("platforms", {})
    bot_cfg = config.get("bot", {})

    if not (args.confirm_rights or platform_cfg.get("confirm_rights", False)):
        logger.error("Refusing to import without a rights confirmation.")
        logger.error("Only import videos you own or are explicitly allowed to redistribute.")
        logger.error("Re-run with --confirm-rights (or set sources.platforms.confirm_rights: true).")
        sys.exit(2)

    urls = collect_urls(args.urls, args.urls_file or platform_cfg.get("urls_file"))
    if not urls:
        parser.error("provide at least one --urls value or --urls-file")

    limit = args.limit or platform_cfg.get("limit") or bot_cfg.get("max_videos_per_run", 25)
    max_duration = args.max_duration or platform_cfg.get("max_duration", 180)
    video_format = args.format or platform_cfg.get("format", "best[ext=mp4]/best")
    request_delay = (
        args.request_delay
        if args.request_delay is not None
        else platform_cfg.get("request_delay", 0)
    )
    cookies_from_browser = args.cookies_from_browser or platform_cfg.get("cookies_from_browser")
    cookiefile = args.cookies or platform_cfg.get("cookiefile")

    source = PlatformSource(
        max_duration=max_duration,
        video_format=video_format,
        cookies_from_browser=cookies_from_browser,
        cookiefile=cookiefile,
        request_delay=request_delay,
    )

    refs = source.list_videos(urls, limit=limit)
    if not refs:
        logger.error("No importable videos found.")
        source.close()
        return

    logger.info("Resolved %d video(s), fetching metadata…", len(refs))

    state = BotState(bot_cfg.get("state_db", "bot_state.db"))
    uploader: SwipeUploader | None = None
    if not args.dry_run:
        token = get_access_token(config)
        if not token:
            logger.error("Could not obtain an access token.")
            state.close()
            source.close()
            sys.exit(1)
        uploader = SwipeUploader(config["swipe"]["backend_url"], token)

    importer = (
        Importer(
            state,
            uploader,
            config,
            visibility=args.visibility,
            category=args.category,
        )
        if uploader
        else None
    )

    stats = {"imported": 0, "skipped": 0, "errors": 0, "missing": 0}
    run_id = state.start_run("platforms")
    delay = float(bot_cfg.get("delay_between_uploads", 3))

    for index, ref in enumerate(refs, start=1):
        if state.is_imported(ref.source, ref.source_id):
            logger.info("[%d/%d] Already imported: %s/%s", index, len(refs), ref.source, ref.source_id)
            stats["skipped"] += 1
            continue

        logger.info("[%d/%d] Reading %s", index, len(refs), ref.url)
        video = source.fetch_video(ref)
        if not video:
            stats["missing"] += 1
            stats["errors"] += 1
            continue

        if args.dry_run:
            print(
                f"{video.source}/{video.source_id} | {video.duration}s | "
                f"{video.creator_name or 'unknown'} | {video.title}\n  {video.download_url}"
            )
            stats["imported"] += 1
            continue

        try:
            assert importer is not None
            if importer.import_video(video, source):
                stats["imported"] += 1
                time.sleep(delay)
            else:
                stats["errors"] += 1
        except Exception as error:
            logger.error("Import failed for %s: %s", ref.url, error)
            stats["errors"] += 1

    state.finish_run(run_id, stats["imported"], stats["skipped"], stats["errors"])
    logger.info("Run complete: %s", stats)

    state.close()
    source.close()
    if uploader:
        uploader.close()


if __name__ == "__main__":
    main()
