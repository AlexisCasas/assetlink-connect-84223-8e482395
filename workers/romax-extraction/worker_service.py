"""Process 2: takes waiting jobs, reads in the isolated container and saves.

Holds the worker identity and a reading user that can download only the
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

import capacity_guard
import health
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

    def _call(self, function, arguments):
        try:
            return self.database.call(function, arguments)
        except DbRefused as exc:
            raise refusal(str(exc)) from None

    @staticmethod
    def _job(s):
        return {"p_org": s.org, "p_op": s.opportunity, "p_job": s.job}

    def sweep(self):
        """Queue every file the policies admit. Repeating it changes nothing."""
        return self._call("romax_svc_sweep", {})

    def heartbeat(self, detail):
        return self._call("romax_automation_heartbeat", {"p_service": "worker", "p_detail": detail})

    def pending(self, limit):
        return self._call("romax_extract_pending", {"p_limit": limit})

    def open_read(self, s):
        return self._call("romax_svc_read_open", self._job(s))

    def close_read(self, s):
        return self._call("romax_read_close", {"p_job": s.job})

    def claim(self, s):
        return self._call("romax_svc_claim", self._job(s))

    def check(self, s, lease):
        return self._call("romax_svc_check", dict(self._job(s), p_lease=lease))

    def finish(self, s, lease, digest, result):
        return self._call("romax_svc_finish", dict(
            self._job(s), p_lease=lease, p_source_hash=digest, p_status=result["status"],
            p_reason=result["reason"], p_evidence=result["evidence"], p_candidates=result["candidates"]))


class Storage:
    """Downloads one object as the reading user."""

    def __init__(self, session):
        self.session = session

    def sign_in(self):
        return self.session.sign_in()

    def chunks(self, bucket, path, deadline):
        if bucket != BUCKET or not path.startswith("quarantine/") or ".." in path:
            raise Failure("source_changed")
        request = urllib.request.Request("%s/storage/v1/object/%s/%s" % (self.session.url, bucket, quote(path)),
                                         headers=self.session.headers())
        try:
            with self.session.opener.open(request, timeout=max(1, min(30, deadline - time.monotonic()))) as response:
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


MAX_FAILURES = 6  # consecutive technical failures before a job is left alone until the service restarts


def raise_alert(event):
    """One JSON line with identifiers only: the log shipper or a person watching turns it into a notice."""
    print(json.dumps(event), file=sys.stderr, flush=True)


class Dispatcher:
    """One job at a time. A job that could not finish is left alone for a while, and after
    MAX_FAILURES technical failures in a row it is parked and an alert is raised."""

    def __init__(self, queue, issuer, storage, run, allowed, clock=time.monotonic, alert=raise_alert, limit=MAX_FAILURES,
                 controlled=None, guard=None):
        self.guard = guard
        self.queue, self.issuer, self.storage, self.run = queue, issuer, storage, run
        self.allowed, self.clock, self.waiting = allowed, clock, {}
        self.alert, self.limit, self.parked = alert, limit, set()
        self.controlled, self.foreign = controlled, set()

    def _delay(self, job, busy):
        # Waiting for a free slot is normal and never counts toward parking.
        failures, _ = self.waiting.get(job, (0, 0))
        if busy:
            self.waiting[job] = (failures, self.clock() + 2)
            return failures
        failures += 1
        self.waiting[job] = (failures, self.clock() + min(300, 5 * 2 ** min(failures, 6)))
        return failures

    def handle(self, scope):
        # A controlled run touches one organization's one document and nothing else, even if the queue holds more.
        if self.controlled is not None and not self.controlled.allows(scope.org, scope.document):
            return {"status": "blocked", "reason": "out_of_scope", "stored": False}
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

    def _admit(self):
        """False while the host lacks capacity: nothing is asked of the queue, claimed or read."""
        if self.guard is None:
            return True
        allowed, event = self.guard.admit()
        if event:
            print(json.dumps(dict(event, service="worker")), flush=True)
            self.alert(dict(event, alert="capacity_" + event["guard"]))
        return allowed

    def once(self):
        done = []
        if not self._admit():
            return done
        for item in self.queue.pending(100):
            job = item["job"]
            if self.controlled is not None and not self.controlled.allows(item["org"], item["doc"]):
                # Not ours to read: leave it untouched, say so once, never open it.
                if job not in self.foreign:
                    self.foreign.add(job)
                    self.alert({"alert": "job_out_of_scope", "job": job})
                continue
            if job in self.parked or self.waiting.get(job, (0, 0))[1] > self.clock():
                continue
            if done and not self._admit():
                break  # capacity ran out while working: stop before taking the next job
            outcome = self.handle(Scope(item["org"], item["op"], item["doc"], job))
            if outcome["stored"]:
                self.waiting.pop(job, None)
            else:
                failures = self._delay(job, outcome["reason"] == "busy")
                # One notice on the first failure; repeats stay quiet until the job is parked.
                if outcome["reason"] != "busy" and failures == 1:
                    self.alert({"alert": "job_blocked", "job": job, "reason": outcome["reason"], "failures": failures})
                if failures >= self.limit:
                    self.parked.add(job)
                    self.alert({"alert": "job_parked", "job": job, "failures": failures})
            done.append(dict(outcome, job=job))
            # Identifiers and outcome only: never names, paths or content.
            print(json.dumps(done[-1]), flush=True)
        return done


SWEEP_EVERY, BEAT_EVERY = 30, 60


class Upkeep:
    """Permanent mode only: asks the database to queue new files and reports that the service is alive."""

    def __init__(self, queue, dispatcher, measure=health.measure, clock=time.monotonic):
        self.queue, self.dispatcher, self.measure, self.clock = queue, dispatcher, measure, clock
        self.swept = self.beaten = None

    def tick(self):
        now = self.clock()
        if self.beaten is None or now - self.beaten >= BEAT_EVERY:
            self.beaten = now
            guard = self.dispatcher.guard
            self.queue.heartbeat(dict(self.measure(), parked=len(self.dispatcher.parked),
                                      guard_blocked=int(bool(guard and guard.held))))
        # A host short of capacity queues nothing new either.
        if (self.swept is None or now - self.swept >= SWEEP_EVERY) and not (self.dispatcher.guard and self.dispatcher.guard.held):
            self.swept = now
            self.queue.sweep()


def build(env):
    settings = service_config.load(env, "worker")
    storage = Storage(service_config.Session(
        settings["url"], settings["public"], service_config.required(env, "ROMAX_READER_EMAIL"),
        service_config.required(env, "ROMAX_READER_PASSWORD"), "romax_reader"))
    if env.get("ROMAX_CLAMD_SOCKET"):
        raise ConfigError("the reading service must not be pointed at the antivirus")
    path = service_config.required(env, "ROMAX_SCANNER_SOCKET")
    try:
        scanner_uid = int(service_config.required(env, "ROMAX_SCANNER_UID"))
        box_uid = int(service_config.required(env, "ROMAX_BOX_UID"))
    except ValueError:
        raise ConfigError("user ids must be numbers") from None
    box = service_config.required(env, "ROMAX_BOX_SOCKET")
    allowed = service_config.hash_list(settings)
    guard = capacity_guard.Guard(capacity_guard.limits_from_env(env))
    database = service_config.connect(settings)
    database.verify()
    storage.sign_in()
    queue = Queue(database)
    dispatcher = Dispatcher(queue, RemoteIssuer(path, scanner_uid), storage, RemoteRunner(box, box_uid), allowed,
                            controlled=settings["limit"], guard=guard)
    dispatcher.upkeep = Upkeep(queue, dispatcher) if settings["permanent"] else None
    return dispatcher


def main():
    stop = []
    signal.signal(signal.SIGTERM, lambda *_: stop.append(True))
    try:
        dispatcher = build(dict(os.environ))
        while not stop:
            try:
                if dispatcher.upkeep:
                    dispatcher.upkeep.tick()
                dispatcher.once()
            except (Unavailable, Refused):
                print(json.dumps({"service": "worker", "status": "queue unavailable"}), flush=True)
                dispatcher.alert({"alert": "queue_unavailable", "service": "worker"})
            if "--once" in sys.argv:
                return
            time.sleep(5)
    except (ConfigError, capacity_guard.GuardConfigError) as exc:
        print("not started: %s" % exc, file=sys.stderr)
        sys.exit(78)
    except (Unavailable, Failure):
        print("not started: API or sign-in unavailable", file=sys.stderr)
        sys.exit(69)


if __name__ == "__main__":
    main()
