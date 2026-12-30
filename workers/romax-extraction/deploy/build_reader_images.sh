#!/usr/bin/env bash
# Build all four ROMAX readers as the dedicated rootless romax-box user.
# The base image and the PDF wheel are pinned before networkless image builds.
#     sudo bash build_reader_images.sh
# Started as root it only re-runs itself as romax-box inside a transient unit that has the same user, groups,
# storage and runtime folder as romax-box.service: Podman refuses, or mislays, a store created with others.
set -euo pipefail

if [ "$(id -u)" = 0 ]; then
  if systemctl is-active --quiet romax-box.service; then
    echo "Stop romax-box.service first: it shares the runtime folder." >&2; exit 1
  fi
  exec systemd-run --quiet --wait --pipe --collect \
    -p User=romax-box -p Group=romax-link -p SupplementaryGroups=romax-link \
    -p Delegate=yes -p DelegateSubgroup=supervisor -p PrivateTmp=true \
    -p RuntimeDirectory=romax-box-xdg -p RuntimeDirectoryMode=0700 \
    -p StateDirectory=romax-box -p StateDirectoryMode=0700 -p WorkingDirectory=/var/lib/romax-box \
    --setenv=HOME=/var/lib/romax-box --setenv=XDG_RUNTIME_DIR=/run/romax-box-xdg \
    --setenv=CONTAINERS_CONF=/etc/romax/containers.conf \
    --setenv=ROMAX_PYTHON_BASE_REF="${ROMAX_PYTHON_BASE_REF:-}" \
    /usr/bin/bash "$(readlink -f -- "$0")"
fi
[ "$(id -un)" = romax-box ] || { echo "Run with sudo, or as romax-box." >&2; exit 1; }
command -v podman >/dev/null || { echo "Podman is not installed." >&2; exit 1; }

source_dir="$(cd -- "$(dirname -- "$0")/.." && pwd)"
HOME=/var/lib/romax-box
export HOME
export CONTAINERS_CONF="${CONTAINERS_CONF:-/etc/romax/containers.conf}"
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/romax-box-xdg}"
[ -d "$XDG_RUNTIME_DIR" ] || { echo "Run with sudo so the runtime folder exists." >&2; exit 1; }

base_tag=docker.io/library/python:3.12-slim-bookworm
if [ -n "${ROMAX_PYTHON_BASE_REF:-}" ]; then
  base_ref="$ROMAX_PYTHON_BASE_REF"
  [[ "$base_ref" =~ ^docker\.io/library/python@sha256:[a-f0-9]{64}$ ]] || {
    echo "ROMAX_PYTHON_BASE_REF must be a pinned docker.io/library/python digest." >&2; exit 1;
  }
  podman pull "$base_ref"
else
  podman pull "$base_tag"
  base_ref="$(podman image inspect --format '{{index .RepoDigests 0}}' "$base_tag")"
fi
[[ "$base_ref" =~ ^docker\.io/library/python@sha256:[a-f0-9]{64}$ ]] || {
  echo "Could not resolve the Python base image to an immutable digest." >&2; exit 1;
}

context="$(mktemp -d "${TMPDIR:-/tmp}/romax-reader-build.XXXXXXXX")"
trap 'rm -rf -- "$context"' EXIT
for kind in txt docx pdf xlsx; do
  mkdir -p "$context/$kind"
  cp "$source_dir/Dockerfile.$kind" "$context/$kind/Dockerfile"
done
copy_files() {
  local kind="$1"; shift
  local file
  for file in "$@"; do cp "$source_dir/$file" "$context/$kind/$file"; done
}
copy_files txt probe.py xlsx_reader.py text_reader.py text_entry.py
copy_files docx probe.py xlsx_reader.py text_reader.py text_entry.py
copy_files xlsx probe.py xlsx_reader.py xlsx_entry.py
copy_files pdf probe.py pdf_reader.py pdf_entry.py requirements.pdf.lock
mkdir -p "$context/pdf/.qa-pdf-wheels"

# Download only the hash-pinned binary wheel in a temporary rootless container.
# The reader image build itself has networking disabled below.
podman run --rm --network slirp4netns:allow_host_loopback=false --read-only \
  --tmpfs /tmp:rw,noexec,nosuid,size=64m -e HOME=/tmp \
  -v "$context/pdf/requirements.pdf.lock:/requirements.pdf.lock:ro" \
  -v "$context/pdf/.qa-pdf-wheels:/wheels:rw" \
  "$base_ref" python -m pip download --no-cache-dir --require-hashes --only-binary=:all: --no-deps \
  -r /requirements.pdf.lock -d /wheels

build_tag="$(date -u +%Y%m%dT%H%M%SZ)-$$"
for kind in txt docx pdf xlsx; do
  tag="localhost/romax-reader-$kind:$build_tag"
  podman build --network=none --pull=never --format oci --build-arg "BASE_IMAGE=$base_ref" \
    --file "$context/$kind/Dockerfile" --tag "$tag" "$context/$kind"
  image_id="$(podman image inspect --format '{{.Id}}' "$tag")"
  # Podman prints the bare identifier; the launcher takes it as sha256:<64 hex>.
  image_id="sha256:${image_id#sha256:}"
  [[ "$image_id" =~ ^sha256:[a-f0-9]{64}$ ]] || {
    echo "Podman returned an invalid image ID for $kind." >&2; exit 1;
  }
  printf 'ROMAX_READER_IMAGE_%s=%s\n' "${kind^^}" "$image_id"
done
printf 'Resolved Python base (for an exact rebuild): %s\n' "$base_ref"
echo "Copy only the four ROMAX_READER_IMAGE_* lines into /etc/romax/box.env after reviewing the image IDs."
echo "No service was started and no credential was read or written."
