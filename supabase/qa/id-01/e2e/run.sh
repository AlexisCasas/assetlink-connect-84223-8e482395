#!/usr/bin/env bash
# Needs a running local stack (supabase start). Never linked to Cloud.
set -euo pipefail
test ! -f supabase/.temp/project-ref
eval "$(supabase status -o env | grep -E '^(API_URL|ANON_KEY|SERVICE_ROLE_KEY|DB_URL)=')"
export API_URL ANON_KEY SERVICE_ROLE_KEY DB_URL APP_URL=http://127.0.0.1:8080
VITE_SUPABASE_URL="$API_URL" VITE_SUPABASE_ANON_KEY="$ANON_KEY" VITE_ROMAX_IDENTIFICATION_ENABLED=true \
  npx vite --host 127.0.0.1 --port 8080 --strictPort >/tmp/vite.log 2>&1 &
vite=$!
trap 'kill "$vite" 2>/dev/null || true' EXIT
for _ in $(seq 60); do curl -sf "$APP_URL" >/dev/null && break; sleep 1; done
if ! node supabase/qa/id-01/e2e/site.e2e.mjs 2>&1 | tee /tmp/e2e.log; then
  # Annotations are readable without downloading the job log.
  echo "::error title=ID-01 E2E::$(grep -v '^PASS' /tmp/e2e.log | head -40 | sed 's/%/%25/g' | awk '{printf "%s%%0A",$0}' | cut -c1-3500)"
  echo "::notice title=ID-01 E2E passed before failure::$(grep '^PASS' /tmp/e2e.log | awk '{printf "%s%%0A",$0}')"
  exit 1
fi
