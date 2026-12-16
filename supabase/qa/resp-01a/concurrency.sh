#!/usr/bin/env bash
# Disposable local database only: two people decide about the same request at once.
set -euo pipefail
test ! -f supabase/.temp/project-ref
DB=postgresql://postgres:postgres@127.0.0.1:54322/postgres
ORG=f1e00000-0000-4000-8000-00000000000a
OPP=f1e00000-0000-4000-8000-000000000001
A=f1e00000-0000-4000-8000-0000000000a1
B=f1e00000-0000-4000-8000-0000000000a2
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
q(){ psql "$DB" -v ON_ERROR_STOP=1 -qAtc "$1"; }
q "insert into auth.users(id,email) values ('$A','resp-race-a@example.test'),('$B','resp-race-b@example.test');
insert into public.organizations(id,name,organization_type,status) values ('$ORG','Synthetic responsible race','provider_company','active');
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
member(){ q "select id from public.organization_members where organization_id='$ORG' and user_id='$1'"; }
MA=$(member "$A"); MB=$(member "$B")
assign(){ echo "select public.romax_responsible_assign('$ORG','$OPP',0,'$1','$2','Synthetic race')->>'outcome'"; }
race "$(assign f1e00000-0000-4000-8000-000000000011 "$MA")" "$(assign f1e00000-0000-4000-8000-000000000012 "$MB")"
test "$ra" = 0; test "$rb" != 0
grep -q '^saved$' "$tmp/a"; grep -q 'Responsible revision conflict' "$tmp/b"
test "$(q "select count(*) from public.romax_responsible_events where opportunity_id='$OPP'")" = 1
test "$(q "select member_id from public.romax_responsible_current where opportunity_id='$OPP'")" = "$MA"
echo ROMAX_RESP01A_CONCURRENCY=PASS
