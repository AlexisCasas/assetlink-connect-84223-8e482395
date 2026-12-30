"""Permanent mode and its upkeep. No database, socket or container."""
import collections
import os
import tempfile
import unittest

import health
import service_config
import worker_service
from service_config import ConfigError

PROD = service_config.PRODUCTION_REFS[0]


def env(**changes):
    base = {"ROMAX_ATTACHMENTS_ENABLED": "true", "ROMAX_ENVIRONMENT": "permanent", "ROMAX_PERMANENT_PROJECT_REF": PROD,
            "ROMAX_API_URL": "https://%s.supabase.co" % PROD, "ROMAX_API_ANON_KEY": "synthetic",
            "ROMAX_WORKER_EMAIL": "work@example.test", "ROMAX_WORKER_PASSWORD": "synthetic"}
    base.update(changes)
    return {k: v for k, v in base.items() if v is not None}


class Settings(unittest.TestCase):
    def rejected(self, **changes):
        with self.assertRaises(ConfigError):
            service_config.load(env(**changes), "worker")

    def test_valid_and_needs_no_file_list(self):
        settings = service_config.load(env(), "worker")
        self.assertTrue(settings["permanent"])
        self.assertIsNone(settings["allowed_hashes_file"])
        self.assertIsNone(settings["limit"])

    def test_refusals(self):
        self.rejected(ROMAX_PERMANENT_PROJECT_REF="abcdefghijklmnopqrst")
        self.rejected(ROMAX_PERMANENT_PROJECT_REF=None)
        self.rejected(ROMAX_ALLOWED_HASHES_FILE="/etc/romax/allowed-hashes.txt")
        self.rejected(ROMAX_CONTROLLED_ORGANIZATION="x")
        self.rejected(ROMAX_TEST_PROJECT_REF="abcdefghijklmnopqrst")
        self.rejected(ROMAX_ENVIRONMENT="test", ROMAX_TEST_PROJECT_REF="abcdefghijklmnopqrst")
        self.rejected(ROMAX_STORAGE_KEY="sb_secret_synthetic")
        self.rejected(ROMAX_API_ANON_KEY="sb_secret_synthetic")

    def test_admitted_by_database_still_rejects_anything_but_a_hash(self):
        allowed = service_config.hash_list({"permanent": True})()
        self.assertIn("a" * 64, allowed)
        for value in ("", "a" * 63, "A" * 64, None, 1):
            self.assertNotIn(value, allowed)

    def test_the_synthetic_mode_still_reads_its_file_list_on_every_call(self):
        with tempfile.TemporaryDirectory() as folder:
            path = os.path.join(folder, "hashes")
            with open(path, "w") as out:
                out.write("a" * 64 + "\n")
            allowed = service_config.hash_list({"permanent": False, "allowed_hashes_file": path})
            self.assertIn("a" * 64, allowed())
            self.assertNotIn("b" * 64, allowed())
            with open(path, "w") as out:
                out.write("b" * 64 + "\n")
            self.assertIn("b" * 64, allowed())

    def test_marker_checked_is_the_permanent_one(self):
        class Fake(service_config.Api):
            def __init__(self, answer, permanent):
                class Signed:
                    def sign_in(self):
                        return "t"
                super().__init__(Signed(), PROD, permanent=permanent)
                self.answer, self.asked = answer, []

            def call(self, function, arguments=None, retry=True):
                self.asked.append(function)
                return self.answer

        api = Fake(PROD, True)
        api.verify()
        self.assertEqual(api.asked, ["romax_runtime_permanent_marker"])
        with self.assertRaises(ConfigError):
            Fake(None, True).verify()


class Upkeep(unittest.TestCase):
    def setUp(self):
        self.calls, self.now = [], 0
        outer = self

        class Queue:
            def sweep(self):
                outer.calls.append("sweep")

            def heartbeat(self, detail):
                outer.calls.append(("beat", detail))

        self.guard = collections.namedtuple("G", "held")(False)
        self.dispatcher = worker_service.Dispatcher(Queue(), None, None, None, lambda: ())
        self.dispatcher.guard = self.guard
        self.upkeep = worker_service.Upkeep(self.dispatcher.queue, self.dispatcher,
                                            measure=lambda: {"mem_available_mib": 5000}, clock=lambda: self.now)

    def test_intervals(self):
        for self.now in (0, 5, 31, 61):
            self.upkeep.tick()
        self.assertEqual([c for c in self.calls if c == "sweep"], ["sweep"] * 3)
        beats = [c[1] for c in self.calls if c != "sweep"]
        self.assertEqual(beats, [{"mem_available_mib": 5000, "parked": 0, "guard_blocked": 0}] * 2)

    def test_short_of_capacity_reports_and_queues_nothing(self):
        self.dispatcher.guard = collections.namedtuple("G", "held")(True)
        self.upkeep.tick()
        self.assertEqual(self.calls, [("beat", {"mem_available_mib": 5000, "parked": 0, "guard_blocked": 1})])


class Health(unittest.TestCase):
    def test_unreadable_values_are_left_out(self):
        def broken(_):
            raise OSError

        self.assertEqual(health.measure(read=broken, usage=broken, folder="/nonexistent"), {})

    def test_signature_age(self):
        with tempfile.TemporaryDirectory() as folder:
            path = os.path.join(folder, "daily.cld")
            open(path, "w").close()
            os.utime(path, (1000, 1000))
            self.assertEqual(health.signatures_age_hours(folder, clock=lambda: 1000 + 7200), 2.0)


if __name__ == "__main__":
    unittest.main()
