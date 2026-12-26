"""Which container program runs the readers, and with which limits.

Default is `docker` with the limits the launcher always used, so nothing changes unless it is configured.
`podman` is for a launcher that runs WITHOUT privileges, as its own user, with its own storage: that user then
needs no access to the shared Docker daemon (membership of the docker group is equivalent to root there).

Everything comes from the environment of the launcher and is validated strictly; a wrong value stops the
service (exit 78) instead of starting with different limits than the operator believes.
"""
import re
import subprocess


class SettingError(Exception):
    """A setting is wrong. Own class on purpose: importing service_config here would load urllib.request into the
    reading pipeline, which must stay free of any network client. The launcher turns it into ConfigError."""

CLIS = ("docker", "podman")
MEMORY = re.compile(r"[1-9][0-9]{1,4}m\Z")          # e.g. 256m (megabytes only, 16m..99999m)
CPUS = re.compile(r"(off|0\.[1-9]|[1-9](\.[0-9])?)\Z")  # off, 0.1..0.9 or 1..9.9
PIDS = re.compile(r"[1-9][0-9]{0,3}\Z")
DEFAULT = {"cli": "docker", "memory": "256m", "cpus": "1", "pids": "32"}


def settings(env):
    cli = env.get("ROMAX_CONTAINER_CLI", DEFAULT["cli"])
    if cli not in CLIS:
        raise SettingError("ROMAX_CONTAINER_CLI must be docker or podman")
    memory = env.get("ROMAX_READER_MEMORY", DEFAULT["memory"])
    cpus = env.get("ROMAX_READER_CPUS", DEFAULT["cpus"])
    pids = env.get("ROMAX_READER_PIDS", DEFAULT["pids"])
    if not MEMORY.fullmatch(memory) or not 16 <= int(memory[:-1]) <= 4096:
        raise SettingError("ROMAX_READER_MEMORY must look like 256m (16m to 4096m)")
    if not CPUS.fullmatch(cpus):
        raise SettingError("ROMAX_READER_CPUS must be off or a number from 0.1 to 9.9")
    if not PIDS.fullmatch(pids) or not 8 <= int(pids) <= 1024:
        raise SettingError("ROMAX_READER_PIDS must be a number from 8 to 1024")
    return {"cli": cli, "memory": memory, "cpus": cpus, "pids": pids}


def verify_controls(conf, run=subprocess.run):
    """Podman without privileges silently depends on the host delegating cgroup controllers to the user.
    Ask Podman what it really has and refuse to start if a limit we pass could not be enforced."""
    if conf["cli"] != "podman":
        return
    try:
        info = run(["podman", "info", "--format",
                    "{{.Host.Security.Rootless}} {{range .Host.CgroupControllers}}{{.}} {{end}}"],
                   capture_output=True, text=True, timeout=30, check=True).stdout.split()
    except (OSError, subprocess.SubprocessError):
        raise SettingError("podman did not answer; not starting") from None
    if not info or info[0] != "true":
        raise SettingError("podman is not running without privileges; refusing")
    have = set(info[1:])
    need = {"memory", "pids"} | ({"cpu"} if conf["cpus"] != "off" else set())
    missing = sorted(need - have)
    if missing:
        raise SettingError("cgroup controllers not delegated to this user: " + ", ".join(missing)
                          + " (the limits would not apply)")
