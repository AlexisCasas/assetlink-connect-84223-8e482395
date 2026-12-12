#!/usr/bin/env bash
# End to end on a disposable local stack: fake Google, simulated AI, real PostgreSQL via the API.
set -euo pipefail
test ! -f supabase/.temp/project-ref
DB='postgresql://postgres:postgres@127.0.0.1:54322/postgres'

psql "$DB" -v ON_ERROR_STOP=1 -q <<'SQL'
insert into auth.users(id,email) values
 ('e1fe0000-0000-4000-8000-0000000000a1','e2e-owner-a@example.test'),
 ('e1fe0000-0000-4000-8000-0000000000b1','e2e-owner-b@example.test');
insert into public.organizations(id,name,organization_type,status) values
 ('e1fe0000-0000-4000-8000-00000000000a','Synthetic E2E A','provider_company','active'),
 ('e1fe0000-0000-4000-8000-00000000000b','Synthetic E2E B','provider_company','active');
insert into public.romax_gmail_connections(organization_id,status,mailbox_email,refresh_ciphertext,connected_by,connected_at) values
 ('e1fe0000-0000-4000-8000-00000000000a','connected','e2e@example.test','pending','e1fe0000-0000-4000-8000-0000000000a1','2026-01-01T00:00:00Z');
-- Organization B owns an opportunity with the same reference; it must never be touched or matched.
insert into public.romax_opportunities(organization_id,source_system,source_thread_id,source_message_id,subject,sender_email,received_at,status,match_status)
 values ('e1fe0000-0000-4000-8000-00000000000b','gmail','b-thread','b-message','Synthetic SC-70001','compras@cliente.example',now(),'new','unmatched');
insert into public.romax_gmail_ai_settings(organization_id,auto_actions_enabled,sync_enabled,classification_enabled)
 values ('e1fe0000-0000-4000-8000-00000000000a',true,true,true);
notify pgrst, 'reload schema';
SQL
sleep 5

eval "$(supabase status -o env | grep -E '^(API_URL|SERVICE_ROLE_KEY)=')"
E2E_URL="$API_URL" E2E_SERVICE_KEY="$SERVICE_ROLE_KEY" \
  deno test --node-modules-dir=none --allow-env --allow-net=127.0.0.1 supabase/qa/gmail-ia-01f/e2e.test.ts
echo 'ROMAX_GMAIL_IA_01F_E2E=PASS'
E2E_URL="$API_URL" E2E_SERVICE_KEY="$SERVICE_ROLE_KEY" \
  deno test --node-modules-dir=none --allow-env --allow-net=127.0.0.1 supabase/qa/gmail-ia-02a/e2e.test.ts
echo 'ROMAX_GMAIL_IA_02A_E2E=PASS'
