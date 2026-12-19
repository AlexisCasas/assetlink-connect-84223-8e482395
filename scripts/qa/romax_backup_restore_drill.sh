#!/usr/bin/env bash
# Backup and restore drill on a disposable local stack: synthetic data, no Cloud, no secrets.
# Dumps a database, restores the files into an empty one and compares names, counts and hashes.
# Nothing from the rows is printed, and the dump files are deleted at the end.
set -euo pipefail
umask 077
test ! -f supabase/.temp/project-ref   # refuses to run if the folder is linked to a Cloud project
DB=postgresql://postgres:postgres@127.0.0.1:54322/postgres
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

fingerprint() {
  psql "$DB" -v ON_ERROR_STOP=1 -At <<'SQL'
select 'table '||n.nspname||'.'||c.relname||' '||(xpath('/row/h/text()',query_to_xml(format(
  'select count(*)||'':''||coalesce(md5(string_agg(t::text,E''\n'' order by t::text)),''-'') as h from %I.%I t',
  n.nspname,c.relname),false,true,'')))[1]::text
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where c.relkind in ('r','p') and (n.nspname='public' or n.nspname like 'romax%'
  or (n.nspname,c.relname) in (('auth','users'),('auth','identities'),('storage','buckets'),('storage','objects'),
                              ('supabase_migrations','schema_migrations'),('vault','secrets')));
-- By name, schedule and command: ids differ and restored jobs are left disabled on purpose.
select 'cron '||jobname||' '||md5(schedule||'|'||command) from cron.job;
-- The Supabase CLI drops comment lines from the dump, so definitions are compared without them.
select 'function '||p.oid::regprocedure::text||' '
  ||md5(regexp_replace(pg_get_functiondef(p.oid),'\n[ \t]*(--[^\n]*)?(?=\n)','','g'))||' '||p.proowner::regrole::text
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where p.prokind='f' and (n.nspname='public' or n.nspname like 'romax%');
select 'grant '||p.oid::regprocedure::text||' '
  ||coalesce((select string_agg(a::text,',' order by a::text) from unnest(p.proacl) a),'default')
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where p.prokind='f' and (n.nspname='public' or n.nspname like 'romax%');
select 'tablegrant '||n.nspname||'.'||c.relname||' '
  -- no list means the default of the owner: written out so both spellings compare equal
  ||(select string_agg(a::text,',' order by a::text)
     from unnest(coalesce(c.relacl,acldefault(case when c.relkind='S' then 's' else 'r' end::"char",c.relowner))) a)
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where c.relkind in ('r','p','v','m','S') and (n.nspname='public' or n.nspname like 'romax%');
select 'policy '||schemaname||'.'||tablename||' '||md5(concat_ws('|',policyname,permissive,roles::text,cmd,qual,with_check))
from pg_policies where schemaname in ('public','storage') or schemaname like 'romax%';
select 'trigger '||n.nspname||'.'||c.relname||' '||t.tgname from pg_trigger t join pg_class c on c.oid=t.tgrelid
join pg_namespace n on n.oid=c.relnamespace
where not t.tgisinternal and (n.nspname in ('public','auth','storage') or n.nspname like 'romax%');
select 'extension '||extname from pg_extension;
SQL
}

echo "== source: every migration, synthetic data"
supabase start >/dev/null
python3 -c "import sys; sys.path.insert(0,'scripts/qa'); import romax_conflict_e2e as e; e.seed(); e.succeed(e.Quote(),1)"
fingerprint | sort >"$WORK/before"

echo "== backup"
supabase db dump --local --role-only -f "$WORK/roles.sql" >/dev/null
supabase db dump --local -f "$WORK/schema.sql" >/dev/null
# Storage internal tables that the postgres role cannot write back; this project does not use them.
supabase db dump --local --data-only --use-copy -x storage.buckets_vectors -x storage.vector_indexes \
  -f "$WORK/data.sql" >/dev/null
