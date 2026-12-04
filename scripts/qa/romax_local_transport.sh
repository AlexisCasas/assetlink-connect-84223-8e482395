#!/usr/bin/env bash
# Disposable GitHub Actions Supabase stack only; no real documents or Cloud.
set -euo pipefail
test ! -f supabase/.temp/project-ref
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
python3 -c 'import sys;p=b"Objeto: Servicio ficticio"+bytes([10])+b"Alcance: Inspeccion sintetica"+bytes([10]);sys.stdout.buffer.write(p+b" "*(1024-len(p)))' > "$tmp/source"
test "$(wc -c < "$tmp/source")" -eq 1024
export ROMAX_QA_DIGEST=$(sha256sum "$tmp/source" | cut -d' ' -f1)
python3 - "$tmp/fixture.sql" <<'PY'
import os, pathlib, sys
s=pathlib.Path("supabase/tests/romax_r3_gmail_4e1_extraction.test.sql").read_text()
s=s[s.index("INSERT INTO auth.users"):s.index("CREATE TEMP TABLE qa_extract")]
s="\n".join(line for line in s.splitlines() if not line.startswith("INSERT INTO storage.objects"))
s=s.replace("CASE WHEN n=11 THEN", "CASE WHEN n=10 THEN 'text/plain' WHEN n=11 THEN")
s=s.replace("e4e10000","e4e20000").replace("a"*64,os.environ["ROMAX_QA_DIGEST"]).replace("extract-owner@qa.invalid","transport-owner@qa.invalid").replace("extract-manager@qa.invalid","transport-manager@qa.invalid").replace("extract-outsider@qa.invalid","transport-outsider@qa.invalid")
pathlib.Path(sys.argv[1]).write_text(s)
PY
psql 'postgresql://postgres:postgres@127.0.0.1:54322/postgres' -v ON_ERROR_STOP=1 -f "$tmp/fixture.sql" >/dev/null
set +x
eval "$(supabase status -o env 2>/dev/null)"
export ROMAX_QA_SERVICE_KEY="${SERVICE_ROLE_KEY:?missing disposable local key}"
path='quarantine/e4e20000-0000-4000-8000-000000000001/e4e20000-0000-4000-8000-000000000004/e4e20000-0000-4000-8000-000000000010/e4e20000-0000-4000-8000-000000000020'
curl --fail --silent --show-error -o /dev/null --request POST \
 -H "Authorization: Bearer $ROMAX_QA_SERVICE_KEY" -H "apikey: $ROMAX_QA_SERVICE_KEY" \
 -H 'Content-Type: application/octet-stream' --data-binary @"$tmp/source" \
 "http://127.0.0.1:54321/storage/v1/object/romax-request-attachments/$path"
export ROMAX_QA_CONFIG=$(python3 -c 'import hashlib;print(hashlib.sha256(b"txt-restricted-v1:10m:40m:1000:500").hexdigest())')
export ROMAX_QA_JOB=$(psql 'postgresql://postgres:postgres@127.0.0.1:54322/postgres' -qAt -v ON_ERROR_STOP=1 <<SQL
SET ROLE service_role;
SELECT public.romax_extract_enqueue('e4e20000-0000-4000-8000-000000000001','e4e20000-0000-4000-8000-000000000004','e4e20000-0000-4000-8000-000000000002','e4e20000-0000-4000-8000-000000000010','txt-restricted-v1','$ROMAX_QA_CONFIG','e4e20000-0000-4000-8000-000000000070',true,false)->>'job_id';
SQL
)
test -n "$ROMAX_QA_JOB"
if [ "${ROMAX_QA_CHAIN:-0}" = 1 ]; then
 (cd workers/romax-extraction && sudo --preserve-env=ROMAX_QA_JOB,ROMAX_QA_SERVICE_KEY,ROMAX_QA_DIGEST,ROMAX_CLAMD_SOCKET,ROMAX_CLAMD_UID,ROMAX_QA_TXT_IMAGE_ID python3 -m unittest -v test_qa_supabase_chain.py)
else
 (cd workers/romax-extraction && python3 -m unittest -v test_qa_supabase_ports.py)
fi
echo ROMAX_LOCAL_SUPABASE_TRANSPORT=PASS
