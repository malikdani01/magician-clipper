#!/usr/bin/env bash
# muse-poll.sh — run the Muse-connected Job System worker for Magician Clipper.
#
# The worker polls the local Laravel Job API for Queued jobs, renders their
# clips, and uploads the MP4s back to the same Job ID. In this environment
# Muse runs on the same VM and calls the local API (http://127.0.0.1:8000).
#
# Usage:
#   bash scripts/muse-poll.sh              # poll mode, every 5 minutes (default)
#   bash scripts/muse-poll.sh --once       # process one queued job, then exit
#   bash scripts/muse-poll.sh --once --job-id 37   # process only job 37, then exit
#   MUSE_POLL_INTERVAL=120 bash scripts/muse-poll.sh   # poll every 2 minutes
#
# Cron example (every 5 minutes, single-run mode — safe if a previous run
# is still working, because the worker claims one job at a time):
#   */5 * * * * cd /home/hatch/workspace/magician-clipper && bash scripts/muse-poll.sh --once >> services/video-engine/storage/logs/muse-worker.log 2>&1
#
# Loop mode (this script, no cron) is preferred on this VM: it keeps one
# long-lived poller instead of spawning a process every 5 minutes.
#
# The API key is read from backend/laravel/.env (MUSE_JOB_API_KEY) at
# runtime by the worker and is NEVER printed here or in any log.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENGINE_DIR="$REPO_ROOT/services/video-engine"
VENV_PY="$ENGINE_DIR/.venv/bin/python"
LOG_DIR="$ENGINE_DIR/storage/logs"
mkdir -p "$LOG_DIR"
LOG_FILE="$LOG_DIR/muse-worker.log"

if [ ! -x "$VENV_PY" ]; then
  echo "Worker venv python not found at $VENV_PY — run the video-engine setup first." >&2
  exit 1
fi

# Always-On round (2026-11-26): yt-dlp lives in /usr/local/bin, which is
# ephemeral — every VM replacement wipes it and link jobs then fail with
# "[Errno 2] No such file or directory: '/usr/local/bin/yt-dlp'". Keep a
# persistent copy in <workspace>/bin (survives replacements) and use it
# as the fallback: the system copy wins when present, the persistent
# copy is used only when it is missing, and it is downloaded here when
# missing from both places. A failed download only warns — it never
# blocks the poll, because upload jobs do not need yt-dlp at all.
PERSIST_BIN="$(dirname "$REPO_ROOT")/bin"
mkdir -p "$PERSIST_BIN"
if ! command -v yt-dlp >/dev/null 2>&1; then
  if [ -x "$PERSIST_BIN/yt-dlp" ]; then
    export PATH="$PERSIST_BIN:$PATH"
  else
    echo "yt-dlp not found — downloading a persistent copy to $PERSIST_BIN/yt-dlp ..." | tee -a "$LOG_FILE"
    if curl -fsSL https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o "$PERSIST_BIN/yt-dlp" \
        && chmod +x "$PERSIST_BIN/yt-dlp" \
        && "$PERSIST_BIN/yt-dlp" --version >/dev/null 2>&1; then
      echo "yt-dlp installed to $PERSIST_BIN/yt-dlp" | tee -a "$LOG_FILE"
      export PATH="$PERSIST_BIN:$PATH"
    else
      echo "WARNING: could not install yt-dlp to $PERSIST_BIN — link jobs will fail until it is installed." | tee -a "$LOG_FILE" >&2
      rm -f "$PERSIST_BIN/yt-dlp"
    fi
  fi
fi

# The worker also needs ffmpeg + ffprobe (system packages). They cannot
# be self-healed here (no apt installs on the poll path), so fail fast
# with a clear message instead of polling forever with broken jobs.
for _bin in ffmpeg ffprobe; do
  if ! command -v "$_bin" >/dev/null 2>&1; then
    echo "ERROR: required tool '$_bin' is missing — reinstall it (e.g. sudo apt-get install -y ffmpeg) before the worker can render clips." | tee -a "$LOG_FILE" >&2
    exit 1
  fi
done

# The Laravel backend must be running locally for the worker to do anything.
if ! curl -fsS -m 5 http://127.0.0.1:8000/up >/dev/null 2>&1; then
  echo "WARNING: Laravel backend not reachable at http://127.0.0.1:8000/up — is 'php artisan serve' running?" | tee -a "$LOG_FILE" >&2
fi

if [ "${1:-}" = "--once" ]; then
  shift
  # Batch 25: check due channel watches on the same API host before the
  # worker runs (best-effort — a failure here only logs and never blocks
  # the poll). The endpoint is throttled to 1/min and checks at most 10
  # watches per call; each watch only fires after its own interval
  # (30+ min), so a 5-minute poll cannot spam checks or duplicate jobs.
  # The key is read from backend/laravel/.env, exactly like the worker
  # reads it, and is never printed.
  _muse_key="$(grep -E '^MUSE_JOB_API_KEY=' "$REPO_ROOT/backend/laravel/.env" 2>/dev/null | cut -d= -f2- | tr -d '[:space:]' | sed -e 's/^"//' -e 's/"$//' -e "s/^'//" -e "s/'$//")"
  _muse_base="${LARAVEL_URL:-http://127.0.0.1:8000}"
  if [ -n "$_muse_key" ]; then
    _watch_out="$(curl -fsS -m 30 -X POST "$_muse_base/api/v1/muse/channel-watches/check" -H "X-Muse-Api-Key: $_muse_key" 2>&1 || true)"
    printf '%s\n' "channel-watch check: ${_watch_out:-<no response>}" >>"$LOG_FILE" 2>&1 || true
    # Full notification coverage (2026-12-06): same tick, same
    # pattern — remind due scheduled posts + expire lapsed plans
    # (best-effort, never blocks the poll).
    _due_out="$(curl -fsS -m 30 -X POST "$_muse_base/api/v1/muse/scheduled-posts/check-due" -H "X-Muse-Api-Key: $_muse_key" 2>&1 || true)"
    printf '%s\n' "scheduled-post due check: ${_due_out:-<no response>}" >>"$LOG_FILE" 2>&1 || true
  else
    printf '%s\n' "channel-watch check: skipped (MUSE_JOB_API_KEY not found in backend/laravel/.env)" >>"$LOG_FILE" 2>&1 || true
  fi
  unset _muse_key _muse_base _watch_out _due_out
  # Forward any extra flags (e.g. --job-id N) to the worker.
  exec "$VENV_PY" "$ENGINE_DIR/workers/muse_worker.py" --once "$@" >>"$LOG_FILE" 2>&1
fi

INTERVAL="${MUSE_POLL_INTERVAL:-300}"
echo "Starting Muse job worker in poll mode (interval ${INTERVAL}s, log: $LOG_FILE)"
exec "$VENV_PY" "$ENGINE_DIR/workers/muse_worker.py" --poll --interval "$INTERVAL" >>"$LOG_FILE" 2>&1
