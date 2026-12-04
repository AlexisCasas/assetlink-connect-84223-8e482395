"""Supabase adapter for disposable CI only; refuses all non-loopback targets.

The local service credential is injected by CI. This is not a production worker.
"""
import json
import time
import urllib.error
import urllib.parse
import urllib.request
from broker import BUCKET, MAX_FILE, Scope, canonical_uuid

BASE = "http://127.0.0.1:54321"
MAX_JSON = 2 * 1024 * 1024


class TransportFailure(Exception):
    pass


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise TransportFailure("redirect_denied")


class LocalSupabasePorts:
    def __init__(self, scope, token):
        if not isinstance(scope, Scope) or not isinstance(token, str) or not token:
            raise TransportFailure("invalid_configuration")
        self.scope, self._token = scope, token
        self._opener = urllib.request.build_opener(NoRedirect())

    def _headers(self):
        return {"apikey":self._token, "Authorization":"Bearer "+self._token,
                "Content-Type":"application/json", "Accept":"application/json"}

    def _rpc(self, name, payload):
        if name not in ("romax_extract_claim","romax_extract_finish"):
            raise TransportFailure("invalid_operation")
        req = urllib.request.Request(BASE+"/rest/v1/rpc/"+name,
            data=json.dumps(payload,separators=(",",":")).encode(),headers=self._headers(),method="POST")
        try:
            with self._opener.open(req,timeout=10) as response:
                raw=response.read(MAX_JSON+1)
                if len(raw)>MAX_JSON: raise TransportFailure("response_limit")
                value=json.loads(raw)
                if type(value) is not dict: raise TransportFailure("invalid_response")
                return value
        except (OSError, ValueError, urllib.error.URLError) as exc:
            raise TransportFailure("rpc_failed") from None

    def claim(self, scope):
        if scope != self.scope: raise TransportFailure("scope_mismatch")
        return self._rpc("romax_extract_claim",{"p_org":scope.org,"p_op":scope.opportunity,"p_job":scope.job})

    def finish(self, scope, lease, digest, result):
        if scope != self.scope or not canonical_uuid(lease): raise TransportFailure("scope_mismatch")
        return self._rpc("romax_extract_finish",{"p_org":scope.org,"p_op":scope.opportunity,
            "p_job":scope.job,"p_lease":lease,"p_source_hash":digest,
            "p_status":result["status"],"p_reason":result["reason"],
            "p_evidence":result["evidence"],"p_candidates":result["candidates"]})

    def chunks(self, bucket, path, deadline):
        if bucket != BUCKET or not isinstance(path,str): raise TransportFailure("scope_mismatch")
        pieces=path.split("/")
        if (len(pieces)!=5 or pieces[:4]!=["quarantine",self.scope.org,self.scope.opportunity,self.scope.document]
            or not canonical_uuid(pieces[4])): raise TransportFailure("scope_mismatch")
        encoded="/".join(urllib.parse.quote(part,safe="") for part in pieces)
        req=urllib.request.Request(BASE+"/storage/v1/object/authenticated/"+BUCKET+"/"+encoded,
                                   headers=self._headers(),method="GET")
        try:
            with self._opener.open(req,timeout=10) as response:
                total=0
                while True:
                    if time.monotonic()>=deadline: raise TransportFailure("timeout")
                    chunk=response.read(65536)
                    if not chunk: break
                    total+=len(chunk)
                    if total>MAX_FILE: raise TransportFailure("response_limit")
                    yield chunk
        except (OSError, urllib.error.URLError) as exc:
            raise TransportFailure("storage_failed") from None
