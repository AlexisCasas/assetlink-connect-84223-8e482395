"""Integration tests against a real ClamAV daemon and official signatures."""
import datetime as dt
import hashlib
import os
import unittest
from clamav_guard import ScanFailure, scan

class RealClamAVTests(unittest.TestCase):
    def setUp(self):
        self.path = os.environ["ROMAX_CLAMD_SOCKET"]
        self.uid = int(os.environ["ROMAX_CLAMD_UID"])

    def run_scan(self, data, **kw):
        return scan(data, hashlib.sha256(data).hexdigest(), socket_path=self.path,
                    service_uid=self.uid, **kw)

    def test_real_engine_clean_and_digest_bound(self):
        data = b"synthetic benign content for scanning"
        result = self.run_scan(data)
        self.assertEqual(result["verdict"], "clean")
        self.assertEqual(result["sha256"], hashlib.sha256(data).hexdigest())
        with self.assertRaisesRegex(ScanFailure, "source_changed"):
            scan(data, "0" * 64, socket_path=self.path, service_uid=self.uid)

    def test_eicar_detected_by_official_database(self):
        data = b"X5O!P%@AP[4" + b"\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*"
        self.assertEqual(len(data), 68)
        with self.assertRaisesRegex(ScanFailure, "malware_detected"):
            self.run_scan(data)

    def test_stale_and_unavailable_fail_closed(self):
        with self.assertRaisesRegex(ScanFailure, "scanner_stale"):
            self.run_scan(b"synthetic", now=dt.datetime.now(dt.timezone.utc)+dt.timedelta(days=7))
        with self.assertRaisesRegex(ScanFailure, "scanner_unavailable"):
            scan(b"synthetic", hashlib.sha256(b"synthetic").hexdigest(),
                 socket_path="/nonexistent/romax-clamd.sock", service_uid=self.uid)

if __name__ == "__main__":
    unittest.main()
