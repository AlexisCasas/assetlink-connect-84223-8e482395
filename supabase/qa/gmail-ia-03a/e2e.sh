#!/usr/bin/env bash
# Shadow evaluation end to end on a disposable local stack: fake Google, mocked AI, real database.
set -euo pipefail
test ! -f supabase/.temp/project-ref
DB='postgresql://postgres:postgres@127.0.0.1:54322/postgres'

psql "$DB" -v ON_ERROR_STOP=1 -q <<'SQL'
insert into auth.users(id,email) values
 ('e3ae0000-0000-4000-8000-0000000000a1','shadow-e2e-owner@example.test'),
 ('e3ae0000-0000-4000-8000-0000000000a2','shadow-e2e-outsider@example.test');
insert into public.organizations(id,name,organization_type,status) values
 ('e3ae0000-0000-4000-8000-00000000000a','Synthetic shadow E2E','provider_company','active');
insert into public.organization_members(organization_id,user_id,role,is_active) values
 ('e3ae0000-0000-4000-8000-00000000000a','e3ae0000-0000-4000-8000-0000000000a1','owner',true);
insert into public.romax_gmail_connections(organization_id,status,mailbox_email,refresh_ciphertext,connected_by,connected_at) values
 ('e3ae0000-0000-4000-8000-00000000000a','connected','shadow@example.test','pending','e3ae0000-0000-4000-8000-0000000000a1','2026-01-01T00:00:00Z');
insert into public.romax_opportunities(organization_id,source_system,source_thread_id,source_message_id,subject,sender_email,received_at,status,match_status)
 values ('e3ae0000-0000-4000-8000-00000000000a','gmail','kept-thread','kept-message','Synthetic existing','compras@cliente.example',now(),'new','unmatched');
notify pgrst, 'reload schema';
SQL
sleep 5

# Everything commercial, before. It must be byte for byte the same afterwards.
snapshot() {
  for t in romax_opportunities romax_gmail_ai_alerts romax_gmail_ai_queue romax_gmail_ai_decisions romax_gmail_ai_cursors; do
    echo "== $t"
    psql "$DB" -Atc "select to_jsonb(x) from public.$t x order by to_jsonb(x)::text"
  done
}
snapshot >/tmp/shadow-before.txt

eval "$(supabase status -o env | grep -E '^(API_URL|SERVICE_ROLE_KEY)=')"
E2E_URL="$API_URL" E2E_SERVICE_KEY="$SERVICE_ROLE_KEY" \
  deno test --node-modules-dir=none --allow-env --allow-net=127.0.0.1 supabase/qa/gmail-ia-03a/e2e.test.ts

snapshot | diff /tmp/shadow-before.txt -
echo 'ROMAX_GMAIL_IA_03A_E2E=PASS'
