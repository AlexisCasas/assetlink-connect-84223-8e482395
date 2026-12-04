#!/usr/bin/env bash
# Disposable GitHub Actions Supabase stack only; no real documents or Cloud.
set -euo pipefail
test ! -f supabase/.temp/project-ref
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
python3 -c 'import sys;sys.stdout.buffer.write((b"ROMAX-SYNTHETIC-TRANSPORT-"*50)[:1024])' > "$tmp/source"
test "$(wc -c < "$tmp/source")" -eq 1024
export ROMAX_QA_DIGEST=$(sha256sum "$tmp/source" | cut -d' ' -f1)
python3 - "$tmp/fixture.sql" <<'PY'
import os, pathlib, sys
s=pathlib.Path("supabase/tests/romax_r3_gmail_4e1_extraction.test.sql").read_text()
s=s[s.index("INSERT INTO auth.users"):s.index("CREATE TEMP TABLE qa_extract")]
s="\n".join(line for line in s.splitlines() if not line.startswith("INSERT INTO storage.objects"))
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
export ROMAX_QA_JOB=$(psql 'postgresql://postgres:postgres@127.0.0.1:54322/postgres' -qAt -v ON_ERROR_STOP=1 <<'SQL'
SET ROLE service_role;
SELECT public.romax_extract_enqueue('e4e20000-0000-4000-8000-000000000001','e4e20000-0000-4000-8000-000000000004','e4e20000-0000-4000-8000-000000000002','e4e20000-0000-4000-8000-000000000010','qa-transport-v1','bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb','e4e20000-0000-4000-8000-000000000070',true,false)->>'job_id';
SQL
)
test -n "$ROMAX_QA_JOB"
(cd workers/romax-extraction && python3 -m unittest -v test_qa_supabase_ports.py)
echo ROMAX_LOCAL_SUPABASE_TRANSPORT=PASS
