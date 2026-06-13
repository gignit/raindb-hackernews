#!/usr/bin/env bash
#
# ingest.sh [profile] -- bulk-load every pending chunk into the hn-items
# formation. The chunk files are JSON arrays, which is exactly what
# `raindb-cli droplet create --file` accepts (the bulk path). Idempotent:
# re-ingesting writes new revisions of the same itemIds. Resumable: each
# ingested chunk gets a .done marker; re-runs skip them.
#
# Run anywhere raindb-cli + the data/ dir exist -- including the AWS api
# instance for S3-local speed. Long runs belong under the runner MCP.
#
#   PARALLEL=4 scripts/sync/ingest.sh core.prod.raindb-hackernews
# ----------------------------------------------------------------------------
set -uo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"
CHUNKS="$REPO_DIR/data/chunks"
PROFILE="${1:-$(git -C "$REPO_DIR" config --local --get raindb.profile 2>/dev/null || true)}"
PARALLEL="${PARALLEL:-4}"

[ -n "$PROFILE" ] || { echo "[ingest] no profile (arg or git config raindb.profile)"; exit 1; }
[ -d "$CHUNKS" ] || { echo "[ingest] no chunks at $CHUNKS -- run backfill.mjs first"; exit 1; }

ingest_one() {
  local f="$1"
  [ -e "${f}.done" ] && return 0
  local out
  out=$(raindb-cli --profile "$PROFILE" --timeout 300 droplet create \
        --formation hn-items --file "$f" 2>&1)
  local ok
  ok=$(printf '%s\n' "$out" | grep -c 'true')
  if [ "$ok" -gt 0 ]; then
    echo "$ok" > "${f}.done"
    echo "[ingest] $(basename "$f"): $ok written"
  else
    echo "[ingest] $(basename "$f"): FAILED -- $(printf '%s' "$out" | head -2)"
    return 1
  fi
}
export -f ingest_one
export PROFILE

# NOTE: flows stay ON (no --trigger-flows=false). The periscope-pool
# onDroplet action is what feeds the SQL plane its first parquet; the
# stream tier's cron is a top-up, not a substitute. Pooling walks the
# by-update index (dropletId-keyed = time-ordered cursor) -- learned the
# hard way; see crexp LESSONS_LEARNED #2/#3.

FILES=$(ls "$CHUNKS"/chunk_*.json 2>/dev/null | sort)
TOTAL=$(echo "$FILES" | grep -c . || true)
PENDING=$(echo "$FILES" | while read -r f; do [ -e "${f}.done" ] || echo "$f"; done)
NPEND=$(echo "$PENDING" | grep -c . || true)
echo "[ingest] $TOTAL chunks, $NPEND pending, parallel=$PARALLEL, profile=$PROFILE"
[ "$NPEND" -eq 0 ] && { echo "[ingest] nothing to do"; exit 0; }

echo "$PENDING" | xargs -P "$PARALLEL" -I {} bash -c 'ingest_one "$@"' _ {}

DONE=$(ls "$CHUNKS"/*.done 2>/dev/null | wc -l)
WRITTEN=$(cat "$CHUNKS"/*.done 2>/dev/null | awk '{s+=$1} END {print s+0}')
echo "[ingest] complete: $DONE/$TOTAL chunks done, $WRITTEN droplets written total."
echo "[ingest] verify with: bash scripts/sync/verify.sh $PROFILE"
