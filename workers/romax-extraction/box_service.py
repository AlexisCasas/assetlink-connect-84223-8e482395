"""Process 3: starts the isolated reader containers, and nothing else.

It is the only service in the docker group. It holds no database, storage or
antivirus credential and parses no document: it receives a file type and bytes,
runs the fixed container command and returns the container's output unread.
Keeping this apart means the reading service has no control over Docker.

    python3 box_service.py
"""
import fcntl
import json
import os
import signal
import socket
import subprocess
import sys

import container_cli
from broker import MAX_FILE, READER_LABEL, Failure
from scanner_service import MAX_HEADER, peer_uid, receive, send
from secure_pipeline import DOCX, PDF, TXT, XLSX, container_runner
from service_config import ConfigError, required

IMAGES = {TXT: "ROMAX_READER_IMAGE_TXT", DOCX: "ROMAX_READER_IMAGE_DOCX",
          PDF: "ROMAX_READER_IMAGE_PDF", XLSX: "ROMAX_READER_IMAGE_XLSX"}


def remove_leftovers(run=subprocess.run, cli="docker"):
    """Only one launcher runs at a time, so at start every reader container is abandoned."""
    listed = run([cli, "ps", "-aq", "--filter", "label=" + READER_LABEL],
                 capture_output=True, text=True, timeout=30, check=True)
    found = listed.stdout.split()
    if found:
        run([cli, "rm", "-f", *found], capture_output=True, timeout=60, check=True)
    return len(found)


def handle(runner, header, data):
    """Return (reply header, output bytes or None)."""
    try:
        output = runner(header["mime"], data)
        return {"ok": True}, output
    except Failure as exc:
        return {"failure": exc.code}, None
    except Exception as exc:
        print("launcher error: " + type(exc).__name__, file=sys.stderr, flush=True)
        return {"failure": "worker_error"}, None


def serve(runner, path, worker_uid):
    if os.path.exists(path):
        os.unlink(path)
    server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    server.bind(path)
    os.chmod(path, 0o660)
    server.listen(16)
    print(json.dumps({"service": "launcher", "status": "ready"}), flush=True)
    while True:
        conn, _ = server.accept()
        with conn:
            try:
                conn.settimeout(30)
                if peer_uid(conn) != worker_uid:
                    continue
                header = json.loads(receive(conn, MAX_HEADER))
                reply, output = handle(runner, header, receive(conn, MAX_FILE))
                send(conn, json.dumps(reply).encode())
                if output is not None:
                    send(conn, output)
            except (OSError, ValueError):
                continue  # the caller went away; its container has already been removed


def build(env):
    if env.get("ROMAX_ATTACHMENTS_ENABLED") != "true":
        raise ConfigError("disabled: ROMAX_ATTACHMENTS_ENABLED is not true")
    if any(n.startswith("ROMAX_") and ("PASSWORD" in n or "KEY" in n) for n in env):
        raise ConfigError("the launcher must not hold credentials")
    path = required(env, "ROMAX_BOX_SOCKET")
    try:
        worker_uid = int(required(env, "ROMAX_WORKER_UID"))
    except ValueError:
        raise ConfigError("user ids must be numbers") from None
    images = {mime: required(env, name) for mime, name in IMAGES.items()}
    try:
        conf = container_cli.settings(env)
    except container_cli.SettingError as exc:
        raise ConfigError(str(exc)) from None
    return container_runner(images), path, worker_uid, conf


def main():
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    try:
        runner, path, worker_uid, conf = build(dict(os.environ))
        try:
            container_cli.verify_controls(conf, image=os.environ.get(next(iter(IMAGES.values()))))  # podman: read the limits the kernel enforces, or do not start
        except container_cli.SettingError as exc:
            raise ConfigError(str(exc)) from None
        lock = open(path + ".lock", "w")
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        remove_leftovers(cli=conf["cli"])
        serve(runner, path, worker_uid)
    except ConfigError as exc:
        print("not started: %s" % exc, file=sys.stderr)
        sys.exit(78)
    except (OSError, subprocess.SubprocessError):
        print("not started: another launcher is running or the container program is unavailable", file=sys.stderr)
        sys.exit(69)


if __name__ == "__main__":
    main()
