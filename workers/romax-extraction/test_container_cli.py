"""Docker stays the default; Podman is opt-in; limits are settings and a limit that cannot be enforced stops the launcher.
Fake program runner only: no container, Docker or Podman is started."""
import os
import subprocess
import sys
import unittest

import box_service
import broker
import container_cli
from container_cli import SettingError
from service_config import ConfigError

HERE = os.path.dirname(os.path.abspath(__file__))
IMAGE = "sha256:" + "a" * 64
OLD_DOCKER_COMMAND = ["docker", "create", "--pull=never", "--name", "n", "--label=romax.reader=1", "-i",
                      "--network=none", "--ipc=none", "--read-only", "--user=65532:65532",
                      "--cap-drop=ALL", "--security-opt=no-new-privileges=true",
                      "--memory=256m", "--memory-swap=256m", "--cpus=1", "--pids-limit=32",
                      "--ulimit=nofile=64:64", "--ulimit=core=0:0", "--log-driver=none",
                      "--tmpfs=/tmp:rw,noexec,nosuid,nodev,size=16m,mode=1777", IMAGE]


def fake_run(stdout="", error=None, calls=None):
    def run(cmd, **kwargs):
        if calls is not None:
            calls.append(cmd)
        if error:
            raise error
        return subprocess.CompletedProcess(cmd, 0, stdout=stdout, stderr="")
    return run


class Settings(unittest.TestCase):
    def test_default_is_the_docker_command_the_launcher_always_used(self):
        self.assertEqual(container_cli.settings({}), container_cli.DEFAULT)
        self.assertEqual(broker.docker_command(IMAGE, "n"), OLD_DOCKER_COMMAND)

    def test_podman_changes_the_program_and_nothing_that_isolates(self):
        conf = container_cli.settings({"ROMAX_CONTAINER_CLI": "podman"})
        cmd = broker.docker_command(IMAGE, "n", conf)
        self.assertEqual(cmd[:2], ["podman", "create"])
        self.assertEqual(cmd[2:], OLD_DOCKER_COMMAND[2:])

    def test_limits_are_settings(self):
        conf = container_cli.settings({"ROMAX_READER_MEMORY": "512m", "ROMAX_READER_CPUS": "0.5", "ROMAX_READER_PIDS": "64"})
        cmd = broker.docker_command(IMAGE, "n", conf)
        for flag in ("--memory=512m", "--memory-swap=512m", "--cpus=0.5", "--pids-limit=64"):
            self.assertIn(flag, cmd)
        for flag in ("--memory=256m", "--cpus=1", "--pids-limit=32"):
            self.assertNotIn(flag, cmd)

    def test_cpus_off_omits_only_that_limit(self):
        cmd = broker.docker_command(IMAGE, "n", container_cli.settings({"ROMAX_READER_CPUS": "off"}))
        self.assertFalse([x for x in cmd if x.startswith("--cpus")])
        self.assertIn("--memory=256m", cmd)

    def test_isolation_flags_are_never_configurable(self):
        for conf in (container_cli.DEFAULT, container_cli.settings({"ROMAX_CONTAINER_CLI": "podman", "ROMAX_READER_CPUS": "off"})):
            cmd = broker.docker_command(IMAGE, "n", conf)
            for flag in ("--network=none", "--ipc=none", "--read-only", "--cap-drop=ALL", "--user=65532:65532",
                         "--security-opt=no-new-privileges=true", "--pull=never", "--log-driver=none"):
                self.assertIn(flag, cmd)
            self.assertFalse([x for x in cmd if "privileged" in x or x.startswith("--volume") or x.startswith("-v")])

    def test_bad_values_stop_the_launcher(self):
        for name, value in (("ROMAX_CONTAINER_CLI", "nerdctl"), ("ROMAX_CONTAINER_CLI", "docker; rm -rf /"),
                            ("ROMAX_READER_MEMORY", "256"), ("ROMAX_READER_MEMORY", "256m --privileged"), ("ROMAX_READER_MEMORY", "8m"),
                            ("ROMAX_READER_MEMORY", "8192m"), ("ROMAX_READER_MEMORY", "1g"),
                            ("ROMAX_READER_CPUS", "0"), ("ROMAX_READER_CPUS", "-1"), ("ROMAX_READER_CPUS", "10"), ("ROMAX_READER_CPUS", "1 --privileged"),
                            ("ROMAX_READER_PIDS", "0"), ("ROMAX_READER_PIDS", "4"), ("ROMAX_READER_PIDS", "5000"), ("ROMAX_READER_PIDS", "abc")):
            with self.assertRaises(SettingError, msg=name + "=" + value):
                container_cli.settings({name: value})

    def test_box_refuses_to_build_with_a_bad_setting(self):
        env = {"ROMAX_ATTACHMENTS_ENABLED": "true", "ROMAX_BOX_SOCKET": "/run/x/box.sock", "ROMAX_WORKER_UID": "1",
               "ROMAX_READER_IMAGE_TXT": IMAGE, "ROMAX_READER_IMAGE_DOCX": IMAGE, "ROMAX_READER_IMAGE_PDF": IMAGE,
               "ROMAX_READER_IMAGE_XLSX": IMAGE}
        self.assertEqual(box_service.build(env)[3], container_cli.DEFAULT)
        with self.assertRaises(ConfigError):
            box_service.build(dict(env, ROMAX_READER_MEMORY="lots"))

    def test_the_launcher_still_refuses_credentials(self):
        env = {"ROMAX_ATTACHMENTS_ENABLED": "true", "ROMAX_READER_CPUS": "1", "ROMAX_WORKER_PASSWORD": "x"}
        with self.assertRaises(ConfigError):
            box_service.build(env)


