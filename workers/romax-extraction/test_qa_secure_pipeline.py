"""Real ClamAV and networkless parser containers; fixture-only inputs."""
import hashlib
import os
import unittest
from unittest.mock import patch
from broker import Failure
from clamav_guard import ScanFailure
from qa_secure_pipeline import inspect_fixture, XLSX, DOCX, PDF, TXT
from xlsx_fixtures import workbook
from pdf_fixtures import document as pdf_document
from text_fixtures import document as docx_document


class SecurePipelineTests(unittest.TestCase):
    def setUp(self):
        self.socket = os.environ["ROMAX_CLAMD_SOCKET"]
        self.uid = int(os.environ["ROMAX_CLAMD_UID"])
        self.images = {TXT:os.environ["ROMAX_QA_TXT_IMAGE_ID"],
                       DOCX:os.environ["ROMAX_QA_DOCX_IMAGE_ID"],
                       PDF:os.environ["ROMAX_QA_PDF_IMAGE_ID"],
                       XLSX:os.environ["ROMAX_QA_XLSX_IMAGE_ID"]}
        self.fixtures = {TXT:b"Objeto: Servicio ficticio\nAlcance: Inspeccion sintetica\n",
                         DOCX:docx_document(), PDF:pdf_document(), XLSX:workbook()}
        self.invalid = b"\x00\x01\x00"
        self.eicar = b"X5O!P%@AP[4" + b"\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*"
        self.allowed = {hashlib.sha256(x).hexdigest() for x in
                        (*self.fixtures.values(), self.invalid, self.eicar)}

    def run_fixture(self, data, mime=TXT, path=None):
        return inspect_fixture(data, hashlib.sha256(data).hexdigest(), mime=mime,
                               allowed_hashes=self.allowed, socket_path=path or self.socket,
                               service_uid=self.uid, images=self.images)

    def test_real_clean_scan_then_four_isolated_deep_readers(self):
        for mime,data in self.fixtures.items():
            with self.subTest(mime=mime):
                result = self.run_fixture(data, mime)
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
                self.run_fixture(self.fixtures[TXT], path="/nonexistent/romax-clamd.sock")
            with self.assertRaises(Failure):
                self.run_fixture(b"unlisted synthetic input")
            with self.assertRaises(Failure):
                self.run_fixture(self.fixtures[TXT], mime="image/png")

if __name__ == "__main__":
    unittest.main()
