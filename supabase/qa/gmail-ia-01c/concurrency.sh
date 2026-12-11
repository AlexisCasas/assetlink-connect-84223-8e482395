#!/usr/bin/env bash
# Independent connections racing each other. Synthetic data, disposable local stack only.
set -euo pipefail
test ! -f supabase/.temp/project-ref
DB='postgresql://postgres:postgres@127.0.0.1:54322/postgres'
ORG='e1cc0000-0000-4000-8000-00000000000a'
OWNER='e1cc0000-0000-4000-8000-0000000000a1'
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

q() { psql "$DB" -v ON_ERROR_STOP=1 -qAtc "$1"; }
# Runs a statement as service_role and keeps the transaction open so the other session must overlap it.
held() { psql "$DB" -v ON_ERROR_STOP=1 -qAt <<SQL
begin;
set local role service_role;
$1;
select pg_sleep(2);
commit;
SQL
}
race() { # $1 first statement, $2 second statement
  held "$1" >"$tmp/a" & local a=$!
  sleep 0.7
  held "$2" >"$tmp/b" & local b=$!
  wait "$a"; wait "$b"
  cat "$tmp/a" "$tmp/b" | sed '/^$/d' >"$tmp/all"
  cat "$tmp/all"
}
check() { # $1 label, $2 actual, $3 expected
  if [ "$2" != "$3" ]; then echo "FAIL $1: expected $3, got $2"; exit 1; fi
  echo "ok $1"
}
lease() { # $1 message, $2 thread -> "job_id token"
  q "set role service_role; select public.romax_gmail_ai_enqueue('$ORG','$1','$2')" >/dev/null
  q "set role service_role; select id||' '||lease_token from public.romax_gmail_ai_claim('$ORG',1)"
}
apply_sql() { # $1 job, $2 token, $3 message, $4 references json
  echo "select r->>'outcome'||':'||coalesce(r->>'action','') from public.romax_gmail_ai_apply('$ORG','$1','$2',
    jsonb_build_object('action','create','reason','synthetic','intent','quote_request','classifier_version','mock-1',
      'evidence',jsonb_build_array(jsonb_build_object('messageId','$3','excerpt','Synthetic')),'references','$4'::jsonb,
      'source',jsonb_build_object('subject','Synthetic $3','sender','buyer@example.test','sender_authenticated',true,'received_at','2026-01-15T10:00:00Z','snippet','Synthetic'))) r"
}

q "insert into auth.users(id,email) values ('$OWNER','ia-race@example.test');
   insert into public.organizations(id,name,organization_type,status) values ('$ORG','Synthetic IA race','provider_company','active');
   insert into public.organization_members(organization_id,user_id,role,is_active) values ('$ORG','$OWNER','owner',true);
   insert into public.romax_gmail_connections(organization_id,status,mailbox_email,refresh_ciphertext,connected_by,connected_at)
     values ('$ORG','connected','race@example.test','synthetic','$OWNER','2026-01-01T00:00:00Z');
   insert into public.romax_gmail_ai_settings values ('$ORG',true);"

echo '== concurrent enqueue of the same message'
race "select public.romax_gmail_ai_enqueue('$ORG','race-enq','th-enq')" "select public.romax_gmail_ai_enqueue('$ORG','race-enq','th-enq')"
check 'one id returned to both' "$(sort -u "$tmp/all" | wc -l | tr -d ' ')" 1
check 'one row' "$(q "select count(*) from public.romax_gmail_ai_queue where message_id='race-enq'")" 1
q "update public.romax_gmail_ai_queue set available_at=now()+interval '1 day' where organization_id='$ORG'"

echo '== two workers claiming at once'
for i in 1 2 3 4; do q "set role service_role; select public.romax_gmail_ai_enqueue('$ORG','race-claim-$i','th-claim-$i')" >/dev/null; done
race "select id from public.romax_gmail_ai_claim('$ORG',2)" "select id from public.romax_gmail_ai_claim('$ORG',2)"
check 'four claims' "$(wc -l <"$tmp/all" | tr -d ' ')" 4
check 'no job claimed twice' "$(sort -u "$tmp/all" | wc -l | tr -d ' ')" 4
q "update public.romax_gmail_ai_queue set state='done',lease_token=null,lease_until=null where organization_id='$ORG' and state='processing'"

echo '== concurrent recovery of an expired lease'
read -r job token <<<"$(lease race-expired th-expired)"
q "update public.romax_gmail_ai_queue set lease_until=clock_timestamp()-interval '1 second' where id='$job'"
race "select id from public.romax_gmail_ai_claim('$ORG',1)" "select id from public.romax_gmail_ai_claim('$ORG',1)"
check 'recovered exactly once' "$(wc -l <"$tmp/all" | tr -d ' ')" 1
check 'second attempt' "$(q "select attempts from public.romax_gmail_ai_queue where id='$job'")" 2
q "update public.romax_gmail_ai_queue set state='done',lease_token=null,lease_until=null where id='$job'"

echo '== two workers applying the same job'
read -r job token <<<"$(lease race-same th-same)"
race "$(apply_sql "$job" "$token" race-same '[]')" "$(apply_sql "$job" "$token" race-same '[]')"
check 'one creation' "$(grep -c '^applied:create$' "$tmp/all")" 1
check 'one noop' "$(grep -c '^noop:$' "$tmp/all")" 1
check 'one opportunity' "$(q "select count(*) from public.romax_opportunities where organization_id='$ORG' and source_thread_id='th-same'")" 1

echo '== same reference arriving in two conversations at once'
read -r job1 token1 <<<"$(lease race-ref-1 th-ref-1)"
read -r job2 token2 <<<"$(lease race-ref-2 th-ref-2)"
race "$(apply_sql "$job1" "$token1" race-ref-1 '["SC-30001"]')" "$(apply_sql "$job2" "$token2" race-ref-2 '["SC-30001"]')"
check 'one creation' "$(grep -c '^applied:create$' "$tmp/all")" 1
check 'one link' "$(grep -c '^applied:link$' "$tmp/all")" 1
check 'one opportunity for the reference' "$(q "select count(*) from public.romax_opportunities where organization_id='$ORG' and source_thread_id like 'th-ref-%'")" 1

manual_sql() { # $1 thread, $2 message
  echo "select public.romax_confirm_gmail_import('$ORG','$OWNER','2026-01-01T00:00:00Z',repeat('9',64),repeat('b',64),clock_timestamp()+interval '4 minutes','$1','$2','Synthetic manual import','buyer@example.test',clock_timestamp()-interval '1 minute','Synthetic','Synthetic')->>'outcome'"
}
echo '== manual import racing the engine on one conversation'
read -r job token <<<"$(lease race-manual th-manual)"
race "$(manual_sql th-manual race-manual)" "$(apply_sql "$job" "$token" race-manual '[]')"
check 'manual import wins' "$(grep -c '^imported$' "$tmp/all")" 1
check 'engine links instead of duplicating' "$(grep -c '^applied:link$' "$tmp/all")" 1
check 'one opportunity' "$(q "select count(*) from public.romax_opportunities where organization_id='$ORG' and source_thread_id='th-manual'")" 1

echo 'ROMAX_GMAIL_IA_01C_CONCURRENCY=PASS'
