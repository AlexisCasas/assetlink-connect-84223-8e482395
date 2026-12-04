"""CI-only chain: real ClamAV -> restricted parser inside networkless container.

Never accepts customer documents. This module has no live storage or RPC adapter.
"""
import hashlib
from broker import Failure, _run_container
from clamav_guard import scan
from xlsx_contract import checked as checked_xlsx
from pdf_contract import checked as checked_pdf
from text_contract import checked as checked_text

XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
PDF = "application/pdf"
TXT = "text/plain"
MIMES = frozenset((XLSX, DOCX, PDF, TXT))


def inspect_fixture(data, digest, *, mime, allowed_hashes, socket_path, service_uid, images):
    if mime not in MIMES or mime not in images:
        raise Failure("unsupported_format")
    if not isinstance(digest, str) or digest not in allowed_hashes:
        raise Failure("unsupported_format")
    if not isinstance(data, bytes) or hashlib.sha256(data).hexdigest() != digest:
        raise Failure("source_changed")
    verdict = scan(data, digest, socket_path=socket_path, service_uid=service_uid)
    if verdict.get("verdict") != "clean" or verdict.get("sha256") != digest:
        raise Failure("worker_error")
    raw = _run_container(images[mime], data, 60)
    if mime == XLSX:
        return checked_xlsx(raw)
    if mime == PDF:
        return checked_pdf(raw)
    return checked_text(raw, mime)
