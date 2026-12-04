"""Synthetic object capability and real ClamAV integration in Actions."""
import datetime as dt
import hashlib
import io
import os
import unittest
from pilot_cloud_source import ScopedCloudSource, SourceError, PROJECT_HOST
from pilot_attestor import scan_selected, AttestationError

ORG="e4e10000-0000-4000-8000-000000000001"
OP="e4e10000-0000-4000-8000-000000000004"
DOC="e4e10000-0000-4000-8000-000000000010"
ATTEMPT="e4e10000-0000-4000-8000-000000000020"
LEASE="e4e10000-0000-4000-8000-000000000080"
PATH=f"/storage/v1/object/sign/romax-request-attachments/quarantine/{ORG}/{OP}/{DOC}/{ATTEMPT}"
URL=f"https://{PROJECT_HOST}{PATH}?token=synthetic-token"

class Response(io.BytesIO):
    def __init__(self, data, url):
        super().__init__(data)
        self.headers={"Content-Length":str(len(data))}
        self.url=url
    def geturl(self): return self.url
    def __enter__(self): return self
    def __exit__(self, *args): self.close()

class Opener:
    def __init__(self, data, url=URL):
        self.data,self.url,self.calls=data,url,0
    def open(self, req, timeout):
        self.calls+=1
        return Response(self.data,self.url)

def source(data, **overrides):
    opts=dict(organization=ORG,opportunity=OP,document=DOC,attempt=ATTEMPT,size=len(data),
              digest=hashlib.sha256(data).hexdigest(),signed_url=URL,
              expires_at=dt.datetime.now(dt.timezone.utc)+dt.timedelta(seconds=60),
              opener=Opener(data))
    opts.update(overrides)
    return ScopedCloudSource(**opts)

class PilotAttestorTests(unittest.TestCase):
    def setUp(self):
        self.socket=os.environ["ROMAX_CLAMD_SOCKET"]
        self.uid=int(os.environ["ROMAX_CLAMD_UID"])

    def test_clean_object_is_scanned_before_receipt(self):
        data=b"synthetic benign object"
        receipts=[]
        value=scan_selected(source(data),lease=LEASE,socket_path=self.socket,service_uid=self.uid,
                            receipt_sink=lambda r: receipts.append(r) or "accepted")
        self.assertEqual(value,"accepted")
        self.assertEqual(len(receipts),1)
        self.assertEqual(receipts[0]["sha256"],hashlib.sha256(data).hexdigest())
        self.assertEqual(receipts[0]["size"],len(data))
        self.assertEqual(receipts[0]["attempt"], ATTEMPT)
        self.assertEqual(receipts[0]["lease"], LEASE)
        self.assertEqual(receipts[0]["document"], DOC)
        self.assertNotIn("token",str(receipts))

    def test_malware_never_reaches_receipt_sink(self):
        data=b"X5O!P%@AP[4"+b"\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*"
        receipts=[]
        with self.assertRaises(AttestationError):
            scan_selected(source(data),lease=LEASE,socket_path=self.socket,service_uid=self.uid,receipt_sink=receipts.append)
        self.assertEqual(receipts,[])

    def test_wrong_hash_redirect_and_reuse_fail_closed(self):
        data=b"synthetic"
        with self.assertRaisesRegex(SourceError,"source_changed"):
            source(data,digest="0"*64).read()
        with self.assertRaisesRegex(SourceError,"redirect_denied"):
            source(data,opener=Opener(data,"https://attacker.invalid/")).read()
        one=source(data)
        self.assertEqual(one.read(),data)
        with self.assertRaisesRegex(SourceError,"capability_consumed"): one.read()

    def test_capability_scope_and_expiry_cannot_expand(self):
        data=b"synthetic"
        for url in [URL.replace(PROJECT_HOST,"attacker.invalid"),
                    URL.replace(DOC,"e4e10000-0000-4000-8000-000000000011"),
                    URL+"&extra=1",URL.replace("https:","http:")]:
            with self.assertRaises(SourceError): source(data,signed_url=url)
        with self.assertRaises(SourceError):
            source(data,expires_at=dt.datetime.now(dt.timezone.utc)+dt.timedelta(hours=1))
        with self.assertRaises(SourceError):
            source(data,expires_at=dt.datetime.now(dt.timezone.utc)-dt.timedelta(seconds=1))