supabase db dump --local --schema supabase_migrations -f "$WORK/history_schema.sql" >/dev/null
supabase db dump --local --data-only --use-copy --schema supabase_migrations -f "$WORK/history_data.sql" >/dev/null
# What the standard dump leaves out: policies and triggers on Supabase's own schemas, and scheduled jobs.
PGOPTIONS='-c search_path=' psql "$DB" -v ON_ERROR_STOP=1 -At >"$WORK/extras.sql" <<'SQL'
select format('create policy %I on %I.%I as %s for %s to %s%s%s;',policyname,schemaname,tablename,permissive,cmd,
  (select string_agg(quote_ident(r),', ') from unnest(roles) r),
  coalesce(' using ('||qual||')',''),coalesce(' with check ('||with_check||')',''))
from pg_policies where schemaname in ('auth','storage');
select pg_get_triggerdef(t.oid)||';' from pg_trigger t join pg_class c on c.oid=t.tgrelid
join pg_namespace n on n.oid=c.relnamespace join pg_proc p on p.oid=t.tgfoid
join pg_namespace f on f.oid=p.pronamespace
where not t.tgisinternal and n.nspname in ('auth','storage') and (f.nspname='public' or f.nspname like 'romax%');
select format('select cron.alter_job(cron.schedule(%L,%L,%L), active := false);',jobname,schedule,command)
from cron.job;
SQL
wc -c "$WORK"/*.sql | sed "s#$WORK/##"

cat >"$WORK/before_restore.sql" <<'SQL'
-- A new Supabase project grants anon, authenticated and service_role on every new object of postgres.
-- The dump does not take those grants back, so they are removed first; the dump then sets the original defaults.
alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated, service_role;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated, service_role;
alter default privileges for role postgres in schema public revoke all on functions from anon, authenticated, service_role;
SQL

echo "== restore into an empty database"
supabase stop --no-backup >/dev/null
mv supabase/migrations "$WORK/migrations"
mkdir supabase/migrations
restore_status=0
{ supabase start >/dev/null &&
  psql "$DB" -q --single-transaction -v ON_ERROR_STOP=1 -v VERBOSITY=terse \
    -f "$WORK/roles.sql" -f "$WORK/before_restore.sql" -f "$WORK/schema.sql" -c 'SET session_replication_role = replica' -f "$WORK/data.sql" \
    -f "$WORK/history_schema.sql" -f "$WORK/history_data.sql" \
    -c 'SET session_replication_role = origin' -f "$WORK/extras.sql" >/dev/null 2>"$WORK/restore.log"; } || restore_status=$?
rmdir supabase/migrations
mv "$WORK/migrations" supabase/migrations
if [ "$restore_status" != 0 ]; then
  grep -m5 'ERROR' "$WORK/restore.log" | cut -c1-200
  echo "ROMAX_BACKUP_RESTORE=FAIL the restore stopped"; exit 1
fi

echo "== compare"
fingerprint | sort >"$WORK/after"
comm -23 "$WORK/before" "$WORK/after" >"$WORK/lost"
comm -13 "$WORK/before" "$WORK/after" >"$WORK/extra"
for kind in table function grant tablegrant policy trigger cron extension; do
  echo "REPORT $kind: $(grep -c "^$kind " "$WORK/before" || true) before, $(grep -c "^$kind " "$WORK/lost" || true) not equal after restoring"
  # Names, hashes and role names only: no row values.
  { grep "^$kind " "$WORK/lost" || true; } | head -8 | sed 's/^/REPORT   source:   /' | cut -c1-260
  { grep "^$kind " "$WORK/extra" || true; } | head -8 | sed 's/^/REPORT   restored: /' | cut -c1-260
done
if grep -Eq '^(table |function |grant |tablegrant |policy |trigger |cron |extension )' "$WORK/lost"; then
  echo "ROMAX_BACKUP_RESTORE=FAIL application data or definitions differ"; exit 1
fi
echo "ROMAX_BACKUP_RESTORE=PASS application tables, functions, grants, policies, triggers and jobs are equal"
