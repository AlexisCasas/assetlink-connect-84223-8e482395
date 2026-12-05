"""Synthetic end-to-end test against disposable Supabase, ClamAV and Docker."""
import hashlib
import os
import subprocess
import time
import unittest
from broker import Scope, read_bounded
from qa_queue_bridge import SyntheticQueueBridge
from qa_secure_pipeline import TXT
from qa_supabase_ports import LocalSupabasePorts

class LocalChainTests(unittest.TestCase):
    def test_queue_storage_real_scanner_and_isolated_reader(self):
        scope=Scope("e4e20000-0000-4000-8000-000000000001",
                    "e4e20000-0000-4000-8000-000000000004",
                    "e4e20000-0000-4000-8000-000000000010",os.environ["ROMAX_QA_JOB"])
        digest=os.environ["ROMAX_QA_DIGEST"]
        port=LocalSupabasePorts(scope,os.environ["ROMAX_QA_SERVICE_KEY"])
        bridge=SyntheticQueueBridge(port,port,[digest],os.environ["ROMAX_CLAMD_SOCKET"],
                                    int(os.environ["ROMAX_CLAMD_UID"]),{TXT:os.environ["ROMAX_QA_TXT_IMAGE_ID"]})
        result=bridge.execute(scope)
        self.assertIn(result["status"],("succeeded","partial"))
        self.assertTrue(result.get("run_id"))
        path="/".join(("quarantine",scope.org,scope.opportunity,scope.document,
                       "e4e20000-0000-4000-8000-000000000020"))
        data=read_bounded(port.chunks("romax-request-attachments",path,time.monotonic()+10),1024,digest,time.monotonic()+10)
        self.assertEqual(hashlib.sha256(data).hexdigest(),digest)
        query=("SELECT count(*) FROM romax_extract_private.evidence_blocks e "
               "JOIN romax_extract_private.runs r ON r.id=e.run_id "
               "WHERE r.job_id='"+scope.job+"'::uuid")
        out=subprocess.check_output(["psql","postgresql://postgres:postgres@127.0.0.1:54322/postgres","-qAt","-c",query],text=True,timeout=10)
        self.assertGreater(int(out.strip()),0)

if __name__=="__main__": unittest.main()
