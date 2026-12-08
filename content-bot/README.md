# Content Seeding Bot

Automated bot that downloads videos from open sources (Pexels, Pixabay, Coverr)
and uploads them through the Swipe pipeline using the configured admin account,
crediting the original creator in the title/description.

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
# Import from all sources
python run.py --source all --n 30

# Import from specific source
python run.py --source pexels --queries nature landscape ocean --n 10

# Show stats
python run.py --stats
```

## Requirements

- Python 3.10+
- Swipe backend running with admin login enabled
- API keys for Pexels/Pixabay/Coverr

## Scheduling

Run via cron or systemd timer:
```bash
# Daily at 3 AM
0 3 * * * cd /path/to/content-bot && venv/bin/python run.py --source all --n 50
```

## License

All downloaded videos are from sources that allow commercial use.
Pexels requires attribution (included in video description).
Pixabay and Coverr do not require attribution.