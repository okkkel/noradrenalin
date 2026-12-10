# Content Seeding Bot

Automated bot that downloads videos from open sources (Pexels, Pixabay, Coverr)
and uploads them through the Swipe pipeline using the configured admin account,
keeping source/creator metadata out of the public title and description.

## Setup

```bash
cd content-bot
python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt
cp config.example.yaml config.yaml
# Edit config.yaml with your API keys
```

## Usage

```bash
# Import from all stock sources
python run.py --source all --n 30

# Import from a specific stock source
python run.py --source pexels --queries nature landscape ocean --n 10

# Exactly two videos per configured search term
python run.py --source pexels --per-query 2 --n 100

# Pexels' most popular videos (no search query)
python run.py --popular --n 20

# Search for relevant portrait clips and upload them
python run.py --source pexels \
  --queries "funny dogs" "street food" "basketball trick shot" "dance" \
  --per-query 2 --n 8

# Show stats
python run.py --stats
```

Keyword searches use the configured stock-video API and upload matching clips
directly; they do not need a URL list. `import_urls.py` is for specific platform
video links and only imports content you own or may redistribute.

## Import from platforms (yt-dlp)

`import_urls.py` downloads direct video URLs, playlists and channel pages from
every site supported by [yt-dlp](https://github.com/yt-dlp/yt-dlp) (YouTube,
TikTok, Instagram, Vimeo, X, …), reads their metadata and pushes them through
the normal Swipe upload pipeline.

> **Rights:** yt-dlp is only a download tool. Only import videos you own or have
> explicit permission to redistribute. The script refuses to run without
> `--confirm-rights` (or `sources.platforms.confirm_rights: true`).

```bash
source venv/bin/activate
pip install -r requirements.txt   # installs yt-dlp

# One or more direct URLs
python import_urls.py --urls "https://youtu.be/…" --confirm-rights

# A file with one URL per line (# comments allowed), including playlists/channels
python import_urls.py --urls-file urls.txt --limit 50 --confirm-rights

# Preview metadata without uploading anything
python import_urls.py --urls-file urls.txt --dry-run --confirm-rights

# Login-gated content: pass browser cookies
python import_urls.py --urls-file urls.txt --cookies-from-browser chrome --confirm-rights
```

Optional flags: `--max-duration 120`, `--category tech`,
`--visibility public|unlisted|private`, `--format "best[ext=mp4]/best"`.
The defaults live in `sources.platforms` in `config.yaml`. If you choose a
format that needs muxing (`bestvideo+bestaudio`), install `ffmpeg` on the host.

The backend's `MAX_FILE_SIZE_MB` (default `100`) applies to imported files too.
Keep `--max-duration` low enough for your target quality, or raise the backend
limit together with `STORAGE_QUOTA_MB`.

Every imported video keeps its title and original description. Stock-source
API metadata is not copied into public details; imports are tracked in
`bot_state.db` so re-running the same URL is a no-op.

## Requirements

- Python 3.10+
- Swipe backend running with admin login enabled
- API keys for Pexels/Pixabay/Coverr (stock sources only)
- `yt-dlp` for `import_urls.py` (installed via `requirements.txt`)
- `ffmpeg` only if you override the default single-file format

## Scheduling

Run via cron or systemd timer:
```bash
# Daily at 3 AM
0 3 * * * cd /path/to/content-bot && venv/bin/python run.py --source all --n 50
```

## License

Use only footage permitted by the relevant source license. Pexels attribution
is appreciated but optional; source and creator identifiers remain in the
bot's local state rather than appearing as duplicate public description text.