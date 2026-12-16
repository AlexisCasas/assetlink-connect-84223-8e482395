#!/usr/bin/env bash
# Disposable local database only. Applies the two migrations of this change on top of a database that
# already holds the previous schema and data, and proves that nothing that existed was changed.
set -euo pipefail
test ! -f supabase/.temp/project-ref
DB=postgresql://postgres:postgres@127.0.0.1:54322/postgres
saved=$1
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
q(){ psql "$DB" -v ON_ERROR_STOP=1 -qAtc "$1"; }
NEW='romax_(priority|quote_sent|readjustment|responsible|not_quoted|commercial_actor)'

test "$(q "select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname ~ '^$NEW'")" = 0

q "insert into auth.users(id,email) values ('f2a00000-0000-4000-8000-0000000000a1','upgrade@example.test');
insert into public.organizations(id,name,organization_type,status) values ('f2a00000-0000-4000-8000-00000000000a','Synthetic upgrade','provider_company','active');
insert into public.organization_members(organization_id,user_id,role,is_active) values ('f2a00000-0000-4000-8000-00000000000a','f2a00000-0000-4000-8000-0000000000a1','owner',true);
insert into public.romax_opportunities(id,organization_id,source_system,subject,status) values ('f2a00000-0000-4000-8000-000000000001','f2a00000-0000-4000-8000-00000000000a','manual','Synthetic before upgrade','quoted');"

snapshot(){
  # One line per object: policy and trigger definitions span several lines.
  q "select regexp_replace(line, '[[:space:]]+', ' ', 'g') from (
     select 'function|'||p.oid::regprocedure::text||'|'||md5(p.prosrc)||'|'||coalesce(p.proacl::text,'') from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'
     union all select 'relation|'||c.relname||'|'||c.relkind::text||'|'||c.relrowsecurity||'|'||coalesce(c.relacl::text,'') from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','v','m','S')
     union all select 'policy|'||tablename||'|'||policyname||'|'||cmd||'|'||coalesce(qual,'')||'|'||coalesce(with_check,'') from pg_policies where schemaname='public'
     union all select 'trigger|'||pg_get_triggerdef(t.oid) from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and not t.tgisinternal
     union all select 'row|'||md5(o::text) from public.romax_opportunities o) s(line)" | LC_ALL=C sort
}
snapshot >"$tmp/before"
for f in 20261216170000_romax_priority_and_quote_sent.sql 20261216180000_romax_responsible_and_not_quoted.sql; do
  psql "$DB" -v ON_ERROR_STOP=1 -q --single-transaction -c "set local lock_timeout = '5s'" -f "$saved/$f"
done
snapshot >"$tmp/after"

LC_ALL=C comm -23 "$tmp/before" "$tmp/after" >"$tmp/changed"
if test -s "$tmp/changed"; then echo "Changed or removed:"; cat "$tmp/changed"; exit 1; fi
LC_ALL=C comm -13 "$tmp/before" "$tmp/after" >"$tmp/added"
test -s "$tmp/added"
if grep -vE "$NEW" "$tmp/added"; then echo "Unexpected new object"; exit 1; fi
echo ROMAX_214_UPGRADE=PASS
