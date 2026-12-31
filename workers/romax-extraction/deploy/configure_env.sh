cat > ~/configure_env.sh <<'ROMAX_CONFIGURE'
#!/usr/bin/env bash
# Fills /etc/romax/*.env on the worker host without showing any secret, and prints the SQL that gives the
# three service accounts their new passwords (only password hashes appear in it). Starts no service.
# Run inside the tmux session where the readers were built:  sudo bash ~/configure_env.sh
# Safe to run again: it makes new passwords, so run the newly printed SQL again.
set -euo pipefail
fail() { echo "ERROR: $*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || fail "run with sudo"
ref=hplchnsseylngjopgbtl
src=${ROMAX_SRC:-/home/ubuntu/romax/workers/romax-extraction/deploy}
dest=${ROMAX_DEST:-/etc/romax}
scanner_email=romax-scanner@ensayo.onefacility.test
worker_email=romax-worker@ensayo.onefacility.test
reader_email=romax-reader@ensayo.onefacility.test

bcrypt() { python3 -W ignore -c 'import sys,crypt; h=crypt.crypt(sys.stdin.read(), crypt.mksalt(crypt.METHOD_BLOWFISH, rounds=1024)); assert h and h.startswith("$2b$"); print(h)'; }
printf 'check' | bcrypt >/dev/null || fail "this host cannot make bcrypt hashes"

images=$(sudo -u "${SUDO_USER:-ubuntu}" tmux capture-pane -t romax -p -J -S - |
  grep -oE '^ROMAX_READER_IMAGE_(TXT|DOCX|PDF|XLSX)=sha256:[a-f0-9]{64}' || true)
declare -A image
for kind in TXT DOCX PDF XLSX; do
  image[$kind]=$(printf '%s\n' "$images" | grep "^ROMAX_READER_IMAGE_$kind=" | tail -1 | cut -d= -f2 || true)
  [ -n "${image[$kind]}" ] || fail "reader image $kind not found on screen; build the readers again in this tmux session"
done
clamd_uid=$(id -u clamav); clamd_gid=$(getent group romax-av | cut -d: -f3)
scan_uid=$(id -u romax-scan); work_uid=$(id -u romax-work); box_uid=$(id -u romax-box)

# A browser terminal may paste twice or add lines: discard whatever else is waiting after the first line.
# Only the number of characters is ever shown.
read_value() {
  read -rsp "$1: " raw || fail "no input"
  echo
  if [ -t 0 ]; then while read -rs -t 1 _; do :; done; fi
  raw=$(printf '%s' "$raw" | tr -d ' \t\r"'"'")
}

valid_public() {
  ANON="$1" REF="$ref" python3 - <<'PY'
import base64, json, os, sys
key, ref = os.environ["ANON"], os.environ["REF"]
if key.startswith("sb_publishable_"):
    sys.exit(0)
try:
    part = key.split(".")[1]
    claims = json.loads(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4)))
except Exception:
    sys.exit(1)
sys.exit(0 if claims.get("role") == "anon" and claims.get("ref") == ref else 1)
PY
}

