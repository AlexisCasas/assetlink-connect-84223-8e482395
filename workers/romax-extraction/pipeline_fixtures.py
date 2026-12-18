"""In-memory ports for the single route. Synthetic tests only."""
import datetime as dt
import hashlib
import uuid

from attachment_pipeline import PROFILES, Refused, process
from broker import BUCKET, Scope


def signed(hours_ago=0):
    return (dt.datetime.now(dt.timezone.utc) - dt.timedelta(hours=hours_ago)).isoformat()


def clean_scan(data, digest):
    return {"verdict": "clean", "sha256": digest, "engine_version": "1.4.0",
            "database_version": "100", "database_published_at": signed()}


class Ports:
    """Queue, issuer and storage in one object, with the same refusals as the database."""

    def __init__(self, data, mime):
        ids = [str(uuid.uuid4()) for _ in range(6)]
        self.scope, self.lease = Scope(*ids[:4]), ids[5]
        self.data, self.digest = data, hashlib.sha256(data).hexdigest()
        path = "/".join(("quarantine", self.scope.org, self.scope.opportunity, self.scope.document, ids[4]))
        self.row = {"attempt": ids[4], "path": path, "hash": self.digest, "size": len(data),
                    "mime": mime, "parser": PROFILES[mime][0]}
        self.calls, self.saved, self.receipts, self.revoked, self.reads = [], [], [], False, 0

    def source(self, scope):
        assert scope == self.scope
        return dict(self.row)

    def record(self, scope, source, verdict, details):
        self.calls.append("record:" + verdict)
        self.receipts.append((verdict, details))

    def _cleared(self):
        if any(v == "infected" for v, _ in self.receipts):
            raise Refused("infected")
        if self.revoked or not any(v == "clean" for v, _ in self.receipts):
            raise Refused("receipt")

    def claim(self, scope):
        self._cleared()
        self.calls.append("claim")
        parser, config = PROFILES[self.row["mime"]]
        return {"status": "running", "job_id": scope.job, "lease": self.lease,
                "parser": parser, "config": config, "source": dict(self.row)}

    def check(self, scope, lease):
        assert lease == self.lease
        self._cleared()
        return {"verdict": "clean", "sha256": self.digest, "database_published_at": signed()}

    def finish(self, scope, lease, digest, result):
        assert lease == self.lease and digest == self.digest
        if result["status"] in ("succeeded", "partial"):
            self._cleared()
        self.saved.append(result)
        return result

    def chunks(self, bucket, path, deadline):
        assert bucket == BUCKET and path == self.row["path"]
        self.reads += 1
        for i in range(0, len(self.data), 1024):
            yield self.data[i:i + 1024]

    def run_route(self, run, scan=clean_scan, **overrides):
        options = dict(queue=self, issuer=self, storage=self, scan=scan, run=run,
                       enabled=True, allowed_hashes={self.digest})
        options.update(overrides)
        return process(self.scope, **options)
