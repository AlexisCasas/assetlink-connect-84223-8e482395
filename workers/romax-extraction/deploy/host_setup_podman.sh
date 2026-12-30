#!/usr/bin/env bash
# Prepares ONE dedicated Ubuntu 24.04 host for the ROMAX attachment services with rootless Podman and ClamAV.
# NOT run yet on any server. Review it, then run as root from the repository root. It creates no credentials,
# fills no secret and starts none of the ROMAX services. Safe to run again: filled-in *.env files are kept.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run as root." >&2; exit 1; }
here=workers/romax-extraction
dest=/opt/romax/workers/romax-extraction
[ -f "$here/worker_service.py" ] || { echo "Run from the repository root." >&2; exit 1; }

# The Podman and clamd units of the distribution must never start by themselves.
systemctl mask podman.service podman.socket podman-restart.service podman-auto-update.service podman-auto-update.timer \
  clamav-daemon.service clamav-daemon.socket >/dev/null
apt-get update
DEBIAN_FRONTEND=noninteractive apt-get install -y podman crun uidmap slirp4netns clamav-daemon clamav-freshclam

for g in romax-av romax-link; do getent group "$g" >/dev/null || groupadd --system "$g"; done
for u in romax-scan romax-work romax-box; do id "$u" >/dev/null 2>&1 || useradd --system --user-group --no-create-home --shell /usr/sbin/nologin "$u"; done
usermod -d /var/lib/romax-box romax-box
grep -q '^romax-box:' /etc/subuid || usermod --add-subuids 200000-265535 --add-subgids 200000-265535 romax-box
usermod -aG romax-av,romax-link romax-scan
usermod -aG romax-link romax-work
# romax-link must be the PRIMARY group: the unit runs with it, and rootless Podman (newuidmap) refuses a process
# whose group is not the account's own.
usermod -g romax-link romax-box
usermod -aG romax-av clamav
# The reader store: needed to build the images before the launcher has ever started.
install -d -m 700 -o romax-box -g romax-link /var/lib/romax-box

install -d -m 755 -o root -g root /etc/romax /opt/romax /opt/romax/workers "$dest" "$dest/deploy"
install -m 644 -o root -g root "$here"/*.py "$dest/"
install -m 644 -o root -g root "$here"/Dockerfile.* "$here"/requirements.pdf.lock "$dest/"
install -m 755 -o root -g root "$here"/deploy/build_reader_images.sh "$dest/deploy/"
install -m 644 -o root -g root "$here"/deploy/host_check.py "$dest/deploy/"
install -m 644 -o root -g root "$here"/deploy/containers.conf /etc/romax/containers.conf
for f in scanner worker box; do
  [ -e "/etc/romax/$f.env" ] || install -m 600 -o root -g root /dev/null "/etc/romax/$f.env"
  chown root:root "/etc/romax/$f.env"; chmod 600 "/etc/romax/$f.env"
done

# clamd: replace only the settings named in the snippet.
while read -r key value; do
  case "$key" in ''|'#'*) continue ;; esac
  sed -i "/^$key[[:space:]]/d" /etc/clamav/clamd.conf
  printf '%s %s\n' "$key" "$value" >> /etc/clamav/clamd.conf
done < "$here/deploy/clamd.conf.snippet"

install -m 644 "$here"/deploy/romax-clamd.service "$here"/deploy/romax-scan.service "$here"/deploy/romax-work.service /etc/systemd/system/
# Installed under the common name so the other units' ordering applies to it.
install -m 644 "$here"/deploy/romax-box-podman.service /etc/systemd/system/romax-box.service
systemctl daemon-reload
systemctl enable --now clamav-freshclam >/dev/null
echo "Done. Next, after the production host and the NoNewPrivileges tradeoff are approved:"
echo "  1) fill /etc/romax/*.env from the permanent examples; keep ROMAX_ATTACHMENTS_ENABLED=false"
echo "  2) build four readers: sudo bash $dest/deploy/build_reader_images.sh"
echo "  3) copy the printed image IDs into /etc/romax/box.env and run preflight.py"
echo "  4) start ROMAX units only after the separate activation approval"
echo "See docs/ROMAX_LECTURA_AUTOMATICA.md. Stop everything with: systemctl stop romax-work romax-scan romax-box romax-clamd"