class KeepsThePipelineFreeOfNetworkClients(unittest.TestCase):
    def test_container_cli_does_not_load_the_network_stack(self):
        code = "import sys, container_cli, broker; print('urllib.request' in sys.modules or 'service_config' in sys.modules)"
        out = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, check=True, cwd=HERE)
        self.assertEqual(out.stdout.strip(), "False")


class KeepsThePipelineFreeOfNetworkClients(unittest.TestCase):
    def test_container_cli_does_not_load_the_network_stack(self):
        code = "import sys, container_cli, broker; print('urllib.request' in sys.modules or 'service_config' in sys.modules)"
        out = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, check=True, cwd=HERE)
        self.assertEqual(out.stdout.strip(), "False")


class RunsTheConfiguredProgram(unittest.TestCase):
    def test_leftover_cleanup_uses_the_program_given(self):
        for cli in ("docker", "podman"):
            calls = []
            run = fake_run(stdout="abc\ndef\n", calls=calls)
            self.assertEqual(box_service.remove_leftovers(run, cli), 2)
            self.assertEqual([c[0] for c in calls], [cli, cli])
            self.assertEqual(calls[0][1:3], ["ps", "-aq"])
            self.assertEqual(calls[1][:3], [cli, "rm", "-f"])

    def test_the_default_cleanup_is_docker(self):
        calls = []
        box_service.remove_leftovers(fake_run(calls=calls))
        self.assertEqual(calls[0][0], "docker")


class ControlsMustBeReal(unittest.TestCase):
    PODMAN = container_cli.settings({"ROMAX_CONTAINER_CLI": "podman"})

    def test_docker_asks_nothing(self):
        calls = []
        container_cli.verify_controls(container_cli.DEFAULT, fake_run(calls=calls))
        self.assertEqual(calls, [])

    def test_all_controllers_delegated(self):
        container_cli.verify_controls(self.PODMAN, fake_run("true cpu memory pids io "))

    def test_a_missing_controller_stops_the_launcher_and_names_it(self):
        for have, missing in (("true memory pids ", "cpu"), ("true cpu pids ", "memory"), ("true cpu memory ", "pids"), ("true ", "cpu, memory, pids")):
            with self.assertRaises(SettingError) as caught:
                container_cli.verify_controls(self.PODMAN, fake_run(have))
            self.assertIn(missing, str(caught.exception))

    def test_without_a_cpu_limit_the_cpu_controller_is_not_required(self):
        conf = container_cli.settings({"ROMAX_CONTAINER_CLI": "podman", "ROMAX_READER_CPUS": "off"})
        container_cli.verify_controls(conf, fake_run("true memory pids "))
        with self.assertRaises(SettingError):
            container_cli.verify_controls(conf, fake_run("true memory "))

    def test_podman_running_as_root_or_unknown_is_refused(self):
        for out in ("false cpu memory pids ", "", "maybe cpu memory pids "):
            with self.assertRaises(SettingError):
                container_cli.verify_controls(self.PODMAN, fake_run(out))

    def test_podman_that_does_not_answer_is_refused(self):
        for error in (OSError("not installed"), subprocess.TimeoutExpired("podman", 30), subprocess.CalledProcessError(1, "podman")):
            with self.assertRaises(SettingError):
                container_cli.verify_controls(self.PODMAN, fake_run(error=error))


