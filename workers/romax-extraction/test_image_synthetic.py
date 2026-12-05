"""Synthetic-only checks of the proposed VCR image (not production readiness)."""
import datetime as dt
import hashlib
import os
import unittest
from clamav_guard import scan,ScanFailure
import xlsx_reader,xlsx_fixtures,pdf_reader,pdf_fixtures,text_reader,text_fixtures

class ImageFixtureTests(unittest.TestCase):
    def setUp(self):
        self.socket=os.environ["ROMAX_CLAMD_SOCKET"]
        self.uid=int(os.environ["ROMAX_CLAMD_UID"])
    def check_scan(self,data,**kw):
        return scan(data,hashlib.sha256(data).hexdigest(),socket_path=self.socket,service_uid=self.uid,**kw)
    def test_four_synthetic_formats(self):
        fixtures=[
          (xlsx_fixtures.workbook(),xlsx_reader.extract),
          (pdf_fixtures.document(),pdf_reader.extract),
          (text_fixtures.document(),lambda x:text_reader.extract(x,text_reader.DOCX)),
          (b"Objeto: Servicio ficticio\nAlcance: revision sintetica\n",lambda x:text_reader.extract(x,text_reader.TXT))]
        for data,reader in fixtures:
            with self.subTest(size=len(data)):
                self.assertEqual(self.check_scan(data)["verdict"],"clean")
                out=reader(data)
                self.assertIn(out["status"],("succeeded","partial"))
                self.assertTrue(out["evidence"])
    def test_malware_stale_and_offline_scanner_fail_closed(self):
        sample=b"X5O!P%@AP[4"+b"\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*"
        with self.assertRaisesRegex(ScanFailure,"malware_detected"):self.check_scan(sample)
        with self.assertRaisesRegex(ScanFailure,"scanner_stale"):self.check_scan(b"synthetic",now=dt.datetime.now(dt.timezone.utc)+dt.timedelta(days=7))
        with self.assertRaises(ScanFailure):
            scan(b"synthetic",hashlib.sha256(b"synthetic").hexdigest(),socket_path="/nonexistent/clamd.sock",service_uid=self.uid)
    def test_corrupt_formats_do_not_produce_candidates(self):
        for reader in [xlsx_reader.extract,pdf_reader.extract,lambda x:text_reader.extract(x,text_reader.DOCX),lambda x:text_reader.extract(x,text_reader.TXT)]:
            out=reader(b"\x00\x01\x00")
            self.assertEqual(out["status"],"unsupported")
            self.assertFalse(out["candidates"])
