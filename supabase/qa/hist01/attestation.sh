#!/usr/bin/env bash
# HIST-01 data step, exercised ONLY against a disposable local Supabase database.
# All rows are synthetic; the organization id is the one the script targets.
set -euo pipefail

DB_CONTAINER="$(docker ps --format '{{.Names}}' | grep '^supabase_db_' | head -n 1)"
[ -n "$DB_CONTAINER" ] || { echo "FAIL: disposable database container missing" >&2; exit 1; }
db() { docker exec -i "$DB_CONTAINER" psql -X -q -At -v ON_ERROR_STOP=1 -U postgres -d postgres "$@"; }
SCRIPT=supabase/data/romax_hist01_sale_attestation.sql
ORG=a76fb740-78cf-4ed5-97dd-1e1e24fcab68

expect() { # label expected sql
  local got; got="$(db -c "$3")"
  [ "$got" = "$2" ] || { echo "FAIL: $1 (expected $2, got $got)" >&2; exit 1; }
  echo "ok - $1"
}
must_refuse() { # label
  if db < "$SCRIPT" >/tmp/hist01.log 2>&1; then echo "FAIL: $1 was accepted" >&2; exit 1; fi
  grep -q 'refusing partial attestation' /tmp/hist01.log || { cat /tmp/hist01.log >&2; exit 1; }
  echo "ok - $1 refused"
}
seed() { # from to
  db -c "INSERT INTO public.commercial_quote_history
          (organization_id,service_title,import_batch,import_source_key)
         SELECT '$ORG','Synthetic sale '||n,'QA-HIST01','qa-hist01-'||n
         FROM generate_series($1,$2) n"
}
CONF="SELECT count(*) FROM public.commercial_quote_sale_confirmations"
SOURCE_HASH="SELECT md5(string_agg(h::text, '|' ORDER BY h.id)) FROM public.commercial_quote_history h"

expect "clean install has the confirmations table and no data" 0 "$CONF"
must_refuse "empty database"

db -c "INSERT INTO public.organizations(id,name,organization_type)
       VALUES ('$ORG','Synthetic HIST01 provider','provider_company')"
seed 1 24
must_refuse "24 source rows"
expect "refusal writes nothing" 0 "$CONF"

seed 25 25
before="$(db -c "$SOURCE_HASH")"
db < "$SCRIPT"
expect "25 source rows are all attested" 25 "$CONF"
first="$(db -c "SELECT md5(string_agg(c::text, '|' ORDER BY c.history_id)) FROM public.commercial_quote_sale_confirmations c")"
db < "$SCRIPT"
expect "second run adds nothing" 25 "$CONF"
expect "second run rewrites nothing" "$first" "SELECT md5(string_agg(c::text, '|' ORDER BY c.history_id)) FROM public.commercial_quote_sale_confirmations c"
expect "historical rows are untouched" "$before" "$SOURCE_HASH"

seed 26 26
must_refuse "26 source rows"
expect "existing attestations survive a refusal" 25 "$CONF"

echo "ROMAX_HIST01_ATTESTATION=PASS"
