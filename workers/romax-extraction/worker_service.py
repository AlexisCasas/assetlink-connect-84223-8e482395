"""Process 2: takes waiting jobs, reads in the isolated container and saves.

Holds the worker login and the storage key. It cannot reach ClamAV or create a
receipt: it asks the scanner service over a local socket.

    python3 worker_service.py          keep working
    python3 worker_service.py --once   one pass, then exit
"""
import datetime as dt
import json
import os
import signal
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
from urllib.parse import quote

import service_config
from attachment_pipeline import Refused, process
from broker import BUCKET, Failure, Scope
from clamav_guard import ScanFailure
from scanner_service import MAX_HEADER, peer_uid, receive, send
from secure_pipeline import DOCX, PDF, TXT, XLSX, container_runner
from service_config import ConfigError, DbRefused, Unavailable

IMAGES = {TXT: "ROMAX_READER_IMAGE_TXT", DOCX: "ROMAX_READER_IMAGE_DOCX",
          PDF: "ROMAX_READER_IMAGE_PDF", XLSX: "ROMAX_READER_IMAGE_XLSX"}
ORPHAN_AGE = 180  # seconds; longer than any reader may run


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
    """Downloads one object. No redirects and no proxy, so the key goes to one host."""

    def __init__(self, url, key):
        self.url, self.key = url, key
        self.opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), _NoRedirect())

    def chunks(self, bucket, path, deadline):
        if bucket != BUCKET or not path.startswith("quarantine/") or ".." in path:
            raise Failure("source_changed")
        request = urllib.request.Request("%s/storage/v1/object/%s/%s" % (self.url, bucket, quote(path)),
                                         headers={"apikey": self.key, "Authorization": "Bearer " + self.key})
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


def remove_orphans(run=subprocess.run, now=None):
    """Containers left behind by a worker that was killed. Running ones are young."""
    now = now or dt.datetime.now(dt.timezone.utc)
    listed = run(["docker", "ps", "-aq", "--filter", "name=romax-qa-"], capture_output=True, text=True, timeout=30)
    for container in listed.stdout.split():
        found = run(["docker", "inspect", "--format", "{{.Created}}", container],
                    capture_output=True, text=True, timeout=30)
        try:
            created = dt.datetime.fromisoformat(found.stdout.strip()[:19] + "+00:00")
        except ValueError:
            continue
        if (now - created).total_seconds() > ORPHAN_AGE:
            run(["docker", "rm", "-f", container], capture_output=True, timeout=30)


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
            return process(scope, queue=self.queue, issuer=self.issuer, storage=self.storage,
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
    url, key = service_config.storage_settings(env, settings["ref"])
    if env.get("ROMAX_CLAMD_SOCKET"):
        raise ConfigError("the reading service must not be pointed at the antivirus")
    path = service_config.required(env, "ROMAX_SCANNER_SOCKET")
    try:
        scanner_uid = int(service_config.required(env, "ROMAX_SCANNER_UID"))
    except ValueError:
        raise ConfigError("user ids must be numbers") from None
    images = {mime: service_config.required(env, name) for mime, name in IMAGES.items()}
    listed = settings["allowed_hashes_file"]
    service_config.allowed_hashes(listed)
    database = service_config.Database(settings)
    database.verify()
    return Dispatcher(Queue(database), RemoteIssuer(path, scanner_uid), Storage(url, key),
                      container_runner(images), lambda: service_config.allowed_hashes(listed))


def main():
    stop = []
    signal.signal(signal.SIGTERM, lambda *_: stop.append(True))
    try:
        dispatcher = build(dict(os.environ))
        remove_orphans()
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
    except Unavailable:
        print("not started: database unavailable", file=sys.stderr)
        sys.exit(69)


if __name__ == "__main__":
    main()
