#!/usr/bin/env bash
# Rolls back the six attachment migrations in reverse order on a DISPOSABLE local database, proves the guards
# that refuse to lose receipts, then applies the migrations again. Synthetic rows only.
set -euo pipefail
DB=${DB:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}
M=supabase/migrations
R=supabase/rollback
q(){ psql "$DB" -At -v ON_ERROR_STOP=1 -c "$1"; }
norm(){ case "$1" in true) echo t;; false) echo f;; *) echo "$1";; esac; }
expect(){ local got; got=$(norm "$(q "$1")"); test "$got" = "$2" || { echo "FAILED: $1 -> expected $2, got $got" >&2; exit 1; }; }
fails(){ if psql "$DB" -q -v ON_ERROR_STOP=1 "$@" >/dev/null 2>&1; then echo "FAILED: expected an error: $*" >&2; exit 1; fi; }

# Objects each migration adds. 1 = present, 0 = absent.
present(){ # $1 = expected (t/f)
 local n=$1
 expect "select (to_regnamespace('romax_scan_private') is not null)::text" "$n"
 expect "select (to_regnamespace('romax_runtime_private') is not null)::text" "$n"
 expect "select (to_regclass('romax_scan_private.receipts') is not null)::text" "$n"
 expect "select (to_regclass('romax_scan_private.revocations') is not null)::text" "$n"
 expect "select (to_regclass('romax_scan_private.signing_keys') is not null)::text" "$n"
 expect "select (to_regclass('romax_extract_private.reading_switch') is not null)::text" "$n"
 expect "select (to_regclass('romax_runtime_private.read_grants') is not null)::text" "$n"
 expect "select (count(*)=6)::text from pg_proc p join pg_namespace s on s.oid=p.pronamespace where s.nspname='public' and p.proname in ('romax_svc_source','romax_svc_record','romax_svc_claim','romax_svc_finish','romax_svc_check','romax_svc_read_open')" "$n"
 expect "select (count(*)=1)::text from pg_proc where proname='romax_extract_request_read'" "$n"
 expect "select (count(*)=1)::text from pg_proc where proname='romax_extract_pending'" "$n"
 expect "select (count(*)=2)::text from pg_roles where rolname in ('romax_scan_api','romax_work_api')" "$n"
 expect "select (count(*)=3)::text from pg_roles where rolname in ('romax_scanner','romax_worker','romax_reader')" "$n"
 expect "select (count(*)=2)::text from pg_trigger where tgname in ('require_scan_on_claim','require_scan_on_publish') and not tgisinternal" "$n"
 expect "select (count(*)=2)::text from pg_policy where polname in ('romax_reader_one_file','romax_reader_bucket')" "$n"
}
# The earlier extraction migration is not part of this rollback and must keep working.
kept(){
 expect "select (to_regclass('romax_extract_private.jobs') is not null and to_regclass('romax_extract_private.runs') is not null)::text" t
 expect "select (count(*)=3)::text from pg_proc where pronamespace='romax_extract_private'::regnamespace and proname in ('enqueue','claim','finish')" t
}

gate(){ # $1 = t when the one-document gate is installed
 expect "select (to_regclass('romax_extract_private.document_gate') is not null and to_regclass('romax_extract_private.document_authorizations') is not null)::text" "$1"
 expect "select (count(*)=3)::text from pg_trigger where tgname in ('gate_job_insert','gate_job_claim','gate_run_insert') and not tgisinternal" "$1"
}

automation(){ expect "select (to_regnamespace('romax_automation_private') is not null)::text" "$1"; }

echo "== remove scan-status triggers/functions first; synthetic rollback keeps receipts and attachment state"
psql "$DB" -q -v ON_ERROR_STOP=1 -c "SET romax.allow_scan_status_rollback='yes'" -f "$R/20261231120000_romax_scan_attachment_status_sync.sql" >/dev/null
expect "select (count(*)=0)::text from pg_trigger where tgname in ('romax_scan_sync_attachment_status','romax_scan_sync_revoked_status') and not tgisinternal" t
echo "== the automatic reading depends on the migrations below, so it is rolled back next"
automation t
psql "$DB" -q -v ON_ERROR_STOP=1 -f "$R/20261230120000_romax_attachment_automation.sql" >/dev/null
automation f

echo "== all six present, and the one-document gate"; present t; kept; gate t
expect "select count(*)::text from romax_extract_private.document_gate" 1   # seeded closed
JOBS=$(q "select count(*) from romax_extract_private.jobs")

