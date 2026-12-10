#!/usr/bin/env python3
"""Content Seeding Bot for Swipe.

Downloads videos from open sources (Pexels, Pixabay, Coverr) and uploads them
through the Swipe pipeline under creator profiles.

Usage:
    python run.py --source pexels --queries nature landscape --n 10
    python run.py --source all --n 30
    python run.py --stats
"""

import argparse
import logging
import sys
import yaml

from state import BotState
from importer import Importer
from uploader import SwipeUploader

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("bot")


def load_config(path: str = "config.yaml") -> dict:
    with open(path) as f:
        return yaml.safe_load(f)


def get_access_token(config: dict) -> str:
    """Get or create an access token."""
    token = config.get("swipe", {}).get("access_token", "")
    if token:
        return token

    # Login as admin
    import httpx
    backend_url = config["swipe"]["backend_url"].rstrip("/")
    resp = httpx.post(
        f"{backend_url}/api/auth/admin/login",
        json={
            "email": config["swipe"]["admin_email"],
            "password": config["swipe"]["admin_password"],
        },
    )
    if resp.status_code == 200:
        token = resp.json().get("access_token")
        logger.info("Admin login successful")
        return token
    elif resp.status_code == 404:
        logger.error("Admin login disabled. Set ADMIN_LOGIN_ENABLED=true in backend .env")
        sys.exit(1)
    else:
        logger.error(f"Admin login failed: {resp.status_code} {resp.text}")
        sys.exit(1)


def main():
    parser = argparse.ArgumentParser(description="Swipe Content Seeding Bot")
    parser.add_argument("--config", default="config.yaml", help="Config file path")
    parser.add_argument("--source", default="all", help="Source: pexels, pixabay, coverr, all")
    parser.add_argument("--queries", nargs="*", help="Search queries (overrides config)")
    parser.add_argument("--n", type=int, default=None, help="Max videos per run")
    parser.add_argument(
        "--per-query",
        type=int,
        default=None,
        help="Max videos per search query (default: sources.<name>.per_query or 5)",
    )
    parser.add_argument(
        "--popular",
        action="store_true",
        help="Import Pexels' most popular videos instead of searching queries",
    )
    parser.add_argument("--stats", action="store_true", help="Show import stats")
    args = parser.parse_args()

    config = load_config(args.config)
    state = BotState(config.get("bot", {}).get("state_db", "bot_state.db"))

    if args.stats:
        print(state.stats())
        state.close()
        return

    # Get access token
    token = get_access_token(config)
    if not token:
        logger.error("Could not obtain access token")
        sys.exit(1)

    uploader = SwipeUploader(config["swipe"]["backend_url"], token)
    importer = Importer(state, uploader, config)

    if args.popular:
        # Popular videos are a single feed, so `--n` is the total count.
        stats = importer.run_popular(
            "pexels",
            per_page=20,
            max_videos=args.n or 20,
        )
    else:
        # Determine sources
        sources_cfg = config.get("sources", {})
        if args.source == "all":
            sources = [
                s
                for s in ["pexels", "pixabay", "coverr"]
                if sources_cfg.get(s, {}).get("enabled", False)
            ]
        else:
            sources = [args.source]

        # Determine queries
        if args.queries:
            queries = args.queries
        else:
            queries = []
            for s in sources:
                queries.extend(sources_cfg.get(s, {}).get("queries", []))
            queries = list(dict.fromkeys(queries))  # dedup

        max_videos = args.n or config.get("bot", {}).get("max_videos_per_run", 30)
        stats = importer.run(
            sources,
            queries,
            per_query=args.per_query,
            max_videos=max_videos,
        )

    logger.info(f"Run complete: {stats}")
    state.close()
    uploader.close()


if __name__ == "__main__":
    main()