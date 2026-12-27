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


def expected_limits(conf):
    """What the kernel must report inside the container for the limits we pass: (memory bytes, cpu.max text or None, pids)."""
    memory = int(conf["memory"][:-1]) * 1024 * 1024
    cpu = None if conf["cpus"] == "off" else "%d 100000" % round(float(conf["cpus"]) * 100000)
    return memory, cpu, int(conf["pids"])


def verify_controls(conf, run=subprocess.run, image=None):
    """Podman without privileges silently ignores --memory/--pids-limit/--cpus when the host does not delegate the cgroup
    controllers to the user's own cgroup, and `podman info` can say "yes" or "nothing" regardless (with
    DelegateSubgroup= it lists no controllers although the limits do apply). So do not ask Podman what it thinks: start a
    throw-away container with exactly the limits we pass and read what the KERNEL enforces from inside it. Refuse to
    start if any of them is not the one configured. `image` is one of the reader images (already local, never pulled)."""
    if conf["cli"] != "podman":
        return
    if not image:
        raise SettingError("no image to check the limits with; not starting")
    try:
        rootless = run(["podman", "info", "--format", "{{.Host.Security.Rootless}}"],
                       capture_output=True, text=True, timeout=30, check=True).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        raise SettingError("podman did not answer; not starting") from None
    if rootless != "true":
        raise SettingError("podman is not running without privileges; refusing")
    cpu_flag = [] if conf["cpus"] == "off" else ["--cpus=" + conf["cpus"]]
    probe = ["podman", "run", "--rm", "--pull=never", "--network=none", "--read-only", "--user=65532:65532",
             "--cap-drop=ALL", "--security-opt=no-new-privileges=true", "--memory=" + conf["memory"],
             "--memory-swap=" + conf["memory"], *cpu_flag, "--pids-limit=" + conf["pids"], "--log-driver=none",
             "--entrypoint=cat", image, "/sys/fs/cgroup/memory.max", "/sys/fs/cgroup/pids.max", "/sys/fs/cgroup/cpu.max"]
    try:
        seen = run(probe, capture_output=True, text=True, timeout=60, check=True).stdout.splitlines()
    except (OSError, subprocess.SubprocessError):
        raise SettingError("could not read the limits podman applies; not starting") from None
    memory, cpu, pids = expected_limits(conf)
    wrong = []
    if len(seen) < 3:
        wrong = ["memory", "pids", "cpu"]
    else:
        if seen[0].strip() != str(memory):
            wrong.append("memory")
        if seen[1].strip() != str(pids):
            wrong.append("pids")
        if cpu is not None and seen[2].strip() != cpu:
            wrong.append("cpu")
    if wrong:
        raise SettingError("limits not enforced by the kernel: " + ", ".join(wrong) + " (refusing to start)")
