"""Process 1: scans and issues receipts. Holds the scanner identity and reaches ClamAV.

It has no storage key and reads no document. The reading service sends the bytes
over a local socket; this process looks up with its own identity what those bytes
must be, refuses anything else, scans them and records the receipt itself, so
the caller cannot choose the verdict.

Frames: 4-byte length + JSON header, then for "scan" 4-byte length + bytes.
"""
import hashlib
import hmac
import json
import os
import re
import signal
import socket
import struct
import sys

import service_config
from broker import MAX_FILE, Failure, Scope
from clamav_guard import ScanFailure, scan as clamav_scan
from service_config import ConfigError, DbRefused, Unavailable

MAX_HEADER = 4096
TIMEOUT = 90


def receive(conn, limit):
    def exactly(size):
        data = bytearray()
        while len(data) < size:
            part = conn.recv(min(65536, size - len(data)))
            if not part:
                raise ConnectionError("closed")
            data.extend(part)
        return bytes(data)

    size = struct.unpack("!I", exactly(4))[0]
    if size > limit:
        raise ConnectionError("frame too large")
    return exactly(size)


def send(conn, data):
    conn.sendall(struct.pack("!I", len(data)) + data)


def peer_uid(conn):
    return struct.unpack("3i", conn.getsockopt(socket.SOL_SOCKET, socket.SO_PEERCRED, 12))[1]


def signing_key(value):
    if not re.fullmatch(r"[a-f0-9]{64}", value):
        raise ConfigError("the signing key must be 32 random bytes in hexadecimal")
    return bytes.fromhex(value)


def signature(key, receipt):
    """Same fields, order and separator as romax_svc_record checks in the database."""
    fields = ("p_org", "p_op", "p_doc", "p_hash", "p_size", "p_verdict", "p_engine", "p_database",
              "p_database_published")
    message = "\n".join(str(receipt[name]) for name in fields)
    return hmac.new(key, message.encode(), hashlib.sha256).hexdigest()


class Issuer:
    def __init__(self, database, scan, allowed, key, controlled=None):
        self.database, self.scan, self.allowed, self.key = database, scan, allowed, key
        self.controlled = controlled

    def _record(self, scope, source, verdict, details):
        receipt = {
            "p_org": scope.org, "p_op": scope.opportunity, "p_doc": scope.document,
            "p_hash": source["hash"], "p_size": source["size"], "p_verdict": verdict,
            "p_engine": details["engine_version"], "p_database": details["database_version"],
            "p_database_published": details["database_published_at"]}
        self.database.call("romax_svc_record", dict(receipt, p_signature=signature(self.key, receipt)))

    def handle(self, header, data):
        try:
            op = header["op"]
            scope = Scope(header["org"], header["opportunity"], header["document"], header["job"])
            if op not in ("source", "scan"):
                return {"refused": "request"}
            if self.controlled is not None and not self.controlled.allows(scope.org, scope.document):
                return {"refused": "request"}
            source = self.database.call("romax_svc_source",
                                        {"p_org": scope.org, "p_op": scope.opportunity, "p_job": scope.job})
            # The job decides which document it is; a caller cannot point a receipt elsewhere.
            if not source["path"].startswith("quarantine/%s/%s/%s/" % (scope.org, scope.opportunity, scope.document)):
                return {"refused": "source"}
            if op == "source":
                return {"source": source}
            digest = hashlib.sha256(data).hexdigest()
            if digest != source["hash"] or len(data) != source["size"] or digest not in self.allowed():
                return {"refused": "source"}
            try:
                verdict = self.scan(data, digest)
            except ScanFailure as exc:
                details = getattr(exc, "details", None)
                if str(exc) != "malware_detected" or not details:
                    return {"unavailable": str(exc)}
                self._record(scope, source, "infected", details)
                return {"malware": details}
            self._record(scope, source, "clean", verdict)
            return {"verdict": verdict}
        except DbRefused:
            return {"refused": "database"}
        except Unavailable:
            return {"unavailable": "database"}
        except (Failure, KeyError, TypeError, ValueError):
            return {"refused": "request"}
        except Exception as exc:  # fail closed, and say which kind without any content
            print("scanner error: " + type(exc).__name__, file=sys.stderr, flush=True)
            return {"unavailable": "error"}


def serve(issuer, path, worker_uid):
    if os.path.exists(path):
        os.unlink(path)
    server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    server.bind(path)
    # The group of the directory (setgid) decides who may connect; the peer user is checked too.
    os.chmod(path, 0o660)
    server.listen(16)
    print(json.dumps({"service": "scanner", "status": "ready"}), flush=True)
    while True:
        conn, _ = server.accept()
        with conn:
            try:
                conn.settimeout(TIMEOUT)
                if peer_uid(conn) != worker_uid:
                    continue
                header = json.loads(receive(conn, MAX_HEADER))
                data = receive(conn, MAX_FILE) if header.get("op") == "scan" else b""
                send(conn, json.dumps(issuer.handle(header, data)).encode())
            except (OSError, ValueError, AttributeError):
                continue


def build(env):
    settings = service_config.load(env, "scanner")
    path = service_config.required(env, "ROMAX_SCANNER_SOCKET")
    clamd = service_config.required(env, "ROMAX_CLAMD_SOCKET")
    try:
        worker_uid = int(service_config.required(env, "ROMAX_WORKER_UID"))
        clamd_uid = int(service_config.required(env, "ROMAX_CLAMD_UID"))
        clamd_gid = int(env["ROMAX_CLAMD_GID"]) if env.get("ROMAX_CLAMD_GID") else None
    except ValueError:
        raise ConfigError("user ids must be numbers") from None
    key = signing_key(service_config.required(env, "ROMAX_SCANNER_SIGNING_KEY"))
    listed = settings["allowed_hashes_file"]
    service_config.allowed_hashes(listed)
    database = service_config.connect(settings)
    database.verify()

    def scan(data, digest):
        return clamav_scan(data, digest, socket_path=clamd, service_uid=clamd_uid, service_gid=clamd_gid)

    return Issuer(database, scan, lambda: service_config.allowed_hashes(listed),
                  key, controlled=settings["limit"]), path, worker_uid


def main():
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    try:
        serve(*build(dict(os.environ)))
    except ConfigError as exc:
        print("not started: %s" % exc, file=sys.stderr)
        sys.exit(78)
    except Unavailable:
        print("not started: API or sign-in unavailable", file=sys.stderr)
        sys.exit(69)


if __name__ == "__main__":
    main()
