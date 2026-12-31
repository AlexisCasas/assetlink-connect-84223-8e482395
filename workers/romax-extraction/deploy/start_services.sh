cat > ~/start_services.sh <<'ROMAX_START'
#!/usr/bin/env bash
# Checks the configured worker host with synthetic files and the three service accounts, and enables the
# four services only if every check passes. Prints no secret.   sudo bash ~/start_services.sh
set -uo pipefail
[ "$(id -u)" = 0 ] || { echo "Run with sudo." >&2; exit 1; }
base=/opt/romax/workers/romax-extraction
units="romax-clamd romax-box romax-scan romax-work"
cd /
stop_here() {
  echo
  echo "STOPPED: $1. Nothing was enabled."
  journalctl -u romax-clamd -u romax-box --no-pager -n 15
  systemctl stop romax-box romax-clamd
  exit 1
}
wait_socket() {
  for _ in $(seq 60); do [ -S "$1" ] && return 0; sleep 5; done
  return 1
}
systemctl start romax-clamd romax-box || stop_here "the antivirus or the reader launcher did not start"
echo "Waiting for the antivirus to load its signatures (up to 5 minutes)..."
wait_socket /run/clamav/clamd.ctl || stop_here "the antivirus socket did not appear"
wait_socket /run/romax-box/box.sock || stop_here "the reader socket did not appear"

failed=0
sudo -u romax-work python3 -E -s -B "$base/deploy/host_check.py" read || failed=1
sudo -u romax-scan python3 -E -s -B "$base/deploy/host_check.py" scan || failed=1
for pair in scanner:romax-scan worker:romax-work; do
  role=${pair%:*}
  systemd-run --quiet --pipe --wait --collect -p User="${pair#*:}" -p EnvironmentFile="/etc/romax/$role.env" \
    /usr/bin/python3 -E -s -B "$base/preflight.py" "$role" || failed=1
done
[ "$failed" = 0 ] || stop_here "a check failed"

systemctl enable --now $units || { echo "STOPPED: the services could not be enabled."; exit 1; }
sleep 20
for unit in $units; do
  echo "$unit: $(systemctl is-enabled "$unit") $(systemctl is-active "$unit")"
done
ROMAX_START
