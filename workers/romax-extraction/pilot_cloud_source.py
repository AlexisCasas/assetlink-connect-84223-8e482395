"""Object-scoped Supabase signed-download transport.

The trusted control plane must issue a short-lived capability for a selected
quarantine object. This module never holds a service key or follows redirects.
It does not select documents or mint capabilities.
"""
import datetime as dt
import hashlib
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from broker import BUCKET, MAX_FILE, canonical_uuid

PROJECT_HOST = "hplchnsseylngjopgbtl.supabase.co"
TOKEN = re.compile(r"^[A-Za-z0-9._~-]{1,8192}$")
DIGEST = re.compile(r"^[0-9a-f]{64}$")


class SourceError(Exception):
    pass


class DenyRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise SourceError("redirect_denied")


class ScopedCloudSource:
    def __init__(self, *, organization, opportunity, document, attempt, size,
                 digest, signed_url, expires_at, opener=None):
        if not all(canonical_uuid(x) for x in (organization, opportunity, document, attempt)):
            raise SourceError("invalid_scope")
        if type(size) is not int or not 1 <= size <= MAX_FILE or not isinstance(digest,str) or not DIGEST.fullmatch(digest):
            raise SourceError("invalid_source")
        now = dt.datetime.now(dt.timezone.utc)
        if not isinstance(expires_at,dt.datetime) or expires_at.tzinfo is None:
            raise SourceError("invalid_expiry")
        remaining = (expires_at - now).total_seconds()
        if not 0 < remaining <= 300:
            raise SourceError("invalid_expiry")
        try:
            url = urllib.parse.urlsplit(signed_url)
            query = urllib.parse.parse_qsl(url.query, keep_blank_values=True, strict_parsing=True)
        except (ValueError, TypeError):
            raise SourceError("invalid_url") from None
        path = "/storage/v1/object/sign/" + "/".join((BUCKET,"quarantine",organization,opportunity,document,attempt))
        if (url.scheme != "https" or url.netloc != PROJECT_HOST or url.path != path
            or url.fragment or len(query) != 1 or query[0][0] != "token"
            or not TOKEN.fullmatch(query[0][1])):
            raise SourceError("invalid_url")
        self._scope = (organization, opportunity, document, attempt)
        self._url, self._expiry, self.size, self.digest = signed_url, expires_at, size, digest
        self._opener = opener or urllib.request.build_opener(DenyRedirect())
        self._used = False

    def read(self, *, timeout=15):
        if self._used: raise SourceError("capability_consumed")
        self._used = True
        if type(timeout) not in (int,float) or not 0 < timeout <= 30: raise SourceError("invalid_timeout")
        if dt.datetime.now(dt.timezone.utc) >= self._expiry: raise SourceError("capability_expired")
        deadline = time.monotonic() + timeout
        digest = hashlib.sha256()
        chunks = []
        total = 0
        req = urllib.request.Request(self._url,method="GET",headers={"Accept":"application/octet-stream","Cache-Control":"no-store"})
        try:
            with self._opener.open(req,timeout=timeout) as response:
                if response.geturl() != self._url: raise SourceError("redirect_denied")
                length = response.headers.get("Content-Length")
                if length is not None and (not length.isdecimal() or int(length) != self.size):
                    raise SourceError("source_changed")
                while True:
                    if time.monotonic() >= deadline or dt.datetime.now(dt.timezone.utc) >= self._expiry:
                        raise SourceError("timeout")
                    part = response.read(min(65536, self.size + 1 - total))
                    if not part: break
                    total += len(part)
                    if total > self.size: raise SourceError("source_changed")
                    chunks.append(part)
                    digest.update(part)
        except SourceError:
            raise
        except (OSError, urllib.error.URLError, ValueError):
            raise SourceError("storage_failed") from None
        if total != self.size or digest.hexdigest() != self.digest:
            raise SourceError("source_changed")
        return b"".join(chunks)
