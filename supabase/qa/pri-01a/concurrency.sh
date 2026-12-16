#!/usr/bin/env bash
# Disposable local database only: two people decide about the same request at once.
set -euo pipefail
test ! -f supabase/.temp/project-ref
DB=postgresql://postgres:postgres@127.0.0.1:54322/postgres
ORG=f1c00000-0000-4000-8000-00000000000a
OPP=f1c00000-0000-4000-8000-000000000001
A=f1c00000-0000-4000-8000-0000000000a1
B=f1c00000-0000-4000-8000-0000000000a2
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
q(){ psql "$DB" -v ON_ERROR_STOP=1 -qAtc "$1"; }
q "insert into auth.users(id,email) values ('$A','pri-race-a@example.test'),('$B','pri-race-b@example.test');
insert into public.organizations(id,name,organization_type,status) values ('$ORG','Synthetic priority race','provider_company','active');
insert into public.organization_members(organization_id,user_id,role,is_active) values ('$ORG','$A','owner',true),('$ORG','$B','admin',true);
insert into public.romax_opportunities(id,organization_id,source_system,subject) values ('$OPP','$ORG','manual','Synthetic race');"
as(){
 psql "$DB" -v ON_ERROR_STOP=1 -qAt <<SQL
begin;
select set_config('request.jwt.claims','{"sub":"$1","role":"authenticated"}',true) \g /dev/null
set local role authenticated;
$2;
select pg_sleep(2) \g /dev/null
commit;
SQL
}
race(){
 as "$A" "$1" >"$tmp/a" 2>&1 & a=$!
 sleep 0.7
 as "$B" "$2" >"$tmp/b" 2>&1 & b=$!
 ra=0; rb=0; wait "$a" || ra=$?; wait "$b" || rb=$?
}
adjust(){ echo "select public.romax_priority_adjust('$ORG','$OPP',0,'$1','attention','Synthetic race','scheduled','Synthetic','fixture-1','{}')->>'outcome'"; }
race "$(adjust f1c00000-0000-4000-8000-000000000011)" "$(adjust f1c00000-0000-4000-8000-000000000012)"
test "$ra" = 0; test "$rb" != 0
grep -q '^saved$' "$tmp/a"; grep -q 'Priority revision conflict' "$tmp/b"
test "$(q "select count(*) from public.romax_priority_adjustments where opportunity_id='$OPP'")" = 1
send(){ echo "select public.romax_quote_sent_record('$ORG','$OPP',0,'$1','sent','2026-01-02T12:00:00Z',null,'Synthetic race')->>'outcome'"; }
race "$(send f1c00000-0000-4000-8000-000000000021)" "$(send f1c00000-0000-4000-8000-000000000022)"
test "$ra" = 0; test "$rb" != 0
grep -q '^saved$' "$tmp/a"; grep -q 'Send record conflict' "$tmp/b"
test "$(q "select count(*) from public.romax_quote_sent_events where opportunity_id='$OPP'")" = 1
test "$(q "select status from public.romax_opportunities where id='$OPP'")" = quoted
confirm(){ echo "select public.romax_readjustment_record('$ORG','$OPP',0,'$1','confirmed','Synthetic race')->>'outcome'"; }
# The request is quoted by now, so both confirmations would reopen it: only one may.
race "$(confirm f1c00000-0000-4000-8000-000000000031)" "$(confirm f1c00000-0000-4000-8000-000000000032)"
test "$ra" = 0; test "$rb" != 0
grep -q '^saved$' "$tmp/a"; grep -q 'Readjustment revision conflict' "$tmp/b"
test "$(q "select count(*) from public.romax_readjustment_events where opportunity_id='$OPP'")" = 1
test "$(q "select count(*) from public.romax_quote_sent_events where opportunity_id='$OPP'")" = 2
test "$(q "select status from public.romax_opportunities where id='$OPP'")" = new
echo ROMAX_PRI01A_CONCURRENCY=PASS
