"""Fail-closed behaviour of the two services. No database, socket or container."""
import base64
import datetime as dt
import hashlib
import json
import subprocess
import tempfile
import unittest
import uuid

import service_config
import scanner_service
import worker_service
from broker import Scope
from clamav_guard import ScanFailure
from service_config import ConfigError, Database, DbRefused, Unavailable

PROD = service_config.PRODUCTION_REFS[0]
TEST = "abcdefghijklmnopqrst"


def env(**changes):
    base = {"ROMAX_ATTACHMENTS_ENABLED": "true", "ROMAX_ENVIRONMENT": "test", "ROMAX_TEST_PROJECT_REF": TEST,
            "ROMAX_DB_HOST": "db.%s.supabase.co" % TEST, "ROMAX_DB_PORT": "5432", "ROMAX_DB_NAME": "postgres",
            "ROMAX_DB_SSLROOTCERT": "/etc/romax/ca.crt", "ROMAX_WORKER_DB_USER": "w",
            "ROMAX_WORKER_DB_PASSWORD": "synthetic", "ROMAX_ALLOWED_HASHES_FILE": "/etc/romax/allowed",
            "ROMAX_STORAGE_URL": "https://%s.supabase.co" % TEST, "ROMAX_STORAGE_KEY": "synthetic"}
    base.update(changes)
    return {k: v for k, v in base.items() if v is not None}


def jwt(ref):
    body = base64.urlsafe_b64encode(json.dumps({"ref": ref}).encode()).decode().rstrip("=")
    return "header.%s.signature" % body


class Guard(unittest.TestCase):
    def rejected(self, **changes):
        with self.assertRaises(ConfigError) as caught:
            settings = service_config.load(env(**changes), "worker")
            service_config.storage_settings(env(**changes), settings["ref"])
        self.assertNotIn("synthetic", str(caught.exception))

    def test_valid_test_environment(self):
        settings = service_config.load(env(), "worker")
        self.assertEqual(settings["db"]["PGSSLMODE"], "verify-full")
        service_config.storage_settings(env(), TEST)
        service_config.load(env(ROMAX_DB_HOST="aws-0-x.pooler.supabase.com", ROMAX_WORKER_DB_USER="w." + TEST), "worker")

    def test_off_by_default_and_incomplete(self):
        for name in ("ROMAX_ATTACHMENTS_ENABLED", "ROMAX_ENVIRONMENT", "ROMAX_TEST_PROJECT_REF", "ROMAX_DB_HOST",
                     "ROMAX_WORKER_DB_PASSWORD", "ROMAX_DB_SSLROOTCERT", "ROMAX_STORAGE_KEY"):
            with self.subTest(name=name):
                self.rejected(**{name: None})

    def test_production_is_refused_everywhere(self):
        for changes in ({"ROMAX_TEST_PROJECT_REF": PROD},
                        {"ROMAX_DB_HOST": "db.%s.supabase.co" % PROD},
                        {"ROMAX_WORKER_DB_USER": "w." + PROD},
                        {"ROMAX_STORAGE_URL": "https://%s.supabase.co" % PROD},
                        {"ROMAX_STORAGE_KEY": jwt(PROD)}):
            with self.subTest(changes=sorted(changes)):
                self.rejected(**changes)

    def test_other_projects_and_disguises(self):
        other = "zyxwvutsrqponmlkjihg"
        for changes in ({"ROMAX_DB_HOST": "db.%s.supabase.co" % other},
                        {"ROMAX_DB_HOST": "database.example.test"},
                        {"ROMAX_DB_HOST": "127.0.0.1"},
                        {"ROMAX_STORAGE_URL": "https://%s.supabase.co.example.test" % TEST},
                        {"ROMAX_STORAGE_URL": "https://user@%s.supabase.co" % TEST},
                        {"ROMAX_STORAGE_KEY": jwt(other)},
                        {"ROMAX_ENVIRONMENT": "production"},
                        {"ROMAX_SCANNER_DB_PASSWORD": "synthetic"}):
            with self.subTest(changes=changes):
                self.rejected(**changes)

    def test_synthetic_list_must_be_readable_and_well_formed(self):
        with self.assertRaises(ConfigError):
            service_config.allowed_hashes("/nonexistent")
        with tempfile.NamedTemporaryFile("w", delete=False) as handle:
            handle.write("not-a-hash\n")
        with self.assertRaises(ConfigError):
            service_config.allowed_hashes(handle.name)


