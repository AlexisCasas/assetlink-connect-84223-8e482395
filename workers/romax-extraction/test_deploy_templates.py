"""The server templates match what the services really read. Placeholders only; nothing is started or contacted."""
import os
import re
import shutil
import subprocess
import tempfile
import unittest

import scanner_service
import service_config

HERE = os.path.dirname(os.path.abspath(__file__))
DEPLOY = os.path.join(HERE, "deploy")
WORKFLOW = os.path.join(HERE, "..", "..", ".github", "workflows", "romax-attachment-joint-qa.yml")
SOURCES = {"scanner": ("scanner_service.py",), "worker": ("worker_service.py", "capacity_guard.py"),
           "box": ("box_service.py", "container_cli.py")}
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

    def test_permanent_templates_are_complete_disabled_and_load_once_approved(self):
        for role in ("scanner", "worker"):
            env = env_of(role + ".permanent.env.example")
            self.assertLessEqual(set(env), reads(*SOURCES[role]), role + ": a setting nobody reads")
            needed = NEEDED[role] - {"ROMAX_ALLOWED_HASHES_FILE"} | {"ROMAX_PERMANENT_PROJECT_REF"}
            self.assertEqual(needed - set(env), set(), role + ": a needed setting is missing")
            for key, value in env.items():
                if key.endswith(("PASSWORD", "SIGNING_KEY", "EMAIL")):
                    self.assertTrue(value.startswith("CHANGE-ME"), key)
            with self.assertRaises(service_config.ConfigError):  # as shipped it stays off
                service_config.load(env, role)
            loaded = service_config.load(dict(env, ROMAX_ATTACHMENTS_ENABLED="true"), role)
            self.assertTrue(loaded["permanent"])
        self.assertEqual(env_of("box.env.example")["ROMAX_ATTACHMENTS_ENABLED"], "false")
        self.assertEqual(env_of("box.env.example")["ROMAX_CONTAINER_CLI"], "podman")

    def test_podman_package_keeps_the_build_and_the_service_on_the_same_store(self):
        build, unit, setup = read("build_reader_images.sh"), read("romax-box-podman.service"), read("host_setup_podman.sh")
        for text in ("User=romax-box", "Group=romax-link", "HOME=/var/lib/romax-box", "XDG_RUNTIME_DIR=/run/romax-box-xdg",
                     "CONTAINERS_CONF=/etc/romax/containers.conf"):
            self.assertIn(text, unit)
            self.assertIn(text, build)
        self.assertIn('image_id="sha256:${image_id#sha256:}"', build)  # the form broker.py accepts
        self.assertIn("-o romax-box -g romax-link /var/lib/romax-box", setup)
        self.assertIn("usermod -g romax-link romax-box", setup)  # newuidmap needs the primary group
        self.assertNotRegex(setup, r"systemctl (start|enable --now) romax")

    def test_documented_build_command_is_the_one_that_works(self):
        # Run directly as romax-box the script stops: only its own transient unit creates the runtime folder.
        for name in ("ROMAX_CANARIO_CHECKLIST.md", "ROMAX_LECTURA_AUTOMATICA.md"):
            with open(os.path.join(HERE, "..", "..", "docs", name), encoding="utf8") as handle:
                text = handle.read()
            self.assertIn("sudo bash /opt/romax/workers/romax-extraction/deploy/build_reader_images.sh", text, name)
            self.assertNotRegex(text, r"sudo -u romax-box bash \S*build_reader_images", name)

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
        self.assertIn("After=network-online.target romax-clamd.service\n", scan)
        self.assertIn("Requires=romax-clamd.service\n", scan)
        self.assertNotRegex(scan, r"(?m)^(After|Requires|Wants)=.*clamav-daemon\.service")
        for short in ("scan", "box"):  # the reading service is in romax-link and must reach these sockets
            self.assertIn("Group=romax-link\n", read("romax-%s.service" % short))
        self.assertNotIn("ROMAX_CLAMD_SOCKET", env_of("worker.env.example"))  # the worker refuses to start with it
        clamd = read("romax-clamd.service")
        self.assertIn("User=clamav", clamd)
        self.assertIn("NoNewPrivileges=true", clamd)
        self.assertNotRegex(clamd, r"(?m)^(Requires|Wants|After)=.*clamav-daemon")  # not tied to the distribution's socket activation
        snippet = read("clamd.conf.snippet")
        self.assertIn("EnableVersionCommand yes", snippet)
        self.assertIn("LocalSocketGroup romax-av", snippet)
        setup = read("host_setup.sh")
        self.assertIn("install -d -m 755 -o root -g root /etc/romax", setup)
        self.assertIn("keep /etc/romax/allowed-hashes.txt 644", setup)

    def test_host_setup_creates_no_credentials_and_starts_nothing(self):
        text = read("host_setup.sh")
        self.assertNotRegex(text, r"systemctl (start|enable)|openssl|passwd|docker (run|pull)")

    def test_clamd_snippet_has_the_limits_the_end_to_end_tests_run_with(self):
        with open(WORKFLOW, encoding="utf8") as handle:
            line = next(x for x in handle if "LocalSocketGroup romax-av" in x)
        tested = line.split("printf '", 1)[1].split("'", 1)[0].split("\\n")
        # Paths and process settings differ on a server; everything that decides a verdict must not.
        own = ("DatabaseDirectory", "LocalSocket", "PidFile", "Foreground", "User")
        wanted = [x for x in tested if x and x.split()[0] not in own]
        self.assertIn("AlertEncrypted yes", wanted)
        snippet = read("clamd.conf.snippet").splitlines()
        self.assertEqual([x for x in wanted if x not in snippet], [])
        self.assertIn("Environment=TZ=UTC\n", read("romax-clamd.service"))

    def test_signing_key_placeholder_describes_the_format_the_scanner_reads(self):
        self.assertIn("HEX", env_of("scanner.env.example")["ROMAX_SCANNER_SIGNING_KEY"])
        self.assertIn("openssl rand -hex 32", read("scanner.env.example"))
        self.assertEqual(len(scanner_service.signing_key("ab" * 32)), 32)

    def run_host_setup(self, root, docker=True):
        """The real script against a temporary folder; account commands are replaced, nothing needs root."""
        stubs = os.path.join(root, "bin")
        os.makedirs(stubs, exist_ok=True)
        fake = {"getent": "exit %d" % (0 if docker else 2), "id": "exit 0", "groupadd": "exit 0",
                "useradd": "exit 0", "usermod": "exit 0", "chown": "exit 0"}
        for name, body in fake.items():
            with open(os.path.join(stubs, name), "w") as handle:
                handle.write("#!/bin/sh\n" + body + "\n")
            os.chmod(os.path.join(stubs, name), 0o755)
        script = read("host_setup.sh").replace("/etc/romax", os.path.join(root, "etc")).replace(" -o root -g root", "")
        return subprocess.run([shutil.which("bash")], input=script, text=True, capture_output=True,
                              env={"PATH": stubs + os.pathsep + os.environ["PATH"]})

    def test_host_setup_run_again_keeps_what_was_filled_in(self):
        with tempfile.TemporaryDirectory() as root:
            first = self.run_host_setup(root)
            self.assertEqual(first.returncode, 0, first.stderr)
            names = ("scanner.env", "worker.env", "box.env", "allowed-hashes.txt")
            for name in names:
                with open(os.path.join(root, "etc", name), "w") as handle:
                    handle.write("filled in\n")
            again = self.run_host_setup(root)
            self.assertEqual(again.returncode, 0, again.stderr)
            for name in names:
                path = os.path.join(root, "etc", name)
                with open(path) as handle:
                    self.assertEqual(handle.read(), "filled in\n", name)
                self.assertEqual(os.stat(path).st_mode & 0o777, 0o644 if name.endswith(".txt") else 0o600, name)

    def test_host_setup_stops_before_touching_anything_without_docker(self):
        with tempfile.TemporaryDirectory() as root:
            result = self.run_host_setup(root, docker=False)
            self.assertNotEqual(result.returncode, 0)
            self.assertFalse(os.path.exists(os.path.join(root, "etc")))


if __name__ == "__main__":
    unittest.main()
