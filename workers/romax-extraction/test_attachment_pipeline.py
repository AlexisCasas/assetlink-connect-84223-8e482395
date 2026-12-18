"""The single route with in-memory ports. Database rules are tested with a real database."""
import functools
import json
import os
import unittest

from attachment_pipeline import PROFILES, Refused
from broker import Failure
from clamav_guard import ScanFailure, scan
from pipeline_fixtures import Ports, clean_scan, signed
from secure_pipeline import TXT, container_runner
import text_reader

TEXT = b"Objeto: Servicio ficticio\nAlcance: Revision sintetica\n"


class Reader:
    def __init__(self, during=None):
        self.calls, self.during = 0, during

    def __call__(self, mime, data):
        self.calls += 1
        if self.during:
            self.during()
        return json.dumps(text_reader.extract(data, mime)).encode()


class RouteTests(unittest.TestCase):
    def assert_nothing_stored(self, ports, outcome):
        self.assertIs(outcome["stored"], False, outcome)
        for result in ports.saved:
            self.assertEqual((result["evidence"], result["candidates"]), ([], []))

    def test_clean_unchanged_file_completes(self):
        ports, run = Ports(TEXT, TXT), Reader()
        outcome = ports.run_route(run)
        self.assertEqual(outcome, {"status": "succeeded", "reason": None, "stored": True})
        self.assertEqual(ports.calls, ["record:clean", "claim"])
        self.assertEqual((run.calls, ports.reads), (1, 3), "scan, read and save each re-read the object")
        self.assertTrue(ports.saved[0]["evidence"])

    def test_disabled_or_unapproved_bytes_are_never_read(self):
        for override in ({"enabled": False}, {"allowed_hashes": frozenset()}):
            ports = Ports(TEXT, TXT)
            with self.assertRaises(Failure):
                ports.run_route(Reader(), **override)
            self.assertEqual((ports.reads, ports.calls), (0, []))

    def test_no_receipt_without_a_usable_scanner(self):
        def down(data, digest):
            raise ScanFailure("scanner_unavailable")
        for scanner in (down, lambda d, h: None, lambda d, h: {"verdict": "clean", "sha256": h},
                        lambda d, h: dict(clean_scan(d, "0" * 64))):
            ports, run = Ports(TEXT, TXT), Reader()
            self.assert_nothing_stored(ports, ports.run_route(run, scan=scanner))
            self.assertEqual((run.calls, ports.calls, ports.saved), (0, [], []))

    def test_virus_is_recorded_and_not_read(self):
        def found(data, digest):
            exc = ScanFailure("malware_detected")
            exc.details = {"engine_version": "1.4.0", "database_version": "100", "database_published_at": signed()}
            raise exc
        ports, run = Ports(TEXT, TXT), Reader()
        outcome = ports.run_route(run, scan=found)
        self.assertEqual(outcome["reason"], "malware_detected")
        self.assertEqual((run.calls, ports.calls, ports.saved), (0, ["record:infected"], []))

    def test_file_modified_before_scan(self):
        ports, run = Ports(TEXT, TXT), Reader()
        ports.data = TEXT.replace(b"ficticio", b"alterado")
        self.assert_nothing_stored(ports, ports.run_route(run))
        self.assertEqual((run.calls, ports.calls), (0, []))

    def test_file_modified_between_scan_and_read(self):
        ports, run = Ports(TEXT, TXT), Reader()

        def swap(data, digest):
            ports.data = TEXT.replace(b"ficticio", b"alterado")
            return clean_scan(data, digest)
        outcome = ports.run_route(run, scan=swap)
        self.assertEqual((outcome["status"], outcome["reason"], run.calls), ("failed", "source_changed", 0))
        self.assert_nothing_stored(ports, outcome)

    def test_file_modified_between_read_and_save(self):
        ports = Ports(TEXT, TXT)
        run = Reader(during=lambda: setattr(ports, "data", TEXT.replace(b"ficticio", b"alterado")))
        outcome = ports.run_route(run)
        self.assertEqual((outcome["status"], outcome["reason"]), ("failed", "source_changed"))
        self.assert_nothing_stored(ports, outcome)

    def test_detection_or_revocation_during_reading(self):
        ports = Ports(TEXT, TXT)
        outcome = ports.run_route(Reader(during=lambda: ports.receipts.append(("infected", {}))))
        self.assertEqual((outcome["status"], outcome["reason"]), ("failed", "unsafe_structure"))
        self.assert_nothing_stored(ports, outcome)
        ports = Ports(TEXT, TXT)
        outcome = ports.run_route(Reader(during=lambda: setattr(ports, "revoked", True)))
        self.assertEqual((outcome["status"], outcome["reason"]), ("retry", "worker_error"))
        self.assert_nothing_stored(ports, outcome)

    def test_detection_between_claim_and_read_keeps_the_reader_closed(self):
        ports, run = Ports(TEXT, TXT), Reader()
        claim = ports.claim

        def claim_then_detect(scope):
            answer = claim(scope)
            ports.receipts.append(("infected", {}))
            return answer
        ports.claim = claim_then_detect
        outcome = ports.run_route(run)
        self.assertEqual((outcome["reason"], run.calls), ("unsafe_structure", 0))
        self.assert_nothing_stored(ports, outcome)

    def test_database_refusal_at_save_time(self):
        ports = Ports(TEXT, TXT)
        finish = ports.finish

        def refuse_content(scope, lease, digest, result):
            if result["evidence"]:
                raise Refused("receipt")
            return finish(scope, lease, digest, result)
        ports.finish = refuse_content
        self.assert_nothing_stored(ports, ports.run_route(Reader()))

    def test_another_reader_version_is_refused(self):
        ports, run = Ports(TEXT, TXT), Reader()
        ports.row["parser"] = "txt-restricted-v1"
        with self.assertRaisesRegex(Failure, "source_changed"):
            ports.run_route(run)
        self.assertEqual((run.calls, ports.reads), (0, 0))
        self.assertTrue(all(parser.endswith("-v2") for parser, _ in PROFILES.values()))


class RealScannerRouteTests(unittest.TestCase):
    """Real clamd and real container. Runs only where CI provides both."""

    def setUp(self):
        if not os.environ.get("ROMAX_CLAMD_SOCKET"):
            self.skipTest("no real scanner in this environment")
        self.scan = functools.partial(scan, socket_path=os.environ["ROMAX_CLAMD_SOCKET"],
                                      service_uid=int(os.environ["ROMAX_CLAMD_UID"]))
        self.run_reader = container_runner({TXT: os.environ["ROMAX_QA_TXT_IMAGE_ID"]})

    def test_clean_file_completes_and_eicar_does_not(self):
        ports = Ports(TEXT, TXT)
        self.assertTrue(ports.run_route(self.run_reader, scan=self.scan)["stored"])
        eicar = (b"X5O!P%@AP[4" + b"\\PZX54(P^)7CC)7}$EICAR-STANDARD-"
                 b"ANTIVIRUS-TEST-FILE!$H+H*")
        ports = Ports(eicar, TXT)
        outcome = ports.run_route(self.run_reader, scan=self.scan)
        self.assertEqual((outcome["reason"], ports.calls, ports.saved), ("malware_detected", ["record:infected"], []))


if __name__ == "__main__":
    unittest.main()
