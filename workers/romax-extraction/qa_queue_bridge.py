"""Synthetic-only queue/storage integration; never connect this class to live Cloud.

This exercises claim fencing and result handling through injected CI test ports.
No credentials, scheduler, live HTTP client or production authorization are present.
"""
import time
from broker import Scope, Failure, canonical_uuid, HASH, MAX_FILE, BUCKET, read_bounded
from clamav_guard import ScanFailure
from qa_secure_pipeline import inspect_fixture, XLSX, PDF, DOCX, TXT
from xlsx_broker import PARSER as XP, CONFIG as XC
from pdf_broker import PARSER as PP, CONFIG as PC
from text_broker import PROFILES as TP

PROFILES = {XLSX:(XP, XC), PDF:(PP, PC), DOCX:TP[DOCX], TXT:TP[TXT]}


class SyntheticQueueBridge:
    def __init__(self, control, storage, fixture_hashes, socket_path, service_uid, images):
        self.control, self.storage = control, storage
        self.fixtures = frozenset(fixture_hashes)
        self.socket_path, self.service_uid, self.images = socket_path, service_uid, images

    def execute(self, scope):
        if not isinstance(scope, Scope):
            raise Failure("worker_error")
        claim = self.control.claim(scope)
        if type(claim) is not dict:
            raise Failure("source_changed")
        if claim.get("status") == "failed":
            return {"status":"failed"}
        source = claim.get("source")
        if (claim.get("status") != "running" or claim.get("job_id") != scope.job
            or not canonical_uuid(claim.get("lease")) or type(source) is not dict):
            raise Failure("source_changed")
        attempt, digest, mime, size = (source.get(k) for k in ("attempt","hash","mime","size"))
        if (not canonical_uuid(attempt)
            or source.get("path") != "/".join(("quarantine",scope.org,scope.opportunity,scope.document,attempt))
            or not isinstance(digest,str) or not HASH.fullmatch(digest)
            or digest not in self.fixtures or mime not in PROFILES
            or (claim.get("parser"),claim.get("config")) != PROFILES[mime]
            or type(size) is not int or not 1 <= size <= MAX_FILE):
            raise Failure("source_changed")
        try:
            deadline = time.monotonic() + 15
            data = read_bounded(self.storage.chunks(BUCKET,source["path"],deadline),size,digest,deadline)
            result = inspect_fixture(data,digest,mime=mime,allowed_hashes=self.fixtures,
                                     socket_path=self.socket_path,service_uid=self.service_uid,images=self.images)
        except ScanFailure as exc:
            if str(exc) == "malware_detected":
                result = {"status":"failed","reason":"unsafe_structure","evidence":[],"candidates":[]}
            else:
                result = {"status":"retry","reason":"worker_error","evidence":[],"candidates":[]}
        except Failure as exc:
            reason = exc.code if exc.code in ("limit","no_text","unsupported_format","unsafe_structure","encrypted","timeout","worker_error","source_changed") else "worker_error"
            result = {"status":"retry" if reason in ("timeout","worker_error") else "failed",
                      "reason":reason,"evidence":[],"candidates":[]}
        except Exception:
            result = {"status":"retry","reason":"worker_error","evidence":[],"candidates":[]}
        try:
            return self.control.finish(scope,claim["lease"],digest,result)
        except (TimeoutError, ConnectionError):
            # Terminal finish is idempotent by lease and output hash. Retry is
            # not: its first application clears the lease, so surface ambiguity.
            if result["status"] == "retry":
                raise
            return self.control.finish(scope,claim["lease"],digest,result)
