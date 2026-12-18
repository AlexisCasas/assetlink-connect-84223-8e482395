"""Process 2: takes waiting jobs, reads in the isolated container and saves.

Holds the worker database login and a reading user that can download only the
file of the job in hand, for a short time. It cannot reach ClamAV or Docker: it
asks the scanner and the launcher services over local sockets.

    python3 worker_service.py          keep working
    python3 worker_service.py --once   one pass, then exit
"""
import json
import os
import signal
import socket
import sys
import time
import urllib.error
import urllib.request
from urllib.parse import quote

import service_config
from attachment_pipeline import Refused, process
from broker import BUCKET, MAX_FILE, Failure, Scope
from clamav_guard import ScanFailure
from scanner_service import MAX_HEADER, peer_uid, receive, send
from service_config import ConfigError, DbRefused, Unavailable

def refusal(message):
    for text, code in (("Source blocked by antivirus", "infected"), ("Current scan receipt required", "receipt"),
                       ("permission denied", "permission"), ("Worker concurrency limit", "busy"),
                       ("Job not claimable", "busy")):
        if text in message:
            return Refused(code)
    return Refused("source")


class Queue:
    def __init__(self, database):
        self.database = database

    def _call(self, function, *arguments):
        try:
            return self.database.call(function, *arguments)
        except DbRefused as exc:
            raise refusal(str(exc)) from None

    @staticmethod
    def _job(s):
        return (s.org, "uuid"), (s.opportunity, "uuid"), (s.job, "uuid")

    def pending(self, limit):
        return self._call("romax_extract_pending", (limit, "integer"))

    def open_read(self, s):
        return self._call("romax_read_open", *self._job(s))

    def close_read(self, s):
        return self._call("romax_read_close", (s.job, "uuid"))

    def claim(self, s):
        return self._call("romax_extract_claim", *self._job(s))

    def check(self, s, lease):
        return self._call("romax_scan_check", *self._job(s), (lease, "uuid"))

    def finish(self, s, lease, digest, result):
        return self._call("romax_extract_finish", *self._job(s), (lease, "uuid"), (digest, "text"),
                          (result["status"], "text"), (result["reason"], "text"),
                          (result["evidence"], "jsonb"), (result["candidates"], "jsonb"))


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class Storage:
    """Downloads one object as the reading user. No redirects and no proxy."""

    def __init__(self, url, public, email, password, clock=time.monotonic):
        self.url, self.public, self.email, self.password, self.clock = url, public, email, password, clock
        self.opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), _NoRedirect())
        self.token, self.expires = None, 0

    def sign_in(self):
        if self.token and self.clock() < self.expires:
            return self.token
        request = urllib.request.Request(
            self.url + "/auth/v1/token?grant_type=password",
            data=json.dumps({"email": self.email, "password": self.password}).encode(),
            headers={"apikey": self.public, "Content-Type": "application/json"}, method="POST")
        try:
            with self.opener.open(request, timeout=30) as response:
                body = json.load(response)
            token, lifetime = body["access_token"], int(body["expires_in"])
        except (OSError, ValueError, KeyError):
            raise Failure("worker_error") from None
        # Refuse to work as anything else, such as an ordinary or administrator user.
        if service_config._claims(token).get("role") != "romax_reader":
            raise ConfigError("the reading user must have the role romax_reader")
        self.token, self.expires = token, self.clock() + max(0, lifetime - 120)
        return token

    def chunks(self, bucket, path, deadline):
        if bucket != BUCKET or not path.startswith("quarantine/") or ".." in path:
            raise Failure("source_changed")
        request = urllib.request.Request(
            "%s/storage/v1/object/%s/%s" % (self.url, bucket, quote(path)),
            headers={"apikey": self.public, "Authorization": "Bearer " + self.sign_in()})
        try:
            with self.opener.open(request, timeout=max(1, min(30, deadline - time.monotonic()))) as response:
                while True:
                    part = response.read(65536)
                    if not part:
                        return
                    yield part
        except urllib.error.HTTPError as exc:
            raise Failure("source_changed" if exc.code in (400, 404) else "worker_error") from None
        except OSError:
            raise Failure("worker_error") from None


class JobStorage:
    """Asks the database to open the file of this job right before each download."""

    def __init__(self, queue, storage, scope):
        self.queue, self.storage, self.scope = queue, storage, scope

    def chunks(self, bucket, path, deadline):
        try:
            self.queue.open_read(self.scope)
        except Refused as exc:
            raise Failure("busy" if exc.code == "busy" else "worker_error") from None
        yield from self.storage.chunks(bucket, path, deadline)


class RemoteRunner:
    """The launcher service seen from here: file type and bytes in, container output out."""

    def __init__(self, path, uid):
        self.path, self.uid = path, uid

    def __call__(self, mime, data):
        try:
            with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as conn:
                conn.settimeout(100)
                conn.connect(self.path)
                if peer_uid(conn) != self.uid:
                    raise Failure("worker_error")
                send(conn, json.dumps({"mime": mime}).encode())
                send(conn, data)
                reply = json.loads(receive(conn, MAX_HEADER))
                if reply.get("ok") is True:
                    return receive(conn, MAX_FILE)
                raise Failure(reply.get("failure") or "worker_error")
        except (OSError, ValueError, AttributeError):
            raise Failure("worker_error") from None


