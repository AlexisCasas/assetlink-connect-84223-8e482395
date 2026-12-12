#!/usr/bin/env bash
# The schedule scripts on a disposable local stack, with synthetic Vault values pointing nowhere.
set -euo pipefail
test ! -f supabase/.temp/project-ref
DB='postgresql://postgres:postgres@127.0.0.1:54322/postgres'
q() { psql "$DB" -v ON_ERROR_STOP=1 -qAtc "$1"; }
check() { if [ "$2" != "$3" ]; then echo "FAIL $1: expected $3, got $2"; exit 1; fi; echo "ok $1"; }
jobs() { q "select count(*) from cron.job where jobname='romax-gmail-ai-sync'"; }

if psql "$DB" -v ON_ERROR_STOP=1 -q -f supabase/ops/gmail-ia-04/schedule.sql; then echo 'FAIL scheduled without secrets'; exit 1; fi
q "select vault.create_secret('http://127.0.0.1:9/worker','romax_gmail_worker_url'); select vault.create_secret('synthetic-worker-secret-000000000000','romax_gmail_worker_secret')" >/dev/null
psql "$DB" -v ON_ERROR_STOP=1 -q -f supabase/ops/gmail-ia-04/schedule.sql >/dev/null
psql "$DB" -v ON_ERROR_STOP=1 -q -f supabase/ops/gmail-ia-04/schedule.sql >/dev/null
check 'one job after running twice' "$(jobs)" 1
check 'every five minutes' "$(q "select schedule from cron.job where jobname='romax-gmail-ai-sync'")" '*/5 * * * *'
check 'no secret in the job' "$(q "select count(*) from cron.job where command like '%synthetic-worker-secret%'")" 0
command=$(q "select command from cron.job where jobname='romax-gmail-ai-sync'")
q "update public.romax_gmail_ai_settings set sync_enabled=false,classification_enabled=false" >/dev/null
check 'switches off: nothing sent' "$(q "$command" | wc -w | tr -d ' ')" 0
q "insert into public.organizations(id,name,organization_type,status) values ('e4c00000-0000-4000-8000-00000000000a','Synthetic S cron','provider_company','active');
   insert into public.romax_gmail_ai_settings(organization_id,sync_enabled) values ('e4c00000-0000-4000-8000-00000000000a',true)" >/dev/null
check 'a switch on: one request' "$(q "$command" | wc -l | tr -d ' ')" 1
q "update public.romax_gmail_ai_settings set sync_enabled=false" >/dev/null
psql "$DB" -v ON_ERROR_STOP=1 -q -f supabase/ops/gmail-ia-04/unschedule.sql >/dev/null
psql "$DB" -v ON_ERROR_STOP=1 -q -f supabase/ops/gmail-ia-04/unschedule.sql >/dev/null
check 'unscheduled, repeatable' "$(jobs)" 0
echo 'ROMAX_GMAIL_IA_04_SCHEDULE=PASS'