class Connection(unittest.TestCase):
    def database(self, code, out="", role="worker"):
        self.calls = []

        def run(args, **kwargs):
            self.calls.append((args, kwargs))
            return subprocess.CompletedProcess(args, code, out, "message")
        return Database({"db": {"PGPASSWORD": "synthetic"}, "ref": "local", "role": role}, run=run)

    def test_values_and_secrets_stay_out_of_the_command_line(self):
        self.database(0, '{"a":1}').call("f", ("x'; DROP TABLE y; --", "text"), (None, "text"))
        args, kwargs = self.calls[0]
        self.assertNotIn("synthetic", " ".join(args))
        self.assertNotIn("DROP", kwargs["input"] + " ".join(args))
        self.assertNotIn("PGSERVICE", kwargs["env"])

    def test_refusal_and_outage_are_different(self):
        with self.assertRaises(DbRefused):
            self.database(3).call("f")
        with self.assertRaises(Unavailable):
            self.database(2).call("f")

    def test_wrong_identity_or_unmarked_database(self):
        for out in ('{"wanted":false,"unwanted":false,"elevated":false}',
                    '{"wanted":true,"unwanted":true,"elevated":false}',
                    '{"wanted":true,"unwanted":false,"elevated":true}',
                    '{"wanted":true,"unwanted":false,"elevated":false}'):
            with self.subTest(out=out), self.assertRaises(ConfigError):
                self.database(0, out).verify()


class ScannerRequests(unittest.TestCase):
    def setUp(self):
        self.data = b"synthetic"
        self.digest = hashlib.sha256(self.data).hexdigest()
        self.scope = [str(uuid.uuid4()) for _ in range(4)]
        self.recorded = []
        source = {"hash": self.digest, "size": len(self.data),
                  "path": "quarantine/%s/%s/%s/x" % tuple(self.scope[:3])}
        outer = self

        class Fake:
            def call(self, function, *arguments):
                if function == "romax_scan_source":
                    return source
                outer.recorded.append(arguments[5][0])
        self.fake = Fake()

    def ask(self, data=None, allowed=None, scan=None, **header):
        details = {"engine_version": "1", "database_version": "1",
                   "database_published_at": dt.datetime.now(dt.timezone.utc).isoformat()}
        issuer = scanner_service.Issuer(
            self.fake, scan or (lambda d, h: dict(details, verdict="clean", sha256=h)),
            lambda: {self.digest} if allowed is None else allowed)
        request = dict(zip(("org", "opportunity", "document", "job"), self.scope), op="scan")
        request.update(header)
        return issuer.handle(request, self.data if data is None else data)

    def test_records_only_what_it_scanned(self):
        self.assertIn("verdict", self.ask())
        self.assertEqual(self.recorded, ["clean"])

    def test_refuses_other_bytes_unlisted_files_and_other_documents(self):
        for reply in (self.ask(data=b"different"), self.ask(allowed=set()),
                      self.ask(document=str(uuid.uuid4())), self.ask(op="record"), self.ask(org="x")):
            self.assertIn("refused", reply)
        self.assertEqual(self.recorded, [])

    def test_antivirus_failure_certifies_nothing(self):
        def down(data, digest):
            raise ScanFailure("scanner_unavailable")

        def virus(data, digest):
            found = ScanFailure("malware_detected")
            found.details = {"engine_version": "1", "database_version": "1", "database_published_at": "now"}
            raise found
        self.assertIn("unavailable", self.ask(scan=down))
        self.assertEqual(self.recorded, [])
        self.assertIn("malware", self.ask(scan=virus))
        self.assertEqual(self.recorded, ["infected"])


class Dispatching(unittest.TestCase):
    def test_a_job_that_cannot_finish_waits_before_the_next_try(self):
        now = [0]
        item = {k: str(uuid.uuid4()) for k in ("org", "op", "doc", "job")}

        class Queue:
            def pending(self, limit):
                return [item]

        class Issuer:
            def source(self, scope):
                raise worker_service.Refused("scanner_unavailable")

            def scanner_for(self, scope):
                return lambda *a: None
        dispatcher = worker_service.Dispatcher(Queue(), Issuer(), None, lambda *a: None, set, clock=lambda: now[0])
        self.assertEqual(len(dispatcher.once()), 1)
        self.assertEqual(dispatcher.once(), [])
        now[0] = 1000
        self.assertEqual(len(dispatcher.once()), 1)

    def test_only_old_containers_are_removed(self):
        now = dt.datetime(2026, 1, 1, 12, tzinfo=dt.timezone.utc)
        removed = []

        def run(args, **kwargs):
            if args[1] == "ps":
                return subprocess.CompletedProcess(args, 0, "old young", "")
            if args[1] == "inspect":
                stamp = "2026-01-01T11:00:00.5Z" if args[-1] == "old" else "2026-01-01T11:59:30Z"
                return subprocess.CompletedProcess(args, 0, stamp, "")
            removed.append(args[-1])
        worker_service.remove_orphans(run=run, now=now)
        self.assertEqual(removed, ["old"])


if __name__ == "__main__":
    unittest.main()
