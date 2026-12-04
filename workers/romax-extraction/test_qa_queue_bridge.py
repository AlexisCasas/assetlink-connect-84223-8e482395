"""Synthetic queue/storage test ports; ClamAV and Docker are real CI services."""
import hashlib
import os
import unittest
import uuid
from broker import Scope, Failure
from qa_queue_bridge import SyntheticQueueBridge, PROFILES
from qa_secure_pipeline import TXT


def uid(): return str(uuid.uuid4())


class QueuePort:
    def __init__(self, scope, data):
        self.scope, self.data, self.finishes = scope, data, []
        attempt=uid()
        self.claimed={"status":"running","job_id":scope.job,"lease":uid(),
                      "parser":PROFILES[TXT][0],"config":PROFILES[TXT][1],
                      "source":{"attempt":attempt,"hash":hashlib.sha256(data).hexdigest(),
                                "size":len(data),"mime":TXT,
                                "path":"/".join(("quarantine",scope.org,scope.opportunity,scope.document,attempt))}}
        self.lose_first=False
    def claim(self,scope):
        if scope != self.scope: raise AssertionError("wrong scope")
        return self.claimed
    def finish(self,scope,lease,digest,result):
        if scope != self.scope or lease != self.claimed["lease"] or digest != self.claimed["source"]["hash"]:
            raise AssertionError("fence mismatch")
        self.finishes.append((lease,digest,result))
        if self.lose_first and len(self.finishes)==1: raise TimeoutError()
        return {"status":result["status"]}


class StoragePort:
    def __init__(self,data): self.data,self.reads=data,0
    def chunks(self,bucket,path,deadline):
        self.reads += 1
        if bucket!="romax-request-attachments": raise AssertionError("wrong bucket")
        yield self.data


class BridgeTests(unittest.TestCase):
    def setUp(self):
        self.data=b"Objeto: Servicio ficticio\nAlcance: Inspeccion sintetica\n"
        self.scope=Scope(uid(),uid(),uid(),uid())
        self.control,self.storage=QueuePort(self.scope,self.data),StoragePort(self.data)
        self.images={TXT:os.environ["ROMAX_QA_TXT_IMAGE_ID"]}
        self.path=os.environ["ROMAX_CLAMD_SOCKET"]
        self.uid=int(os.environ["ROMAX_CLAMD_UID"])
    def bridge(self,path=None):
        return SyntheticQueueBridge(self.control,self.storage,[hashlib.sha256(self.data).hexdigest()],
                                    path or self.path,self.uid,self.images)
    def test_claim_storage_scan_isolated_finish_and_safe_terminal_replay(self):
        self.control.lose_first=True
        result=self.bridge().execute(self.scope)
        self.assertIn(result["status"],("succeeded","partial"))
        self.assertEqual(self.storage.reads,1)
        self.assertEqual(len(self.control.finishes),2)
        self.assertEqual(self.control.finishes[0],self.control.finishes[1])
    def test_wrong_scope_path_never_reads_storage(self):
        self.control.claimed["source"]["path"]="quarantine/wrong"
        with self.assertRaises(Failure): self.bridge().execute(self.scope)
        self.assertEqual(self.storage.reads,0)
        self.assertEqual(self.control.finishes,[])
    def test_scanner_outage_returns_retry_without_results(self):
        result=self.bridge("/nonexistent/romax-clamd.sock").execute(self.scope)
        self.assertEqual(result["status"],"retry")
        payload=self.control.finishes[0][2]
        self.assertEqual(payload["reason"],"worker_error")
        self.assertEqual(payload["evidence"],[])
        self.assertEqual(payload["candidates"],[])
    def test_retry_result_replays_same_lease_and_payload_after_lost_response(self):
        self.control.lose_first=True
        result=self.bridge("/nonexistent/romax-clamd.sock").execute(self.scope)
        self.assertEqual(result["status"],"retry")
        self.assertEqual(len(self.control.finishes),2)
        self.assertEqual(self.control.finishes[0],self.control.finishes[1])

if __name__=="__main__": unittest.main()