def settings_of(text):
    return "\n".join(l for l in text.splitlines() if l.strip() and not l.lstrip().startswith("#"))


def unit(name):
    with open(os.path.join(HERE, "deploy", name), encoding="utf8") as handle:
        return handle.read()


class PodmanUnitTemplate(unittest.TestCase):
    def test_the_podman_unit_has_no_docker_access_and_its_own_limits(self):
        text = unit("romax-box-podman.service")
        groups = next(l for l in text.splitlines() if l.startswith("SupplementaryGroups=")).split("=")[1].split()
        self.assertEqual(set(groups), {"romax-link"})
        self.assertNotRegex(settings_of(text), r"(?i)docker")
        for line in ("User=romax-box", "Group=romax-link", "EnvironmentFile=/etc/romax/box.env", "Environment=ROMAX_CONTAINER_CLI=podman",
                     "Delegate=cpu memory pids", "DelegateSubgroup=supervisor", "RestartPreventExitStatus=78", "ProtectSystem=strict", "ReadOnlyPaths=/opt/romax /etc/romax",
                     "python3 -E -s -B /opt/romax/workers/romax-extraction/box_service.py"):
            self.assertIn(line, text)
        for limit in ("MemoryMax=", "CPUQuota=", "TasksMax="):
            self.assertIn(limit, text)
        self.assertNotRegex(settings_of(text), r"(?i)password|secret|token")

    def test_systemd_would_expand_these_so_no_exec_line_may_use_them(self):
        # systemd expands ${VAR} and %specifiers inside Exec* lines before the program ever sees them.
        for name in ("romax-box-podman.service", "romax-box.service", "romax-work.service", "romax-scan.service", "romax-clamd.service"):
            for line in settings_of(unit(name)).splitlines():
                if line.startswith("Exec"):
                    self.assertNotRegex(line, r"\$\{|%", name)

    def test_the_known_weakening_is_stated_not_hidden(self):
        text = unit("romax-box-podman.service")
        self.assertIn("NoNewPrivileges=false", text)
        self.assertIn("newuidmap", text)
        self.assertIn("security review", text)

    def test_the_docker_unit_is_untouched(self):
        text = unit("romax-box.service")
        self.assertIn("SupplementaryGroups=romax-link docker", text)
        self.assertIn("NoNewPrivileges=true", text)

    def test_containers_conf_is_local_and_has_no_secret(self):
        text = unit("containers.conf")
        self.assertIn('cgroup_manager = "cgroupfs"', text)
        self.assertNotRegex(settings_of(text), r"(?i)password|secret|token|registry|login")

    def test_templates_ship_the_default_limits(self):
        shipped = {}
        for line in unit("box.env.example").splitlines():
            if line.startswith(("ROMAX_CONTAINER_CLI", "ROMAX_READER_MEMORY", "ROMAX_READER_CPUS", "ROMAX_READER_PIDS")):
                key, _, value = line.partition("=")
                shipped[key] = value
        self.assertEqual(shipped, {"ROMAX_CONTAINER_CLI": "docker", "ROMAX_READER_MEMORY": "256m",
                                   "ROMAX_READER_CPUS": "1", "ROMAX_READER_PIDS": "32"})


if __name__ == "__main__":
    unittest.main()
