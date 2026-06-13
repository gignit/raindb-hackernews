#!/usr/bin/env bash
# verify.sh [profile] -- count what actually landed, straight from SQL.
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"
PROFILE="${1:-$(git -C "$REPO_DIR" config --local --get raindb.profile 2>/dev/null || true)}"
[ -n "$PROFILE" ] || { echo "no profile"; exit 1; }

raindb-cli --profile "$PROFILE" sql -c "
  SELECT itemType,
         COUNT(*)                                  AS items,
         MIN(strftime(to_timestamp(timeUnix), '%Y-%m-%d')) AS oldest,
         MAX(strftime(to_timestamp(timeUnix), '%Y-%m-%d')) AS newest
  FROM entity.\"hn-items\"
  GROUP BY itemType ORDER BY items DESC"
