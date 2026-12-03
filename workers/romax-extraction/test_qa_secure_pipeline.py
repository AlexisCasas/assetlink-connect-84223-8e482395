"""Actual ClamAV plus Docker; all inputs are synthetic and explicitly allowlisted."""
import hashlib
import os
import unittest
from unittest.mock import patch
from broker import Failure
from clamav_guard import ScanFailure
from qa_secure_pipeline import inspect_fixture


class SecurePipelineTests(unittest.TestCase):
    def setUp(self):
        self.socket = os.environ["ROMAX_CLAMD_SOCKET"]
        self.image = os.environ["ROMAX_QA_TXT_IMAGE_ID"]
        self.uid = int(os.environ["ROMAX_CLAMD_UID"])
        self.good = b"Objeto: Servicio ficticio\nAlcance: Inspeccion sintetica\n"
        self.invalid = b"\x00\x01\x00"
        self.eicar = b"X5O!P%@AP[4" + b"\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*"
        self.allowed = {hashlib.sha256(x).hexdigest() for x in (self.good, self.invalid, self.eicar)}

    def run_fixture(self, data, path=None):
        return inspect_fixture(data, hashlib.sha256(data).hexdigest(), allowed_hashes=self.allowed,
                               socket_path=path or self.socket, service_uid=self.uid, image=self.image)

    def test_real_clean_scan_then_isolated_deep_reader(self):
        result = self.run_fixture(self.good)
        self.assertIn(result["status"], ("succeeded", "partial"))
        self.assertTrue(result["evidence"])

    def test_real_eicar_is_rejected_before_parser(self):
        with patch("qa_secure_pipeline._run_container", side_effect=AssertionError("parser ran")):
            with self.assertRaisesRegex(ScanFailure, "malware_detected"):
                self.run_fixture(self.eicar)

    def test_corrupt_text_rejected_by_isolated_reader(self):
        result = self.run_fixture(self.invalid)
        self.assertEqual(result["status"], "unsupported")
        self.assertFalse(result["candidates"])

    def test_scanner_outage_and_nonfixture_fail_before_parser(self):
        with patch("qa_secure_pipeline._run_container", side_effect=AssertionError("parser ran")):
            with self.assertRaisesRegex(ScanFailure, "scanner_unavailable"):
                self.run_fixture(self.good, "/nonexistent/romax-clamd.sock")
            with self.assertRaises(Failure):
                self.run_fixture(b"unlisted synthetic input")

if __name__ == "__main__":
    unittest.main()
