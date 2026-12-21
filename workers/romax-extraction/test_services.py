"""Fail-closed behaviour of the two services. No database, socket or container."""
import base64
import datetime as dt
import hashlib
import io
import json
import subprocess
import tempfile
import time
import unittest
import urllib.error
import uuid

import service_config
import scanner_service
import worker_service
from broker import Scope
from clamav_guard import ScanFailure
from service_config import Api, ConfigError, DbRefused, Session, Unavailable

PROD = service_config.PRODUCTION_REFS[0]
TEST = "abcdefghijklmnopqrst"
KEY = bytes(range(32))


def env(**changes):
    base = {"ROMAX_ATTACHMENTS_ENABLED": "true", "ROMAX_ENVIRONMENT": "test", "ROMAX_TEST_PROJECT_REF": TEST,
            "ROMAX_API_URL": "https://%s.supabase.co" % TEST, "ROMAX_API_ANON_KEY": "synthetic",
            "ROMAX_WORKER_EMAIL": "work@example.test", "ROMAX_WORKER_PASSWORD": "synthetic",
            "ROMAX_ALLOWED_HASHES_FILE": "/etc/romax/allowed"}
    base.update(changes)
    return {k: v for k, v in base.items() if v is not None}


def jwt(ref, role="anon"):
    body = base64.urlsafe_b64encode(json.dumps({"ref": ref, "role": role}).encode()).decode().rstrip("=")
    return "header.%s.signature" % body


