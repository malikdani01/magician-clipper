#!/usr/bin/env bash
# Off-Render copy of the live Magician Clipper database backup.
#
# WHY THIS EXISTS: the admin panel's backup (POST /api/v1/admin/backup)
# is DATABASE ONLY and the file it creates lives on Render's ephemeral
# disk (storage/app/backups/) — a redeploy wipes it, exactly like the
# clips. This script pulls a fresh dump OFF Render every day and keeps
# it on this VM under ~/workspace/backups/, so a redeploy, a deleted
# service, or the free Postgres expiry (22 Dec 2026) cannot take the
# data with it.
#
# WHAT IT COVERS: the whole database — users, projects, jobs, clips
# metadata, presets, settings, plans, admin logs. WHAT IT DOES NOT
# COVER: clip / upload / brand-asset FILES (they live on Render's
# ephemeral disk and vanish on redeploy; only cloud storage — R2 keys
# still pending from the user — would save those). The script never
# writes anything to the live site except triggering the backup itself.
#
# SETUP (one step, done once by the user — the token is never printed
# or stored anywhere else):
#   1. Log in to https://magician-clipper-web.onrender.com as the admin.
#   2. In the browser console (F12), run:
#        localStorage.getItem('magician-clipper.token')
#      and copy the token string it prints (no quotes).
#   3. Save it here (chmod 600 — readable only by you):
#        mkdir -p ~/.config
#        printf '%s' 'PASTE_THE_TOKEN_HERE' > ~/.config/clipper-live-admin-token
#        chmod 600 ~/.config/clipper-live-admin-token
#   Until that file exists, this script exits 2 with these instructions
#   and the cron logs the miss — nothing is retried, nothing is wiped.
#
# USAGE:
#   bash scripts/backup-live-db.sh            # live (default)
#   LARAVEL_URL=http://127.0.0.1:8000 bash scripts/backup-live-db.sh   # local test
# Env overrides: CLIPPER_ADMIN_TOKEN_FILE, CLIPPER_BACKUP_DIR, CLIPPER_BACKUP_KEEP.
set -euo pipefail

LARAVEL_URL="${LARAVEL_URL:-https://magician-clipper.onrender.com}"
TOKEN_FILE="${CLIPPER_ADMIN_TOKEN_FILE:-$HOME/.config/clipper-live-admin-token}"
BACKUP_DIR="${CLIPPER_BACKUP_DIR:-$HOME/workspace/backups}"
KEEP="${CLIPPER_BACKUP_KEEP:-14}"
LOG_FILE="$BACKUP_DIR/backup.log"

mkdir -p "$BACKUP_DIR"
log() { printf '%s %s\n' "$(date '+%Y-%m-%d %H:%M:%S %Z')" "$*" | tee -a "$LOG_FILE"; }

if [ ! -s "$TOKEN_FILE" ]; then
    log "SKIP: admin token file missing or empty: $TOKEN_FILE"
    log "SETUP: log in as admin on $LARAVEL_URL, copy localStorage 'magician-clipper.token', save it to $TOKEN_FILE (chmod 600)."
    exit 2
fi
TOKEN="$(cat "$TOKEN_FILE")"

# 1. Trigger a fresh dump on the server (throttled 5/min — fine for daily).
CREATE_JSON="$(curl -sS --max-time 300 -X POST "$LARAVEL_URL/api/v1/admin/backup" \
    -H "Authorization: Bearer $TOKEN" -H "Accept: application/json")"
SERVER_FILE="$(printf '%s' "$CREATE_JSON" | python3 -c "import json,sys; print(json.load(sys.stdin).get('backup',{}).get('filename',''))" 2>/dev/null || true)"
if [ -z "$SERVER_FILE" ]; then
    log "FAIL: could not create a server backup: $CREATE_JSON"
    exit 1
fi
log "Server backup created: $SERVER_FILE"

# 2. Download the latest dump off the server.
STAMP="$(date '+%Y%m%d-%H%M%S')"
DEST="$BACKUP_DIR/clipper-db-$STAMP-$SERVER_FILE"
HTTP="$(curl -sS --max-time 300 -o "$DEST" -w "%{http_code}" \
    "$LARAVEL_URL/api/v1/admin/backup/download" \
    -H "Authorization: Bearer $TOKEN")"
if [ "$HTTP" != "200" ]; then
    log "FAIL: download returned HTTP $HTTP (kept partial file for inspection: $DEST)"
    exit 1
fi

# 3. Verify: gzip integrity + non-empty, then rotate old copies.
if ! gzip -t "$DEST" 2>/dev/null; then
    log "FAIL: downloaded file failed gzip integrity check: $DEST"
    exit 1
fi
SIZE="$(stat -c%s "$DEST")"
if [ "$SIZE" -le 100 ]; then
    log "FAIL: downloaded file suspiciously small ($SIZE bytes): $DEST"
    exit 1
fi
# Keep the newest $KEEP files, delete the rest.
# shellcheck disable=SC2012
ls -1t "$BACKUP_DIR"/clipper-db-*.sql.gz 2>/dev/null | tail -n +"$((KEEP + 1))" | xargs -r rm -f
log "OK: $DEST ($SIZE bytes, server file $SERVER_FILE)"
