"""The single route for one attachment: scan, receipt, isolated read, save.

Off by default and synthetic only. No storage, database or scheduler adapter
lives here: the caller injects three ports that hold separate credentials.

  issuer  (romax_scanner):  source(scope), record(scope, source, verdict, details)
  queue   (service_role):   claim(scope), check(scope, lease),
                            finish(scope, lease, digest, result)
  storage (one object):     chunks(bucket, path, deadline)

The database is the authority: it refuses a claim or a publication without a
current receipt. The checks here fail earlier and keep bytes away from readers.
"""
import hashlib
import time

from broker import BUCKET, Failure, HASH, MAX_FILE, Scope, canonical_uuid, read_bounded
from clamav_guard import ScanFailure
from secure_pipeline import DOCX, PDF, TXT, XLSX, read_document


def _profile(parser, limits):
    return parser, hashlib.sha256((parser + ":" + limits).encode()).hexdigest()


# Version 2: the readers accept more office features than version 1 did.
PROFILES = {
    PDF: _profile("pdf-restricted-v2", "10m:40m:100:1000:500"),
    XLSX: _profile("xlsx-restricted-v2", "10m:40m:20:50000:500"),
    DOCX: _profile("docx-restricted-v2", "10m:40m:1000:500"),
    TXT: _profile("txt-restricted-v2", "10m:40m:1000:500"),
}
DETAILS = ("engine_version", "database_version", "database_published_at")


class Refused(Exception):
    """A port was told no. Codes: receipt, infected, permission, source."""

    def __init__(self, code):
        self.code = code
        super().__init__(code)


def _stopped(reason):
    return {"status": "blocked", "reason": reason, "stored": False}


def _empty(status, reason):
    return {"status": status, "reason": reason, "evidence": [], "candidates": []}


def _lost(exc):
    """Result for a file that could not be proven unchanged."""
    return _empty("failed", "source_changed") if exc.code == "source_changed" else _empty("retry", "worker_error")


def _withheld(code):
    """What to save instead of content once the database or the receipt says no."""
    return _empty("failed", "unsafe_structure") if code == "infected" else _empty("retry", "worker_error")


def _source(scope, s):
    if (not isinstance(s, dict) or not canonical_uuid(s.get("attempt"))
            or s.get("mime") not in PROFILES or s.get("parser") != PROFILES[s["mime"]][0]
            or s.get("path") != "/".join(("quarantine", scope.org, scope.opportunity, scope.document, s["attempt"]))
            or not isinstance(s.get("hash"), str) or not HASH.fullmatch(s["hash"])
            or type(s.get("size")) is not int or not 1 <= s["size"] <= MAX_FILE):
        raise Failure("source_changed")
    return s


def process(scope, *, queue, issuer, storage, scan, run, enabled=False, allowed_hashes=frozenset()):
    """Return {"status", "reason", "stored"}. `stored` is True only if content was saved."""
    if enabled is not True or not isinstance(scope, Scope) or not callable(scan) or not callable(run):
        raise Failure("worker_error")
    try:
        source = _source(scope, issuer.source(scope))
    except Refused as exc:
        return _stopped(exc.code)
    digest, mime = source["hash"], source["mime"]
    # Synthetic-only guarantee: the caller must have approved these exact bytes.
    if digest not in allowed_hashes:
        raise Failure("unsupported_format")

    def load():
        """Read the object again and prove it is still the same file."""
        deadline = time.monotonic() + 60
        try:
            return read_bounded(storage.chunks(BUCKET, source["path"], deadline), source["size"], digest, deadline)
        except Failure:
            raise
        except Exception:
            raise Failure("worker_error") from None

    # 1. Scan exactly the bytes the receipt will name.
    try:
        verdict = scan(load(), digest)
    except Failure as exc:
        return _stopped(exc.code)
    except ScanFailure as exc:
        if str(exc) != "malware_detected":
            return _stopped("scanner_unavailable")
        details = getattr(exc, "details", None)
        if details:
            try:
                issuer.record(scope, source, "infected", details)
            except Refused as refused:
                return _stopped(refused.code)
        return _stopped("malware_detected")
    except Exception:
        return _stopped("scanner_unavailable")
    if (not isinstance(verdict, dict) or verdict.get("verdict") != "clean" or verdict.get("sha256") != digest
            or not all(isinstance(verdict.get(k), str) for k in DETAILS)):
        return _stopped("scanner_unavailable")

    # 2. Certify, then take the job. The database refuses it without a current receipt.
    try:
        issuer.record(scope, source, "clean", {k: verdict[k] for k in DETAILS})
        claim = queue.claim(scope)
    except Refused as exc:
        return _stopped(exc.code)
    if (not isinstance(claim, dict) or claim.get("status") != "running" or claim.get("job_id") != scope.job
            or not canonical_uuid(claim.get("lease"))):
        return _stopped("source")
    lease, claimed = claim["lease"], claim.get("source")

    def receipt(_data, _digest):
        try:
            return queue.check(scope, lease)
        except Refused as exc:
            if exc.code == "infected":
                raise ScanFailure("malware_detected") from None
            raise

    # 3. Identity and receipt again, then the isolated reader.
    if ((claim.get("parser"), claim.get("config")) != PROFILES[mime] or not isinstance(claimed, dict)
            or any(claimed.get(k) != source[k] for k in ("attempt", "hash", "size", "mime", "path"))):
        result = _empty("failed", "source_changed")
    else:
        try:
            result = read_document(load(), digest, mime=mime, enabled=True, allowed_hashes=allowed_hashes,
                                   scan=receipt, run=run)
        except Failure as exc:
            result = _lost(exc)

    # 4. Identity and receipt once more before saving any content.
    if result["status"] in ("succeeded", "partial"):
        try:
            load()
            queue.check(scope, lease)
        except Failure as exc:
            result = _lost(exc)
        except Refused as exc:
            result = _withheld(exc.code)
    try:
        queue.finish(scope, lease, digest, result)
    except Refused as exc:
        result = _withheld(exc.code)
        try:
            queue.finish(scope, lease, digest, result)
        except Refused:
            return {"status": "not_saved", "reason": exc.code, "stored": False}
    return {"status": result["status"], "reason": result["reason"],
            "stored": result["status"] in ("succeeded", "partial")}
