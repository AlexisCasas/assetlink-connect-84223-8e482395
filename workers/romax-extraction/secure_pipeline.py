"""DOC-IA-01A: fail-closed intake for one document. Off by default, synthetic only.

Order: explicit enable -> fixture allowlist -> size and digest -> antivirus ->
file signature against declared MIME -> isolated reader -> result contract.
The host never parses the document: it only compares its first bytes.

No storage, database, network, credential, AI or scheduler adapter lives here,
and nothing in the product imports this module. Adapted from
qa_secure_pipeline.py of PR #152.
"""
import datetime as dt
import hashlib

from broker import Failure, HASH, MAX_FILE, _run_container
from clamav_guard import MAX_DB_AGE, MAX_FUTURE, ScanFailure
from xlsx_contract import checked as checked_xlsx
from pdf_contract import checked as checked_pdf
from text_contract import checked as checked_text

XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
PDF = "application/pdf"
TXT = "text/plain"
MIMES = frozenset((XLSX, DOCX, PDF, TXT))

_ZIP = b"PK\x03\x04"
_PDF = b"%PDF-"
# Signatures that can never be a plain text document.
_NOT_TEXT = (
    _ZIP, _PDF,
    b"\xd0\xcf\x11\xe0",           # OLE2: legacy Office or encrypted OOXML
    b"MZ", b"\x7fELF",             # executables
    b"\x89PNG", b"\xff\xd8\xff", b"GIF8",
    b"\x1f\x8b", b"Rar!", b"7z\xbc\xaf",
    b"{\\rtf",
    b"\xff\xfe\x00\x00", b"\x00\x00\xfe\xff",  # UTF-32
)


def signature_matches(data, mime):
    """Cheap magic-byte check. The isolated reader still validates the structure."""
    if mime == PDF:
        return data.startswith(_PDF)
    if mime in (XLSX, DOCX):
        return data.startswith(_ZIP)
    if mime == TXT:
        return not data.startswith(_NOT_TEXT)
    return False


def _current(published):
    """True only for a timezone-aware signature date inside the accepted window."""
    try:
        age = dt.datetime.now(dt.timezone.utc) - dt.datetime.fromisoformat(published)
    except (TypeError, ValueError):
        return False
    return -MAX_FUTURE <= age <= MAX_DB_AGE


def _outcome(status, reason):
    """Same shape and vocabulary as the extraction result accepted by the database."""
    return {"status": status, "reason": reason, "evidence": [], "candidates": []}


def container_runner(images):
    """Runner backed by the restricted, networkless containers of the existing broker."""
    pinned = dict(images)

    def run(mime, data):
        if mime not in pinned:
            raise Failure("worker_error")
        return _run_container(pinned[mime], data, 60)

    return run


def read_document(data, expected_sha256, *, mime, enabled=False,
                  allowed_hashes=frozenset(), scan=None, run=None):
    """Return an extraction result. Raise Failure when the intake itself may not run.

    `scan(data, sha256)` and `run(mime, data)` are injected by the caller; there is
    no default for either, so a missing scanner or sandbox never means "continue".
    """
    if enabled is not True:
        raise Failure("worker_error")
    if not callable(scan) or not callable(run):
        raise Failure("worker_error")
    if not isinstance(expected_sha256, str) or not HASH.fullmatch(expected_sha256):
        raise Failure("source_changed")
    # Synthetic-only guarantee: the caller must have approved these exact bytes.
    if expected_sha256 not in allowed_hashes:
        raise Failure("unsupported_format")

    if mime not in MIMES:
        return _outcome("unsupported", "unsupported_format")
    if not isinstance(data, bytes):
        raise Failure("source_changed")
    if not data:
        return _outcome("unsupported", "no_text")
    if len(data) > MAX_FILE:
        return _outcome("unsupported", "limit")
    if hashlib.sha256(data).hexdigest() != expected_sha256:
        raise Failure("source_changed")

    try:
        verdict = scan(data, expected_sha256)
    except ScanFailure as exc:
        if str(exc) == "malware_detected":
            return _outcome("failed", "unsafe_structure")
        return _outcome("retry", "worker_error")
    except Exception:
        return _outcome("retry", "worker_error")
    if (not isinstance(verdict, dict) or verdict.get("verdict") != "clean"
            or verdict.get("sha256") != expected_sha256
            or not _current(verdict.get("database_published_at"))):
        return _outcome("retry", "worker_error")

    if not signature_matches(data, mime):
        return _outcome("unsupported", "unsupported_format")

    try:
        raw = run(mime, data)
        if mime == XLSX:
            return checked_xlsx(raw)
        if mime == PDF:
            return checked_pdf(raw)
        return checked_text(raw, mime)
    except Failure as exc:
        if exc.code in ("timeout", "worker_error"):
            return _outcome("retry", exc.code)
        return _outcome("failed", exc.code)
    except Exception:
        return _outcome("retry", "worker_error")
