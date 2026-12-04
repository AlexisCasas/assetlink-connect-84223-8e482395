"""Pre-queue scanner coordinator, not an authorization endpoint.

The control plane must bind selection and lease to one object and provide a
restricted receipt sink. It must not expose this module or its sink to clients.
"""
import hashlib
from clamav_guard import scan, ScanFailure
from pilot_cloud_source import ScopedCloudSource, SourceError

class AttestationError(Exception):
    pass

def scan_selected(source, *, socket_path, service_uid, receipt_sink):
    if not isinstance(source,ScopedCloudSource) or not callable(receipt_sink):
        raise AttestationError("invalid_configuration")
    try:
        data = source.read()
        digest = hashlib.sha256(data).hexdigest()
        if len(data) != source.size or digest != source.digest:
            raise AttestationError("source_changed")
        verdict = scan(data,digest,socket_path=socket_path,service_uid=service_uid)
        if (verdict.get("verdict") != "clean" or verdict.get("sha256") != digest
            or not verdict.get("database_version") or not verdict.get("database_published_at")):
            raise AttestationError("invalid_verdict")
        # Only the trusted control plane can bind this to the active lease and
        # persist it. No document bytes, URLs, or credentials enter the receipt.
        return receipt_sink({"sha256":digest,"size":len(data),"engine":"ClamAV",
                             "engine_version":verdict["engine_version"],
                             "signature_version":verdict["database_version"],
                             "signature_published_at":verdict["database_published_at"]})
    except (SourceError,ScanFailure):
        raise AttestationError("scan_failed") from None
