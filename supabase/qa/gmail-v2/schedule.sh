#!/usr/bin/env bash
# Q16: the 30-minute schedule replaces the 5-minute job, and the server can read it back.
set -euo pipefail
test ! -f supabase/.temp/project-ref
DB='postgresql://postgres:postgres@127.0.0.1:54322/postgres'
q() { psql "$DB" -v ON_ERROR_STOP=1 -qAtc "$1"; }
check() { if [ "$2" != "$3" ]; then echo "FAIL $1: expected $3, got $2"; exit 1; fi; echo "ok $1"; }
jobs() { q "select count(*) from cron.job where jobname='romax-gmail-ai-sync'"; }
# Vault values from the 04 schedule test point nowhere.
q "select vault.create_secret('http://127.0.0.1:9/worker','romax_gmail_worker_url') where not exists(select 1 from vault.secrets where name='romax_gmail_worker_url');
   select vault.create_secret('synthetic-worker-secret-000000000000','romax_gmail_worker_secret') where not exists(select 1 from vault.secrets where name='romax_gmail_worker_secret')" >/dev/null
psql "$DB" -v ON_ERROR_STOP=1 -q -f supabase/ops/gmail-ia-04/schedule.sql >/dev/null
psql "$DB" -v ON_ERROR_STOP=1 -q -f supabase/ops/gmail-v2/schedule_30m.sql >/dev/null
check 'still one job' "$(jobs)" 1
check 'every thirty minutes' "$(q "set role service_role; select public.romax_gmail_sync_schedule()")" '*/30 * * * *'
check 'no secret in the job' "$(q "select count(*) from cron.job where command like '%synthetic-worker-secret%'")" 0
psql "$DB" -v ON_ERROR_STOP=1 -q -f supabase/ops/gmail-ia-04/schedule.sql >/dev/null
check 'rollback to five minutes' "$(q "select schedule from cron.job where jobname='romax-gmail-ai-sync'")" '*/5 * * * *'
psql "$DB" -v ON_ERROR_STOP=1 -q -f supabase/ops/gmail-ia-04/unschedule.sql >/dev/null
check 'readers only for the server' "$(q "select has_function_privilege('authenticated','public.romax_gmail_sync_schedule()','execute') or has_function_privilege('anon','public.romax_gmail_sync_schedule()','execute')")" f
echo 'ROMAX_GMAIL_V2_SCHEDULE=PASS'
