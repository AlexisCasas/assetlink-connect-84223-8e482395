"""Fail-closed ClamAV local-socket client. Not connected to the real pilot.

A trusted supervisor supplies the socket and service UID, never document metadata.
ClamAV's official signature database must be maintained outside the sandbox.
"""
import datetime as dt
import hashlib
import os
import re
import socket
import stat
import struct

MAX_FILE = 10 * 1024 * 1024
MAX_REPLY = 1024
MAX_DB_AGE = dt.timedelta(hours=48)
MAX_FUTURE = dt.timedelta(minutes=5)
VERSION = re.compile(r"ClamAV ([0-9][0-9A-Za-z.+~-]*)/([1-9][0-9]*)/(.+)\Z")
DIGEST = re.compile(r"[0-9a-f]{64}\Z")


class ScanFailure(Exception):
    pass


def _receive(sock):
    result = bytearray()
    while len(result) < MAX_REPLY:
        part = sock.recv(min(256, MAX_REPLY - len(result)))
        if not part:
            raise ScanFailure("scanner_unavailable")
        result.extend(part)
        if b"\x00" in result:
            if result[-1:] != b"\x00" or result.count(b"\x00") != 1:
                raise ScanFailure("scanner_protocol")
            try:
                return bytes(result[:-1]).decode("ascii", "strict")
            except UnicodeDecodeError as exc:
                raise ScanFailure("scanner_protocol") from exc
    raise ScanFailure("scanner_protocol")


def _connect(path, service_uid, timeout, service_gid=None):
    info = os.lstat(path)
    # Group access is allowed only for the one group the supervisor names; never for others.
    shared = service_gid is not None and info.st_gid == service_gid
    if not stat.S_ISSOCK(info.st_mode) or info.st_uid != service_uid or info.st_mode & (0o007 if shared else 0o077):
        raise ScanFailure("scanner_untrusted")
    conn = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    conn.settimeout(timeout)
    try:
        conn.connect(path)
        _, peer_uid, _ = struct.unpack("3i", conn.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12))
        if peer_uid != service_uid:
            raise ScanFailure("scanner_untrusted")
        return conn
    except BaseException:
        conn.close()
        raise


def scan(data, expected_sha256, *, socket_path, service_uid, service_gid=None, now=None, timeout=30):
    if not isinstance(data, bytes) or not 1 <= len(data) <= MAX_FILE:
        raise ScanFailure("invalid_size")
    if not isinstance(expected_sha256, str) or not DIGEST.fullmatch(expected_sha256):
        raise ScanFailure("invalid_digest")
    if hashlib.sha256(data).hexdigest() != expected_sha256:
        raise ScanFailure("source_changed")
    if not isinstance(socket_path, str) or not socket_path.startswith("/") or not isinstance(service_uid, int) or service_uid < 0 or not 0 < timeout <= 60:
        raise ScanFailure("scanner_untrusted")
    now = now or dt.datetime.now(dt.timezone.utc)
    if now.tzinfo is None:
        raise ScanFailure("scanner_untrusted")
    try:
        with _connect(socket_path, service_uid, timeout, service_gid) as conn:
            conn.sendall(b"zVERSION\x00")
            version = _receive(conn)
        match = VERSION.fullmatch(version)
        if not match:
            raise ScanFailure("scanner_version")
        try:
            published = dt.datetime.strptime(match.group(3), "%a %b %d %H:%M:%S %Y").replace(tzinfo=dt.timezone.utc)
        except ValueError as exc:
            raise ScanFailure("scanner_version") from exc
        age = now - published
        if age > MAX_DB_AGE or age < -MAX_FUTURE:
            raise ScanFailure("scanner_stale")
        with _connect(socket_path, service_uid, timeout, service_gid) as conn:
            conn.sendall(b"zINSTREAM\x00")
            for offset in range(0, len(data), 65536):
                chunk = data[offset:offset + 65536]
                conn.sendall(struct.pack("!I", len(chunk)) + chunk)
            conn.sendall(struct.pack("!I", 0))
            response = _receive(conn)
        if response == "stream: OK":
            return {"verdict": "clean", "sha256": expected_sha256,
                    "engine_version": match.group(1), "database_version": match.group(2),
                    "database_published_at": published.isoformat()}
        if response.startswith("stream: ") and response.endswith(" FOUND"):
            found = ScanFailure("malware_detected")
            found.details = {"engine_version": match.group(1), "database_version": match.group(2),
                             "database_published_at": published.isoformat()}
            raise found
        raise ScanFailure("scanner_protocol")
    except ScanFailure:
        raise
    except (OSError, TimeoutError) as exc:
        raise ScanFailure("scanner_unavailable") from exc
