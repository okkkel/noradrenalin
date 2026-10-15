#!/usr/bin/env bash
set -euo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
S3_DIR="$PROJECT_ROOT/.data/moto"
VENV="$S3_DIR/venv"
PORT="${LOCAL_S3_PORT:-9200}"
BUCKET="${R2_BUCKET_NAME:-swipe-videos}"
export R2_ENDPOINT_URL="${R2_ENDPOINT_URL:-http://127.0.0.1:${PORT}}"
export R2_BUCKET_NAME="$BUCKET"

mkdir -p "$S3_DIR"
if [[ ! -x "$VENV/bin/python" ]]; then
  python3 -m venv "$VENV"
fi

port_line="$(ss -ltnp 2>/dev/null | grep -E "127\\.0\\.0\\.1:${PORT}\\b" || true)"
if [[ -n "$port_line" ]]; then
  port_pid="$(sed -n 's/.*pid=\([0-9][0-9]*\).*/\1/p' <<<"$port_line")"
  port_command="$(ps -p "$port_pid" -o args= 2>/dev/null || true)"
  if [[ "$port_command" == *"moto.server"* ]]; then
    echo "Local S3 service is already running on http://127.0.0.1:${PORT} (PID ${port_pid})."
    "$VENV/bin/python" "$PROJECT_ROOT/scripts/init-local-s3.py"
    exit 0
  fi
  echo "Port ${PORT} is occupied by another process: ${port_command:-unknown process}" >&2
  exit 1
fi

"$VENV/bin/pip" install --quiet 'moto[server]'
echo "Starting local S3 service for bucket '${BUCKET}' on http://127.0.0.1:${PORT}"
"$VENV/bin/python" -m moto.server -H 127.0.0.1 -p "$PORT" &
moto_pid=$!
trap 'kill "$moto_pid" 2>/dev/null || true' EXIT INT TERM

"$VENV/bin/python" "$PROJECT_ROOT/scripts/init-local-s3.py"
wait "$moto_pid"
