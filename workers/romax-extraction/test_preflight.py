"""The preflight prints only fixed words: no secret, value or message ever reaches its output. Fake connection, no network."""
import io
import unittest

import preflight
import service_config
from service_config import ConfigError, DbRefused, Unavailable

TEST = "abcdefghijklmnopqrst"
SECRET = "SYNTHETIC-PASSWORD-DO-NOT-PRINT"


def env(**changes):
    base = {"ROMAX_ATTACHMENTS_ENABLED": "true", "ROMAX_ENVIRONMENT": "test", "ROMAX_TEST_PROJECT_REF": TEST,
            "ROMAX_API_URL": "https://%s.supabase.co" % TEST, "ROMAX_API_ANON_KEY": "synthetic-public-key",
            "ROMAX_WORKER_EMAIL": "work@example.test", "ROMAX_WORKER_PASSWORD": SECRET,
            "ROMAX_READER_EMAIL": "read@example.test", "ROMAX_READER_PASSWORD": SECRET,
            "ROMAX_ALLOWED_HASHES_FILE": "/nonexistent/hashes"}
    base.update(changes)
    return {k: v for k, v in base.items() if v is not None}


class Api:
    def __init__(self, error=None):
        self.error = error

    def verify(self):
        if self.error:
            raise self.error


class Session:
    error = None

    def __init__(self, *args):
        pass

    def sign_in(self):
        if Session.error:
            raise Session.error


def run(role, e, error=None, session_error=None):
    Session.error = session_error
    return preflight.run_checks(role, e, connect=lambda s: Api(error), session_class=Session)


class Preflight(unittest.TestCase):
    def setUp(self):
        import tempfile
        self.hashes = tempfile.NamedTemporaryFile("w", suffix=".txt", delete=False)
        self.hashes.write("a" * 64 + "\n")
        self.hashes.close()
        self.addCleanup(lambda: __import__("os").unlink(self.hashes.name))

    def good(self, **changes):
        return env(ROMAX_ALLOWED_HASHES_FILE=self.hashes.name, **changes)

    def test_everything_passes(self):
        results = run("worker", self.good())
        self.assertEqual([k for _, k in results], [None, None, None, None])

    def test_each_failure_is_named_by_a_fixed_word(self):
        for error, word in ((Unavailable("secret detail " + SECRET), "unreachable"), (DbRefused("message " + SECRET), "database_refused"),
                            (ConfigError("the user must have the role x"), "settings_refused"), (KeyError(SECRET), "unexpected")):
            results = run("worker", self.good(), error=error)
            self.assertEqual(dict(results)["service account signs in with its own role and the test marker"], word)
            self.assertNotIn(SECRET, preflight.render(results))

    def test_reading_account_failure_is_reported_separately(self):
        results = run("worker", self.good(), session_error=Unavailable("x"))
        self.assertEqual(results[-1], ("reading account signs in with its own role", "unreachable"))

    def test_missing_hash_list(self):
        results = run("worker", env())
        self.assertEqual(dict(results)["hash list readable"], "settings_refused")

    def test_production_and_foreign_secrets_are_refused(self):
        bad = self.good(ROMAX_TEST_PROJECT_REF=service_config.PRODUCTION_REFS[0],
                        ROMAX_API_URL="https://%s.supabase.co" % service_config.PRODUCTION_REFS[0])
        self.assertEqual(run("worker", bad), [("settings accepted (test project only)", "settings_refused")])
        self.assertEqual(run("scanner", self.good(ROMAX_SCANNER_EMAIL="s@example.test", ROMAX_SCANNER_PASSWORD=SECRET,
                                                  ROMAX_SCANNER_SIGNING_KEY="00" * 32)),
                         [("settings accepted (test project only)", "settings_refused")])  # scanner may not hold the worker's secret

    def test_unknown_role(self):
        self.assertEqual(run("box", self.good()), [("role", "settings_refused")])

    def test_output_has_only_fixed_words_and_exit_code_follows(self):
        for e, role in ((self.good(), "worker"), (env(), "worker"), (self.good(ROMAX_WORKER_PASSWORD=None), "worker")):
            out = io.StringIO()
            code = preflight.main([role], e, out)
            text = out.getvalue()
            for forbidden in (SECRET, "example.test", TEST, "synthetic-public-key", "/nonexistent"):
                self.assertNotIn(forbidden, text)
            self.assertEqual(code == 0, "FAIL" not in text)
        out = io.StringIO()
        self.assertEqual(preflight.main([], {}, out), 1)


if __name__ == "__main__":
    unittest.main()