echo "== an authorization on record blocks the gate rollback unless accepted on purpose"
psql "$DB" -q -v ON_ERROR_STOP=1 <<'SQL' >/dev/null
SET session_replication_role = replica;
INSERT INTO romax_extract_private.document_authorizations(organization_id,attachment_id,source_hash,expires_at,reference)
VALUES(gen_random_uuid(),gen_random_uuid(),repeat('b',64),now()+interval '1 hour','synthetic');
SQL
fails -f "$R/20261221170000_romax_document_authorization.sql"
gate t
psql "$DB" -q -v ON_ERROR_STOP=1 -c "SET romax.allow_authorization_loss='yes'" -f "$R/20261221170000_romax_document_authorization.sql" >/dev/null
gate f; kept

echo "== roll back 6, 5, 4, 3"
for f in 20261218230000_romax_api_identities 20261218220000_romax_reader_access 20261218210000_romax_worker_identity 20261218200000_romax_read_requests; do
 psql "$DB" -q -v ON_ERROR_STOP=1 -f "$R/$f.sql" >/dev/null
done
expect "select (to_regclass('romax_extract_private.reading_switch') is null and to_regclass('romax_runtime_private.read_grants') is null and to_regclass('romax_scan_private.signing_keys') is null)::text" t
expect "select (to_regnamespace('romax_runtime_private') is null)::text" t
expect "select count(*)::text from pg_roles where rolname in ('romax_scan_api','romax_work_api','romax_worker','romax_reader')" 0
expect "select (to_regclass('romax_scan_private.receipts') is not null)::text" t   # scan rules still in force
kept

echo "== a revoked receipt blocks rollback 2 unless accepted on purpose"
psql "$DB" -q -v ON_ERROR_STOP=1 <<'SQL' >/dev/null
SET session_replication_role = replica; -- synthetic row: skip the foreign key to a download that does not exist
INSERT INTO romax_scan_private.receipts(id,organization_id,opportunity_id,attachment_id,source_attempt_id,source_hash,source_size,verdict,engine_version,database_version,database_published_at)
VALUES('00000000-0000-4000-8000-0000000000e1',gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),repeat('a',64),10,'clean','qa-1','1',now());
INSERT INTO romax_scan_private.revocations(receipt_id,reason) VALUES('00000000-0000-4000-8000-0000000000e1','synthetic');
SQL
fails -f "$R/20261218190000_romax_scan_route.sql"
expect "select (to_regclass('romax_scan_private.revocations') is not null)::text" t    # the refusal changed nothing
psql "$DB" -q -v ON_ERROR_STOP=1 -c "SET romax.allow_receipt_loss='yes'" -f "$R/20261218190000_romax_scan_route.sql" >/dev/null
expect "select (to_regclass('romax_scan_private.revocations') is null)::text" t
expect "select (count(*)=0)::text from pg_proc where proname in ('romax_scan_check','check_job','source_for_scan','revoke_receipt')" t
expect "select (count(*)=2)::text from pg_proc where proname in ('record','require_clean') and pronamespace='romax_scan_private'::regnamespace" t

echo "== a stored receipt blocks rollback 1 unless accepted on purpose"
fails -f "$R/20261218180000_romax_scan_receipts.sql"
expect "select (to_regclass('romax_scan_private.receipts') is not null)::text" t
psql "$DB" -q -v ON_ERROR_STOP=1 -c "SET romax.allow_receipt_loss='yes'" -f "$R/20261218180000_romax_scan_receipts.sql" >/dev/null
present f; kept
expect "select count(*)::text from romax_extract_private.jobs" "$JOBS"

echo "== apply the six migrations again, in order"
for f in 20261218180000_romax_scan_receipts 20261218190000_romax_scan_route 20261218200000_romax_read_requests 20261218210000_romax_worker_identity 20261218220000_romax_reader_access 20261218230000_romax_api_identities; do
 psql "$DB" -q -v ON_ERROR_STOP=1 -f "$M/$f.sql" >/dev/null
done
psql "$DB" -q -v ON_ERROR_STOP=1 -f "$M/20261221170000_romax_document_authorization.sql" >/dev/null
present t; kept; gate t
expect "select count(*)::text from romax_extract_private.document_gate" 1
expect "select count(*)::text from romax_extract_private.document_authorizations" 0
psql "$DB" -q -v ON_ERROR_STOP=1 -f "$M/20261230120000_romax_attachment_automation.sql" >/dev/null
automation t
psql "$DB" -q -v ON_ERROR_STOP=1 --single-transaction -f "$M/20261231120000_romax_scan_attachment_status_sync.sql" >/dev/null
expect "select (count(*)=2)::text from pg_trigger where tgname in ('romax_scan_sync_attachment_status','romax_scan_sync_revoked_status') and not tgisinternal" t
# Reading stays off: the switch table is empty and no application role can write to it.
expect "select count(*)::text from romax_extract_private.reading_switch" 0
echo "OK: rollback and re-apply verified"
