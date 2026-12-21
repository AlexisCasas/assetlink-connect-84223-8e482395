#!/usr/bin/env bash
set -euo pipefail
test ! -f supabase/.temp/project-ref
DB='postgresql://postgres:postgres@127.0.0.1:54322/postgres'
tmp=$(mktemp -d)
cleanup() {
 for pid in "${a:-}" "${b:-}"; do
  if [ -n "$pid" ]; then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; fi
 done
 rm -rf "$tmp"
}
trap cleanup EXIT
psql() { command timeout --signal=TERM --kill-after=5s 60s psql "$@"; }
export PGOPTIONS='-c statement_timeout=30000 -c lock_timeout=10000'
# These cases predate the one-document gate; the gate has its own tests.
psql "$DB" -v ON_ERROR_STOP=1 -c "DELETE FROM romax_extract_private.document_gate"
job=$(psql "$DB" -Atc "SELECT id FROM romax_extract_private.jobs WHERE attachment_id='e4e10000-0000-4000-8000-000000000010'")
lease=$(psql "$DB" -Atc "SELECT lease_token FROM romax_extract_private.jobs WHERE id='$job'")
psql "$DB" -v ON_ERROR_STOP=1 -At <<SQL > /dev/null
SET ROLE service_role;
SELECT public.romax_extract_finish('e4e10000-0000-4000-8000-000000000001','e4e10000-0000-4000-8000-000000000004','$job','$lease','aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa','succeeded',NULL,'[{"location":{"page":1,"block":1},"excerpt":"Synthetic"}]','[{"kind":"item","evidence_ordinal":1,"proposal":{"description":"Synthetic"}}]');
SQL
run=$(psql "$DB" -Atc "SELECT id FROM romax_extract_private.runs WHERE job_id='$job'")
for n in 80 81; do
 psql "$DB" -v ON_ERROR_STOP=1 -At >"$tmp/$n" 2>&1 <<SQL &
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','e4e10000-0000-4000-8000-000000000003',false);
SELECT public.romax_extract_review_human('e4e10000-0000-4000-8000-000000000001','e4e10000-0000-4000-8000-000000000004','e4e10000-0000-4000-8000-000000000010',1,'$run',1,0,'e4e10000-0000-4000-8000-0000000000$n','accepted',NULL,NULL,false);
SQL
 if [ "$n" = 80 ]; then a=$!; else b=$!; fi
done
set +e
wait "$a"; ra=$?; wait "$b"; rb=$?
set -e
test "$(( (ra == 0) + (rb == 0) ))" = 1
grep -q 'Review version conflict' "$tmp/80" "$tmp/81"
test "$(psql "$DB" -Atc "SELECT count(*) FROM romax_extract_private.review_events WHERE run_id='$run'")" = 1
echo ROMAX_GMAIL4E4C_CONCURRENCY=PASS