class Guard(unittest.TestCase):
    def rejected(self, **changes):
        with self.assertRaises(ConfigError) as caught:
            service_config.load(env(**changes), "worker")
        self.assertNotIn("synthetic", str(caught.exception))

    def test_valid_test_environment(self):
        self.assertEqual(service_config.load(env(), "worker")["url"], "https://%s.supabase.co" % TEST)

    def test_off_by_default_and_incomplete(self):
        for name in ("ROMAX_ATTACHMENTS_ENABLED", "ROMAX_ENVIRONMENT", "ROMAX_TEST_PROJECT_REF", "ROMAX_API_URL",
                     "ROMAX_API_ANON_KEY", "ROMAX_WORKER_EMAIL", "ROMAX_WORKER_PASSWORD"):
            with self.subTest(name=name):
                self.rejected(**{name: None})

    def test_production_is_refused_everywhere(self):
        for changes in ({"ROMAX_TEST_PROJECT_REF": PROD},
                        {"ROMAX_API_URL": "https://%s.supabase.co" % PROD},
                        {"ROMAX_WORKER_EMAIL": PROD + "@example.test"},
                        {"ROMAX_API_ANON_KEY": jwt(PROD)}):
            with self.subTest(changes=sorted(changes)):
                self.rejected(**changes)

    def test_other_projects_credentials_and_disguises(self):
        other = "zyxwvutsrqponmlkjihg"
        for changes in ({"ROMAX_API_URL": "https://%s.supabase.co" % other},
                        {"ROMAX_API_URL": "https://%s.supabase.co.example.test" % TEST},
                        {"ROMAX_API_URL": "https://user@%s.supabase.co" % TEST},
                        {"ROMAX_API_URL": "http://127.0.0.1:54321"},
                        {"ROMAX_API_ANON_KEY": jwt(other)},
                        {"ROMAX_API_ANON_KEY": jwt(TEST, "service_role")},
                        {"ROMAX_API_ANON_KEY": "sb_secret_synthetic"},
                        {"ROMAX_STORAGE_KEY": "synthetic"},
                        {"ROMAX_DB_HOST": "db.%s.supabase.co" % TEST},
                        {"ROMAX_WORKER_DB_PASSWORD": "synthetic"},
                        {"ROMAX_SCANNER_PASSWORD": "synthetic"},
                        {"ROMAX_SCANNER_SIGNING_KEY": "synthetic"},
                        {"ROMAX_ENVIRONMENT": "production"}):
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
    def api(self, *answers, role="romax_work_api"):
        """answers: (status, body) for each function call; sign-in always succeeds."""
        self.requests = []
        queue = list(answers)
        signed = {"access_token": jwt(TEST, "romax_work_api"), "expires_in": 3600}

        class Opener:
            def open(opener, request, timeout):
                self.requests.append(request)
                status, body = (200, signed) if "/auth/" in request.full_url else queue.pop(0)
                raw = io.BytesIO(json.dumps(body).encode())
                if status != 200:
                    raise urllib.error.HTTPError(request.full_url, status, "", {}, raw)
                return raw
        session = Session("http://127.0.0.1:1", "public", "a@example.test", "synthetic", role)
        session.opener = Opener()
        return Api(session, "local")

    def test_calls_carry_the_signed_in_identity(self):
        self.assertEqual(self.api((200, {"a": 1})).call("f", {"p": "x"}), {"a": 1})
        self.assertNotIn("synthetic", str(self.requests[-1].headers))

    def test_refusal_and_outage_are_different(self):
        with self.assertRaises(DbRefused):
            self.api((403, {"code": "42501", "message": "Access denied"})).call("f")
        for status, body in ((503, {"code": "PGRST000"}), (500, {"code": "57014"}), (502, "gateway")):
            with self.subTest(status=status), self.assertRaises(Unavailable):
                self.api((status, body)).call("f")

    def test_an_expired_token_is_renewed_once(self):
        self.assertEqual(self.api((401, {"code": "PGRST301"}), (200, 1)).call("f"), 1)
        self.assertEqual(sum("/auth/" in r.full_url for r in self.requests), 2)

    def test_wrong_identity_or_unmarked_database(self):
        with self.assertRaises(ConfigError):
            self.api(role="romax_scan_api").verify()
        with self.assertRaises(ConfigError):
            self.api((200, None)).verify()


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
            def call(self, function, arguments):
                if function == "romax_svc_source":
                    return source
                outer.assertEqual(arguments["p_signature"], scanner_service.signature(KEY, arguments))
                outer.recorded.append(arguments["p_verdict"])
        self.fake = Fake()

    def ask(self, data=None, allowed=None, scan=None, **header):
        details = {"engine_version": "1", "database_version": "1",
                   "database_published_at": dt.datetime.now(dt.timezone.utc).isoformat()}
        issuer = scanner_service.Issuer(
            self.fake, scan or (lambda d, h: dict(details, verdict="clean", sha256=h)),
            lambda: {self.digest} if allowed is None else allowed, KEY)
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

    def test_signature_covers_every_field_and_needs_the_key(self):
        receipt = {name: "x" for name in ("p_org", "p_op", "p_doc", "p_hash", "p_size", "p_verdict", "p_engine",
                                          "p_database", "p_database_published")}
        signed = scanner_service.signature(KEY, receipt)
        for name in receipt:
            self.assertNotEqual(scanner_service.signature(KEY, dict(receipt, **{name: "y"})), signed, name)
        self.assertNotEqual(scanner_service.signature(bytes(32), receipt), signed)
        for bad in ("", "a" * 63, "g" * 64, "A" * 64):
            with self.assertRaises(ConfigError):
                scanner_service.signing_key(bad)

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