class RemoteIssuer:
    """The scanner service seen from here. It records receipts; this side only asks."""

    def __init__(self, path, uid):
        self.path, self.uid = path, uid

    def _ask(self, op, scope, data=None):
        header = json.dumps({"op": op, "org": scope.org, "opportunity": scope.opportunity,
                             "document": scope.document, "job": scope.job}).encode()
        try:
            with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as conn:
                conn.settimeout(100)
                conn.connect(self.path)
                if peer_uid(conn) != self.uid:
                    raise ScanFailure("scanner_untrusted")
                send(conn, header)
                if data is not None:
                    send(conn, data)
                return json.loads(receive(conn, MAX_HEADER))
        except (OSError, ValueError):
            raise ScanFailure("scanner_unavailable") from None

    def source(self, scope):
        try:
            reply = self._ask("source", scope)
        except ScanFailure:
            raise Refused("scanner_unavailable") from None
        if "source" not in reply:
            raise Refused("source" if "refused" in reply else "scanner_unavailable")
        return reply["source"]

    def scanner_for(self, scope):
        def scan(data, digest):
            reply = self._ask("scan", scope, data)
            if "verdict" in reply:
                return reply["verdict"]
            if "malware" in reply:
                found = ScanFailure("malware_detected")
                found.details = reply["malware"]
                raise found
            raise ScanFailure("scanner_unavailable")
        return scan

    def record(self, scope, source, verdict, details):
        """Already recorded by the scanner service before it answered."""


class Dispatcher:
    """One job at a time. A job that could not finish is left alone for a while."""

    def __init__(self, queue, issuer, storage, run, allowed, clock=time.monotonic):
        self.queue, self.issuer, self.storage, self.run = queue, issuer, storage, run
        self.allowed, self.clock, self.waiting = allowed, clock, {}

    def _delay(self, job, busy):
        failures = self.waiting.get(job, (0, 0))[0] + 1
        self.waiting[job] = (failures, self.clock() + (2 if busy else min(300, 5 * 2 ** min(failures, 6))))

    def handle(self, scope):
        try:
            return process(scope, queue=self.queue, issuer=self.issuer,
                           storage=JobStorage(self.queue, self.storage, scope),
                           scan=self.issuer.scanner_for(scope), run=self.run, enabled=True,
                           allowed_hashes=self.allowed())
        except Failure as exc:
            return {"status": "blocked", "reason": exc.code, "stored": False}
        except Refused as exc:
            return {"status": "blocked", "reason": exc.code, "stored": False}
        except (Unavailable, ConfigError):
            return {"status": "blocked", "reason": "unavailable", "stored": False}
        except Exception as exc:
            print("worker error: " + type(exc).__name__, file=sys.stderr, flush=True)
            return {"status": "blocked", "reason": "worker_error", "stored": False}
        finally:
            try:
                self.queue.close_read(scope)
            except (Refused, Unavailable):
                pass  # the permission expires on its own

    def once(self):
        done = []
        for item in self.queue.pending(100):
            job = item["job"]
            if self.waiting.get(job, (0, 0))[1] > self.clock():
                continue
            outcome = self.handle(Scope(item["org"], item["op"], item["doc"], job))
            if outcome["stored"]:
                self.waiting.pop(job, None)
            else:
                self._delay(job, outcome["reason"] == "busy")
            done.append(dict(outcome, job=job))
            # Identifiers and outcome only: never names, paths or content.
            print(json.dumps(done[-1]), flush=True)
        return done


def build(env):
    settings = service_config.load(env, "worker")
    storage = Storage(*service_config.storage_settings(env, settings["ref"]))
    if env.get("ROMAX_CLAMD_SOCKET"):
        raise ConfigError("the reading service must not be pointed at the antivirus")
    path = service_config.required(env, "ROMAX_SCANNER_SOCKET")
    try:
        scanner_uid = int(service_config.required(env, "ROMAX_SCANNER_UID"))
        box_uid = int(service_config.required(env, "ROMAX_BOX_UID"))
    except ValueError:
        raise ConfigError("user ids must be numbers") from None
    box = service_config.required(env, "ROMAX_BOX_SOCKET")
    listed = settings["allowed_hashes_file"]
    service_config.allowed_hashes(listed)
    database = service_config.Database(settings)
    database.verify()
    storage.sign_in()
    return Dispatcher(Queue(database), RemoteIssuer(path, scanner_uid), storage,
                      RemoteRunner(box, box_uid), lambda: service_config.allowed_hashes(listed))


def main():
    stop = []
    signal.signal(signal.SIGTERM, lambda *_: stop.append(True))
    try:
        dispatcher = build(dict(os.environ))
        while not stop:
            try:
                dispatcher.once()
            except (Unavailable, Refused):
                print(json.dumps({"service": "worker", "status": "queue unavailable"}), flush=True)
            if "--once" in sys.argv:
                return
            time.sleep(5)
    except ConfigError as exc:
        print("not started: %s" % exc, file=sys.stderr)
        sys.exit(78)
    except (Unavailable, Failure):
        print("not started: database or sign-in unavailable", file=sys.stderr)
        sys.exit(69)


if __name__ == "__main__":
    main()
