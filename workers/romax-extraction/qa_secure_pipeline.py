"""CI-only chain: real ClamAV -> restricted parser inside networkless container.

Never accepts customer documents. This module has no live storage or RPC adapter.
"""
import hashlib
from broker import Failure, _run_container
from clamav_guard import scan
from text_contract import checked

MIME = "text/plain"


def inspect_fixture(data, digest, *, allowed_hashes, socket_path, service_uid, image):
    if not isinstance(digest, str) or digest not in allowed_hashes:
        raise Failure("unsupported_format")
    if not isinstance(data, bytes) or hashlib.sha256(data).hexdigest() != digest:
        raise Failure("source_changed")
    verdict = scan(data, digest, socket_path=socket_path, service_uid=service_uid)
    if verdict.get("verdict") != "clean" or verdict.get("sha256") != digest:
        raise Failure("worker_error")
    raw = _run_container(image, data, 60)
    return checked(raw, MIME)