echo "Nothing you type is shown. Paste each value and press Enter."
for try in 1 2 3; do
  read_value "1) Public API key of the production project (anon or publishable)"
  anon=$raw
  half=$((${#anon} / 2))
  if [ "$half" -gt 0 ] && [ "${anon:0:half}" = "${anon:half}" ]; then anon=${anon:0:half}; fi
  if valid_public "$anon"; then break; fi
  echo "That is not the public key of the production project (received ${#raw} characters)."
  [ "$try" != 3 ] || fail "nothing was changed"
done
for try in 1 2 3; do
  read_value "2) Scanner signing key (64 hex characters)"
  signing=$(printf '%s' "$raw" | grep -oiE '[0-9a-f]{64}' | head -1 | tr 'A-F' 'a-f' || true)
  [ -z "$signing" ] || break
  echo "No 64 hex characters in that (received ${#raw} characters)."
  [ "$try" != 3 ] || fail "nothing was changed"
done
signing_hash=$(printf '%s' "$signing" | python3 -c 'import sys,hashlib; print(hashlib.sha256(bytes.fromhex(sys.stdin.read())).hexdigest())')

new_password() { python3 -c 'import secrets; print(secrets.token_urlsafe(32))'; }
scanner_password=$(new_password); worker_password=$(new_password); reader_password=$(new_password)

# fill <name> KEY=value... : copies the template and replaces exactly those keys. Values travel in the
# environment, not in the command line.
fill() {
  local name=$1 template=$src/$2 pair; shift 2
  (
  for pair in "$@"; do export "SET_${pair?}"; done
  python3 - "$template" "$dest/$name.env" <<'PY'
import os, sys
values = {k[4:]: v for k, v in os.environ.items() if k.startswith("SET_")}
seen, out = set(), []
with open(sys.argv[1], encoding="utf-8") as handle:
    for line in handle:
        key = line.split("=", 1)[0]
        if key in values:
            line, _ = "%s=%s\n" % (key, values[key]), seen.add(key)
        out.append(line)
if seen != set(values):
    sys.exit("missing keys in template: " + ", ".join(sorted(set(values) - seen)))
fd = os.open(sys.argv[2], os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
os.fchmod(fd, 0o600)
with os.fdopen(fd, "w", encoding="utf-8") as handle:
    handle.writelines(out)
PY
  )
}
fill scanner scanner.permanent.env.example ROMAX_ATTACHMENTS_ENABLED=true ROMAX_API_ANON_KEY="$anon" \
  ROMAX_SCANNER_EMAIL="$scanner_email" ROMAX_SCANNER_PASSWORD="$scanner_password" ROMAX_SCANNER_SIGNING_KEY="$signing" \
  ROMAX_CLAMD_UID="$clamd_uid" ROMAX_CLAMD_GID="$clamd_gid" ROMAX_WORKER_UID="$work_uid"
fill worker worker.permanent.env.example ROMAX_ATTACHMENTS_ENABLED=true ROMAX_API_ANON_KEY="$anon" \
  ROMAX_WORKER_EMAIL="$worker_email" ROMAX_WORKER_PASSWORD="$worker_password" \
  ROMAX_READER_EMAIL="$reader_email" ROMAX_READER_PASSWORD="$reader_password" \
  ROMAX_SCANNER_UID="$scan_uid" ROMAX_BOX_UID="$box_uid"
fill box box.env.example ROMAX_ATTACHMENTS_ENABLED=true ROMAX_WORKER_UID="$work_uid" \
  ROMAX_READER_IMAGE_TXT="${image[TXT]}" ROMAX_READER_IMAGE_DOCX="${image[DOCX]}" \
  ROMAX_READER_IMAGE_PDF="${image[PDF]}" ROMAX_READER_IMAGE_XLSX="${image[XLSX]}"

sql_for() {
  printf "UPDATE auth.users SET banned_until = NULL, updated_at = now(),\n  encrypted_password =\n  '%s'\n  WHERE role = '%s'\n  AND email = '%s';\n" \
    "$(printf '%s' "$1" | bcrypt)" "$2" "$3"
}
echo
echo "Three .env files written. Copy everything between the lines into the Supabase SQL Editor and run it."
echo "------------------------------------------------------------"
echo "BEGIN;"
sql_for "$scanner_password" romax_scan_api "$scanner_email"
sql_for "$worker_password" romax_work_api "$worker_email"
sql_for "$reader_password" romax_reader "$reader_email"
echo "COMMIT;"
echo "SELECT role, banned_until IS NULL AS unlocked,"
echo "  (SELECT encode(sha256(secret), 'hex') ="
echo "  '$signing_hash'"
echo "  FROM romax_scan_private.signing_keys) AS signing_key_ok"
echo "  FROM auth.users WHERE role LIKE 'romax\_%' ORDER BY role;"
echo "------------------------------------------------------------"
ROMAX_CONFIGURE
