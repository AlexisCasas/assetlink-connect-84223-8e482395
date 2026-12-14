#!/usr/bin/env bash
# Disposable local database only; two reviewers race over the same held mail.
set -euo pipefail
test ! -f supabase/.temp/project-ref
DB=postgresql://postgres:postgres@127.0.0.1:54322/postgres
ORG=e3bc0000-0000-4000-8000-00000000000a
A=e3bc0000-0000-4000-8000-0000000000a1
B=e3bc0000-0000-4000-8000-0000000000a2
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
q(){ psql "$DB" -v ON_ERROR_STOP=1 -qAtc "$1"; }
q "insert into auth.users(id,email) values ('$A','held-race-a@example.test'),('$B','held-race-b@example.test');
insert into public.organizations(id,name,organization_type,status) values ('$ORG','Synthetic held race','provider_company','active');
insert into public.organization_members(organization_id,user_id,role,is_active) values ('$ORG','$A','owner',true),('$ORG','$B','admin',true);"
job=$(q "insert into public.romax_gmail_ai_queue(organization_id,message_id,thread_id,available_at) values ('$ORG','held-race','thread-race','infinity') returning id")
resolve(){
 psql "$DB" -v ON_ERROR_STOP=1 -qAt <<SQL
begin;
select set_config('request.jwt.claims','{"sub":"$1","role":"authenticated"}',true) \g /dev/null
set local role authenticated;
select public.romax_held_mail_resolve('$ORG','$job','$2','Synthetic reason')->>'outcome';
select pg_sleep(2) \g /dev/null
commit;
SQL
}
resolve "$A" handled_no_opportunity >"$tmp/a" & a=$!
sleep 0.7
resolve "$B" noncommercial >"$tmp/b" & b=$!
wait "$a"; wait "$b"
test "$(cat "$tmp/a" "$tmp/b" | grep -c '^resolved$')" = 1
test "$(cat "$tmp/a" "$tmp/b" | grep -c '^already_resolved$')" = 1
test "$(q "select count(*) from romax_reconciliation_private.resolutions where queue_id='$job'")" = 1
test "$(q "select state from public.romax_gmail_ai_queue where id='$job'")" = done
test "$(q "select count(*) from public.romax_opportunities where organization_id='$ORG'")" = 0
echo ROMAX_ACT03B_CONCURRENCY=PASS