class ControlledRun(unittest.TestCase):
    """Production is accepted only for one organization, one document, one hash and at most 72 hours."""
    HOUR = 3600
    ORG, DOC = str(uuid.uuid4()), str(uuid.uuid4())

    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.dir.cleanup)
        self.listed = self.dir.name + "/allowed"
        with open(self.listed, "w") as handle:
            handle.write(hashlib.sha256(b"synthetic").hexdigest() + "\n")

    def controlled(self, **changes):
        base = {"ROMAX_ATTACHMENTS_ENABLED": "true", "ROMAX_ENVIRONMENT": "controlled",
                "ROMAX_CONTROLLED_PROJECT_REF": PROD, "ROMAX_CONTROLLED_ORGANIZATION": self.ORG,
                "ROMAX_CONTROLLED_ATTACHMENT": self.DOC,
                "ROMAX_CONTROLLED_UNTIL_EPOCH": str(time.time() + 2 * self.HOUR),
                "ROMAX_API_URL": "https://%s.supabase.co" % PROD, "ROMAX_API_ANON_KEY": "synthetic",
                "ROMAX_WORKER_EMAIL": "work@example.test", "ROMAX_WORKER_PASSWORD": "synthetic",
                "ROMAX_ALLOWED_HASHES_FILE": self.listed}
        base.update(changes)
        return {k: v for k, v in base.items() if v is not None}

    def rejected(self, **changes):
        with self.assertRaises(ConfigError) as caught:
            service_config.load(self.controlled(**changes), "worker")
        self.assertNotIn("synthetic", str(caught.exception))

    def test_a_complete_controlled_environment_loads_with_its_limit(self):
        settings = service_config.load(self.controlled(), "worker")
        self.assertTrue(settings["limit"].allows(self.ORG, self.DOC))

    def test_the_limit_is_one_organization_and_one_document_and_expires(self):
        limit = service_config.load(self.controlled(), "worker")["limit"]
        self.assertFalse(limit.allows(str(uuid.uuid4()), self.DOC))      # another organization
        self.assertFalse(limit.allows(self.ORG, str(uuid.uuid4())))      # another document
        self.assertFalse(limit.allows(self.DOC, self.ORG))               # swapped
        limit.clock = lambda: limit.until + 1
        self.assertFalse(limit.allows(self.ORG, self.DOC))               # window over

    def test_every_setting_is_required(self):
        for name in ("ROMAX_CONTROLLED_PROJECT_REF", "ROMAX_CONTROLLED_ORGANIZATION", "ROMAX_CONTROLLED_ATTACHMENT",
                     "ROMAX_CONTROLLED_UNTIL_EPOCH", "ROMAX_ALLOWED_HASHES_FILE"):
            with self.subTest(name=name):
                self.rejected(**{name: None})

    def test_bad_windows_projects_identifiers_and_lists_are_refused(self):
        for changes in ({"ROMAX_CONTROLLED_UNTIL_EPOCH": str(time.time() - 10)},
                        {"ROMAX_CONTROLLED_UNTIL_EPOCH": str(time.time() + 73 * self.HOUR)},
                        {"ROMAX_CONTROLLED_UNTIL_EPOCH": "tomorrow"},
                        {"ROMAX_CONTROLLED_PROJECT_REF": TEST, "ROMAX_API_URL": "https://%s.supabase.co" % TEST},
                        {"ROMAX_CONTROLLED_ORGANIZATION": "*"},
                        {"ROMAX_CONTROLLED_ATTACHMENT": "all"},
                        {"ROMAX_API_URL": "https://%s.supabase.co" % TEST},
                        {"ROMAX_API_ANON_KEY": jwt(PROD, "service_role")},
                        {"ROMAX_API_ANON_KEY": "sb_secret_synthetic"}):
            with self.subTest(changes=sorted(changes)):
                self.rejected(**changes)

    def test_exactly_one_file_hash(self):
        for lines in ("", hashlib.sha256(b"a").hexdigest() + "\n" + hashlib.sha256(b"b").hexdigest() + "\n"):
            with open(self.listed, "w") as handle:
                handle.write(lines)
            with self.subTest(lines=len(lines)):
                self.rejected()

    def test_the_test_mode_still_refuses_production_and_controlled_settings(self):
        with self.assertRaises(ConfigError):
            service_config.load(env(ROMAX_CONTROLLED_ORGANIZATION=self.ORG), "worker")
        with self.assertRaises(ConfigError):
            service_config.load(env(ROMAX_TEST_PROJECT_REF=PROD), "worker")

    def test_the_reader_service_never_opens_a_job_outside_the_limit(self):
        limit = service_config.Controlled(self.ORG, self.DOC, time.time() + self.HOUR)
        opened, alerts = [], []
        mine = {"org": self.ORG, "op": str(uuid.uuid4()), "doc": self.DOC, "job": str(uuid.uuid4())}
        foreign = [dict(mine, job=str(uuid.uuid4()), org=str(uuid.uuid4())),
                   dict(mine, job=str(uuid.uuid4()), doc=str(uuid.uuid4()))]

        class Queue:
            def pending(self, size):
                return foreign + [mine]

            def close_read(self, scope):
                pass

        class Issuer:
            def source(self, scope):
                opened.append(scope.job)
                raise worker_service.Refused("scanner_unavailable")

            def scanner_for(self, scope):
                return lambda *a: None
        dispatcher = worker_service.Dispatcher(Queue(), Issuer(), None, lambda *a: None, set, alert=alerts.append,
                                               controlled=limit)
        dispatcher.once()
        dispatcher.once()
        self.assertEqual(set(opened), {mine["job"]})
        self.assertEqual(sorted(a["job"] for a in alerts if a["alert"] == "job_out_of_scope"),
                         sorted(f["job"] for f in foreign))  # said once each, never opened
        outcome = dispatcher.handle(worker_service.Scope(str(uuid.uuid4()), mine["op"], self.DOC, mine["job"]))
        self.assertEqual(outcome["reason"], "out_of_scope")

    def test_the_scanner_refuses_other_documents_before_touching_the_database(self):
        called = []

        class Database:
            def call(self, *a):
                called.append(a)
        issuer = scanner_service.Issuer(Database(), lambda d, h: None, set, KEY,
                                        controlled=service_config.Controlled(self.ORG, self.DOC, time.time() + 60))
        header = {"op": "source", "org": str(uuid.uuid4()), "opportunity": str(uuid.uuid4()),
                  "document": self.DOC, "job": str(uuid.uuid4())}
        self.assertEqual(issuer.handle(header, b""), {"refused": "request"})
        self.assertEqual(issuer.handle(dict(header, org=self.ORG, document=str(uuid.uuid4())), b""), {"refused": "request"})
        self.assertEqual(called, [])


