"""Actual disposable Supabase database and Storage, with synthetic bytes only."""
import hashlib
import os
import time
import unittest
from broker import Scope, read_bounded
from qa_supabase_ports import LocalSupabasePorts, TransportFailure

class LocalSupabaseTests(unittest.TestCase):
    def test_claim_quarantine_and_retry_replay(self):
        scope=Scope("e4e20000-0000-4000-8000-000000000001",
                    "e4e20000-0000-4000-8000-000000000004",
                    "e4e20000-0000-4000-8000-000000000010",os.environ["ROMAX_QA_JOB"])
        client=LocalSupabasePorts(scope,os.environ["ROMAX_QA_SERVICE_KEY"])
        claim=client.claim(scope)
        self.assertEqual(claim["status"],"running")
        source=claim["source"]
        data=read_bounded(client.chunks("romax-request-attachments",source["path"],time.monotonic()+10),
                          source["size"],source["hash"],time.monotonic()+10)
        self.assertEqual(len(data),1024)
        self.assertEqual(hashlib.sha256(data).hexdigest(),os.environ["ROMAX_QA_DIGEST"])
        with self.assertRaises(TransportFailure):
            list(client.chunks("romax-request-attachments","quarantine/foreign",time.monotonic()+10))
        result={"status":"retry","reason":"timeout","evidence":[],"candidates":[]}
        first=client.finish(scope,claim["lease"],source["hash"],result)
        self.assertEqual(first["status"],"queued")
        replay=client.finish(scope,claim["lease"],source["hash"],result)
        self.assertEqual(replay["unchanged"],True)
        second=client.claim(scope)
        self.assertNotEqual(second["lease"],claim["lease"])
        late=client.finish(scope,claim["lease"],source["hash"],result)
        self.assertEqual(late["unchanged"],True)
        self.assertEqual(client.finish(scope,second["lease"],source["hash"],
              {"status":"failed","reason":"worker_error","evidence":[],"candidates":[]})["status"],"failed")

if __name__=="__main__": unittest.main()
