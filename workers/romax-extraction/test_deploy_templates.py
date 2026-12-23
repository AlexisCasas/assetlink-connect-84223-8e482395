"""The server templates match what the services really read. Placeholders only; nothing is started or contacted."""
import os
import re
import tempfile
import unittest

import service_config

HERE = os.path.dirname(os.path.abspath(__file__))
DEPLOY = os.path.join(HERE, "deploy")
SOURCES = {"scanner": ("scanner_service.py",), "worker": ("worker_service.py",), "box": ("box_service.py",)}
UNITS = {"scan": ("scanner", "scanner_service.py", {"romax-av", "romax-link"}),
         "work": ("worker", "worker_service.py", {"romax-link"}),
         "box": ("box", "box_service.py", {"romax-link", "docker"})}
NEEDED = {"scanner": {"ROMAX_ATTACHMENTS_ENABLED", "ROMAX_ENVIRONMENT", "ROMAX_API_URL", "ROMAX_API_ANON_KEY", "ROMAX_ALLOWED_HASHES_FILE",
                      "ROMAX_SCANNER_EMAIL", "ROMAX_SCANNER_PASSWORD", "ROMAX_SCANNER_SIGNING_KEY", "ROMAX_SCANNER_SOCKET",
                      "ROMAX_CLAMD_SOCKET", "ROMAX_CLAMD_UID", "ROMAX_CLAMD_GID", "ROMAX_WORKER_UID"},
          "worker": {"ROMAX_ATTACHMENTS_ENABLED", "ROMAX_ENVIRONMENT", "ROMAX_API_URL", "ROMAX_API_ANON_KEY", "ROMAX_ALLOWED_HASHES_FILE",
                     "ROMAX_WORKER_EMAIL", "ROMAX_WORKER_PASSWORD", "ROMAX_READER_EMAIL", "ROMAX_READER_PASSWORD", "ROMAX_SCANNER_SOCKET",
                     "ROMAX_BOX_SOCKET", "ROMAX_SCANNER_UID", "ROMAX_BOX_UID"},
          "box": {"ROMAX_ATTACHMENTS_ENABLED", "ROMAX_BOX_SOCKET", "ROMAX_WORKER_UID", "ROMAX_READER_IMAGE_TXT", "ROMAX_READER_IMAGE_DOCX",
                  "ROMAX_READER_IMAGE_PDF", "ROMAX_READER_IMAGE_XLSX"}}


def read(name):
    with open(os.path.join(DEPLOY, name), encoding="utf8") as handle:
        return handle.read()


def env_of(name):
    out = {}
    for line in read(name).splitlines():
        if line.strip() and not line.startswith("#"):
            key, _, value = line.partition("=")
            out[key] = value
    return out


def reads(*files):
    text = "".join(open(os.path.join(HERE, f), encoding="utf8").read() for f in files + ("service_config.py",))
    # service_config builds ROMAX_<ROLE>_EMAIL / _PASSWORD from the role name.
    return set(re.findall(r"ROMAX_[A-Z_]+[A-Z]", text)) | {"ROMAX_SCANNER_EMAIL", "ROMAX_WORKER_EMAIL"}


class Templates(unittest.TestCase):
    def test_every_setting_is_read_and_every_needed_one_is_present(self):
        for role, files in SOURCES.items():
            env = env_of(role + ".env.example")
            self.assertLessEqual(set(env), reads(*files), role + ": a setting nobody reads")
            self.assertEqual(NEEDED[role] - set(env), set(), role + ": a needed setting is missing")

    def test_templates_hold_only_placeholders_and_no_production(self):
        for role in SOURCES:
            for key, value in env_of(role + ".env.example").items():
                self.assertNotIn("hplchnsseylngjopgbtl", value)
                if key.endswith(("PASSWORD", "SIGNING_KEY")):
                    self.assertTrue(value.startswith("CHANGE-ME"), key)

    def test_scanner_and_worker_templates_load_in_test_mode_and_refuse_production(self):
        with tempfile.NamedTemporaryFile("w", suffix=".txt", delete=False) as hashes:
            hashes.write("a" * 64 + "\n")
        try:
            for role in ("scanner", "worker"):
                env = env_of(role + ".env.example")
                env["ROMAX_ALLOWED_HASHES_FILE"] = hashes.name
                self.assertEqual(service_config.load(env, role)["role"], role)
                bad = dict(env, ROMAX_TEST_PROJECT_REF="hplchnsseylngjopgbtl", ROMAX_API_URL="https://hplchnsseylngjopgbtl.supabase.co")
                with self.assertRaises(service_config.ConfigError):
                    service_config.load(bad, role)
                with self.assertRaises(service_config.ConfigError):  # controlled settings never ride along in a test file
                    service_config.load(dict(env, ROMAX_CONTROLLED_ATTACHMENT="x"), role)
                with self.assertRaises(service_config.ConfigError):  # administrator key
                    service_config.load(dict(env, ROMAX_API_ANON_KEY="sb_secret_x"), role)
        finally:
            os.unlink(hashes.name)

    def test_units_use_their_own_user_files_and_groups(self):
        for short, (role, script, groups) in UNITS.items():
            unit = read("romax-%s.service" % short)
            self.assertIn("User=romax-%s\n" % short, unit)
            self.assertIn("EnvironmentFile=/etc/romax/%s.env\n" % role, unit)
            self.assertIn(script, unit)
            self.assertEqual(set(re.search(r"SupplementaryGroups=(.*)", unit).group(1).split()), groups)
            self.assertIn("RestartPreventExitStatus=78", unit)
            self.assertIn("NoNewPrivileges=true", unit)
            self.assertNotRegex(unit, r"(?i)password|secret|token")
            self.assertTrue(os.path.exists(os.path.join(HERE, script)))

    def test_rehearsal_defects_stay_fixed(self):
        # Found in the controlled rehearsal of 2026-12-22.
        for short in ("scan", "work", "box"):
            unit = read("romax-%s.service" % short)
            self.assertNotRegex(unit, r"python3 -I ", "-I implies -P since Python 3.11 and hides the service's own modules")
            self.assertIn("python3 -E -s -B ", unit)
        scan = read("romax-scan.service")
        self.assertIn("After=network-online.target romax-clamd.service\\n", scan)
        self.assertIn("Requires=romax-clamd.service\\n", scan)
        self.assertNotRegex(scan, r"(?m)^(After|Requires|Wants)=.*clamav-daemon\\.service")
        for short in ("scan", "box"):  # the reading service is in romax-link and must reach these sockets
            self.assertIn("Group=romax-link\n", read("romax-%s.service" % short))
        self.assertNotIn("ROMAX_CLAMD_SOCKET", env_of("worker.env.example"))  # the worker refuses to start with it
        clamd = read("romax-clamd.service")
        self.assertIn("User=clamav", clamd)
        self.assertNotRegex(clamd, r"(?m)^(Requires|Wants|After)=.*clamav-daemon")  # not tied to the distribution's socket activation
        snippet = read("clamd.conf.snippet")
        self.assertIn("EnableVersionCommand yes", snippet)
        self.assertIn("LocalSocketGroup romax-av", snippet)
        setup = read("host_setup.sh")
        self.assertIn("install -d -m 755 -o root -g root /etc/romax", setup)
        self.assertIn("-m 644 -o root -g root /dev/null /etc/romax/allowed-hashes.txt", setup)

    def test_host_setup_creates_no_credentials_and_starts_nothing(self):
        text = read("host_setup.sh")
        self.assertNotRegex(text, r"systemctl (start|enable)|openssl|passwd|docker (run|pull)")


if __name__ == "__main__":
    unittest.main()
