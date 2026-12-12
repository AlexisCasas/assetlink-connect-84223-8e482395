#!/usr/bin/env bash
# Two people resolving the same alert at once. Synthetic data, disposable local stack only.
set -euo pipefail
test ! -f supabase/.temp/project-ref
DB='postgresql://postgres:postgres@127.0.0.1:54322/postgres'
ORG='e3fc0000-0000-4000-8000-00000000000a'
A='e3fc0000-0000-4000-8000-0000000000a1'
B='e3fc0000-0000-4000-8000-0000000000a2'
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

q() { psql "$DB" -v ON_ERROR_STOP=1 -qAtc "$1"; }
held() { # $1 user, $2 action, $3 intent, $4 alert
  psql "$DB" -v ON_ERROR_STOP=1 -qAt <<SQL
begin;
select set_config('request.jwt.claims','{"sub":"$1","role":"authenticated"}',true) \g /dev/null
set local role authenticated;
select public.romax_commercial_alert_resolve('$ORG','$4','$2','$3','Synthetic reason')->>'outcome';
select pg_sleep(2) \g /dev/null
commit;
SQL
}
check() { if [ "$2" != "$3" ]; then echo "FAIL $1: expected $3, got $2"; exit 1; fi; echo "ok $1"; }

q "insert into auth.users(id,email) values ('$A','f-race-a@example.test'),('$B','f-race-b@example.test');
   insert into public.organizations(id,name,organization_type,status) values ('$ORG','Synthetic F race','provider_company','active');
   insert into public.organization_members(organization_id,user_id,role,is_active) values ('$ORG','$A','owner',true),('$ORG','$B','admin',true);"

for case in 'create quote_request' 'dismiss spam'; do
  read -r action intent <<<"$case"
  alert=$(q "insert into public.romax_gmail_ai_alerts(organization_id,thread_id,first_message_id,reason,subject)
    values ('$ORG','th-$action','m-$action','ambiguous','Synthetic') returning id")
  echo "== two people, same alert: $action"
  held "$A" "$action" "$intent" "$alert" >"$tmp/a" & a=$!
  sleep 0.7
  held "$B" "$action" "$intent" "$alert" >"$tmp/b" & b=$!
  wait "$a"; wait "$b"
  check 'one winner' "$(cat "$tmp/a" "$tmp/b" | grep -c '^resolved$')" 1
  check 'the other is told' "$(cat "$tmp/a" "$tmp/b" | grep -c '^already_resolved$')" 1
  check 'one resolution' "$(q "select count(*) from public.romax_gmail_ai_alert_resolutions where alert_id='$alert'")" 1
done
check 'one opportunity' "$(q "select count(*) from public.romax_opportunities where organization_id='$ORG'")" 1
echo 'ROMAX_GMAIL_IA_03F_CONCURRENCY=PASS'
