#!/usr/bin/env bash
# ACT-04A: independent connections racing for the last pilot slot, then the operator rollback.
# Synthetic data, disposable local stack only.
set -euo pipefail
test ! -f supabase/.temp/project-ref
DB='postgresql://postgres:postgres@127.0.0.1:54322/postgres'
ORG='a4cc0000-0000-4000-8000-00000000000a'
OWNER='a4cc0000-0000-4000-8000-0000000000a1'
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
q() { psql "$DB" -v ON_ERROR_STOP=1 -qAtc "$1"; }
check() { if [ "$2" != "$3" ]; then echo "FAIL $1: expected $3, got $2"; exit 1; fi; echo "ok $1"; }

q "insert into auth.users(id,email) values ('$OWNER','pilot-race@example.test');
   insert into public.organizations(id,name,organization_type,status) values ('$ORG','Synthetic pilot race','provider_company','active');
   insert into public.organization_members(organization_id,user_id,role,is_active) values ('$ORG','$OWNER','owner',true);
   insert into public.romax_gmail_connections(organization_id,status,mailbox_email,refresh_ciphertext,connected_by,connected_at)
     values ('$ORG','connected','pilot-race@example.test','synthetic','$OWNER','2026-01-01T00:00:00Z');
   insert into public.romax_gmail_ai_settings(organization_id,auto_actions_enabled) values ('$ORG',true);"
q "select public.romax_gmail_ai_pilot_start('$ORG',5,3,10)" >/dev/null
for i in $(seq 1 8); do q "set role service_role; select public.romax_gmail_ai_enqueue('$ORG','race-$i','th-race-$i')" >/dev/null; done
q "set role service_role; select id||' '||lease_token||' '||message_id from public.romax_gmail_ai_claim('$ORG',8)" >"$tmp/jobs"
check 'eight leases' "$(wc -l <"$tmp/jobs" | tr -d ' ')" 8

# Each session holds its transaction open so the others must overlap it.
pids=()
while read -r job token msg; do
  psql "$DB" -v ON_ERROR_STOP=1 -qAt <<SQL >"$tmp/$msg" &
begin;
set local role service_role;
select r->>'action'||':'||(r->>'reason') from public.romax_gmail_ai_apply('$ORG','$job','$token',
  jsonb_build_object('action','create','reason','synthetic','intent','quote_request','classifier_version','mock-1',
    'evidence',jsonb_build_array(jsonb_build_object('messageId','$msg','excerpt','Synthetic')),'references','[]'::jsonb,
    'source',jsonb_build_object('subject','Synthetic $msg','sender','$msg@example.test','sender_authenticated',true,
      'received_at','2026-01-15T10:00:00Z','snippet','Synthetic'))) r;
select pg_sleep(1);
commit;
SQL
  pids+=($!)
done <"$tmp/jobs"
for p in "${pids[@]}"; do wait "$p"; done
cat "$tmp"/race-* | sed '/^$/d' >"$tmp/all"
check 'exactly three created' "$(grep -c '^create:' "$tmp/all")" 3
check 'five sent to a person' "$(grep -c '^alert:pilot_daily_limit$' "$tmp/all")" 5
check 'three rows' "$(q "select count(*) from public.romax_opportunities where organization_id='$ORG'")" 3
check 'eight decisions kept' "$(q "select count(*) from public.romax_gmail_ai_decisions where organization_id='$ORG'")" 8
check 'five alerts kept' "$(q "select count(*) from public.romax_gmail_ai_alerts where organization_id='$ORG' and status='pending'")" 5

psql "$DB" -v ON_ERROR_STOP=1 -q -f supabase/ops/act-04a/stop_all.sql >/dev/null
check 'rollback switches everything off' "$(q "select count(*) from public.romax_gmail_ai_settings where auto_actions_enabled")" 0
check 'rollback closes the pilots' "$(q "select count(*) from public.romax_gmail_ai_pilots where stopped_at is null")" 0
check 'rollback keeps the records' "$(q "select count(*) from public.romax_opportunities where organization_id='$ORG'")" 3
echo 'ROMAX_ACT_04A_CONCURRENCY=PASS'