class Dispatching(unittest.TestCase):
    def test_a_job_that_cannot_finish_waits_and_closes_its_file(self):
        now, closed = [0], []
        item = {k: str(uuid.uuid4()) for k in ("org", "op", "doc", "job")}

        class Queue:
            def pending(self, limit):
                return [item]

            def close_read(self, scope):
                closed.append(scope.job)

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
        self.assertEqual(closed, [item["job"]] * 2)

    def _dispatcher(self, refusal, limit=3):
        now, alerts = [0], []
        item = {k: str(uuid.uuid4()) for k in ("org", "op", "doc", "job")}

        class Queue:
            def pending(self, size):
                return [item]

            def close_read(self, scope):
                pass

        class Issuer:
            def source(self, scope):
                raise worker_service.Refused(refusal)

            def scanner_for(self, scope):
                return lambda *a: None
        dispatcher = worker_service.Dispatcher(Queue(), Issuer(), None, lambda *a: None, set,
                                               clock=lambda: now[0], alert=alerts.append, limit=limit)
        return dispatcher, now, alerts, item["job"]

    def test_retries_are_limited_then_the_job_is_parked_with_one_alert(self):
        dispatcher, now, alerts, job = self._dispatcher("scanner_unavailable")
        for _ in range(6):
            dispatcher.once()
            now[0] += 100000
        self.assertEqual(sum(1 for a in alerts if a["alert"] == "job_parked"), 1)
        self.assertIn(job, dispatcher.parked)
        self.assertEqual(dispatcher.waiting[job][0], 3)  # nothing was tried after parking

    def test_a_busy_slot_is_not_a_failure(self):
        dispatcher, now, alerts, job = self._dispatcher("busy")
        for _ in range(10):
            dispatcher.once()
            now[0] += 10
        self.assertEqual(dispatcher.parked, set())
        self.assertEqual(alerts, [])

    def test_alerts_carry_identifiers_only(self):
        dispatcher, now, alerts, job = self._dispatcher("scanner_unavailable")
        dispatcher.once()
        text = str(alerts)
        self.assertIn(job, text)
        self.assertFalse({"name", "path", "filename", "content"} & {k for a in alerts for k in a})


if __name__ == "__main__":
    unittest.main()
