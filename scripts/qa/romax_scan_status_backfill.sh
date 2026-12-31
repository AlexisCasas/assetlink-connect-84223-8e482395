#!/usr/bin/env bash
set -euo pipefail
DB=${DB:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}
M=supabase/migrations/20261231120000_romax_scan_attachment_status_sync.sql
HOLD=$(mktemp)
moved=0
cleanup() {
  if [ "$moved" = 1 ] && [ -f "$HOLD" ]; then mv "$HOLD" "$M"; fi
  supabase stop --no-backup >/dev/null 2>&1 || true
  rm -f "$HOLD"
}
trap cleanup EXIT
test ! -f supabase/.temp/project-ref
mv "$M" "$HOLD"
moved=1
supabase start
psql "$DB" -v ON_ERROR_STOP=1 -f supabase/qa/romax-scan-status/backfill-before.sql
mv "$HOLD" "$M"
moved=0
psql "$DB" -v ON_ERROR_STOP=1 --single-transaction -f "$M"
psql "$DB" -v ON_ERROR_STOP=1 -f supabase/qa/romax-scan-status/backfill-after.sql
supabase test db
