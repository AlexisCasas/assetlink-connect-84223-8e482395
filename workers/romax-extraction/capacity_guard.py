"""Capacity guard: the reading service takes no job while this host is short of resources.

ROMAX shares its host with other projects. Before each job the dispatcher asks the guard; the guard only
reads three kernel files (CPU pressure, CPU steal, free memory) and never touches any service.

Rules:
  * Over a limit            -> HOLD: no job is taken, nothing is claimed, the queue is left alone.
  * Back under the limits   -> resumes only after `resume_samples` consecutive good samples that are
                               below `resume_ratio` of every limit (hysteresis, so it does not flap).
  * Any error while measuring (missing file, unreadable text, impossible value) -> HOLD. Never "assume fine".

The limits are settings, not guarantees: the defaults below are PROVISIONAL starting points taken from a
partial measurement of the target host. They are not shown to be safe; they must be re-checked against the
full measurement before any real use.
"""
import time

PROC = "/proc"


class GuardConfigError(Exception):
    """A limit is missing a sense (not a number, out of range). The service must not start."""


DEFAULTS = {
    "ROMAX_GUARD_CPU_PSI_MAX": "50",   # % of time some task waited for CPU (avg over 10 s)
    "ROMAX_GUARD_STEAL_MAX": "25",     # % of CPU time taken by the hypervisor over the sample window
    "ROMAX_GUARD_MEM_MIN_MIB": "3000",  # MemAvailable below this: hold
    "ROMAX_GUARD_RESUME_RATIO": "0.8",  # to resume, be under this fraction of the CPU limits (memory: over 1/ratio times the minimum)
    "ROMAX_GUARD_RESUME_SAMPLES": "3",  # consecutive good samples needed to resume
}


def _number(env, name, low, high, integer=False):
    raw = env.get(name, DEFAULTS[name])
    try:
        value = int(raw) if integer else float(raw)
    except (TypeError, ValueError):
        raise GuardConfigError(name + " is not a number") from None
    if value != value or not low <= value <= high:  # NaN fails the first test
        raise GuardConfigError(name + " is out of range")
    return value


def limits_from_env(env):
    return {
        "cpu_psi_max": _number(env, "ROMAX_GUARD_CPU_PSI_MAX", 1, 100),
        "steal_max": _number(env, "ROMAX_GUARD_STEAL_MAX", 1, 100),
        "mem_min_mib": _number(env, "ROMAX_GUARD_MEM_MIN_MIB", 256, 1048576, integer=True),
        "resume_ratio": _number(env, "ROMAX_GUARD_RESUME_RATIO", 0.1, 1.0),
        "resume_samples": _number(env, "ROMAX_GUARD_RESUME_SAMPLES", 1, 100, integer=True),
    }


class MeasureError(Exception):
    pass


def _read(path):
    with open(path, "r", encoding="ascii") as handle:
        return handle.read()


def read_cpu_psi(read):
    """`some avg10=NN.NN ...` of /proc/pressure/cpu."""
    try:
        for line in read(PROC + "/pressure/cpu").splitlines():
            parts = line.split()
            if parts and parts[0] == "some":
                fields = dict(item.split("=", 1) for item in parts[1:])
                return _finite(float(fields["avg10"]), 0, 100)
    except (OSError, ValueError, KeyError, UnicodeError):
        pass
    raise MeasureError("cpu_pressure")


def read_mem_available_mib(read):
    try:
        for line in read(PROC + "/meminfo").splitlines():
            if line.startswith("MemAvailable:"):
                kib = int(line.split()[1])
                if kib < 0:
                    break
                return kib / 1024
    except (OSError, ValueError, IndexError, UnicodeError):
        pass
    raise MeasureError("memory")


def read_cpu_counters(read):
    """(steal, total) jiffies from the first line of /proc/stat."""
    try:
        parts = read(PROC + "/stat").splitlines()[0].split()
        if parts[0] != "cpu":
            raise ValueError
        values = [int(x) for x in parts[1:9]]  # user nice system idle iowait irq softirq steal
        if len(values) < 8 or min(values) < 0:
            raise ValueError
        return values[7], sum(values)
    except (OSError, ValueError, IndexError, UnicodeError):
        raise MeasureError("cpu_counters") from None


def _finite(value, low, high):
    if value != value or not low <= value <= high:
        raise ValueError
    return value


class Guard:
    """State: running | held. `admit()` is the only question the dispatcher asks."""

    def __init__(self, limits, read=_read, pause=time.sleep, window=0.5):
        self.limits, self.read, self.pause, self.window = limits, read, pause, window
        self.held = False
        self.reason = None
        self.good = 0
        self.last = None

    def sample(self):
        before = read_cpu_counters(self.read)
        self.pause(self.window)
        after = read_cpu_counters(self.read)
        total = after[1] - before[1]
        if total <= 0 or after[0] < before[0]:
            raise MeasureError("cpu_counters")
        steal = 100.0 * (after[0] - before[0]) / total
        return {"cpu_psi": read_cpu_psi(self.read), "steal": steal, "mem_mib": read_mem_available_mib(self.read)}

    def _violation(self, s):
        lim = self.limits
        if s["cpu_psi"] > lim["cpu_psi_max"]:
            return "cpu_pressure"
        if s["steal"] > lim["steal_max"]:
            return "steal"
        if s["mem_mib"] < lim["mem_min_mib"]:
            return "memory"
        return None

    def _comfortable(self, s):
        lim, r = self.limits, self.limits["resume_ratio"]
        return (s["cpu_psi"] <= lim["cpu_psi_max"] * r and s["steal"] <= lim["steal_max"] * r
                and s["mem_mib"] >= lim["mem_min_mib"] / r)

    def admit(self):
        """True when a job may be taken. Returns (allowed, event): event is None or a dict worth logging."""
        try:
            s = self.sample()
        except MeasureError as exc:
            return self._hold("measure_error:" + str(exc), None)
        except Exception:  # any surprise while measuring also stops the reading
            return self._hold("measure_error:unexpected", None)
        self.last = s
        reason = self._violation(s)
        if reason:
            return self._hold(reason, s)
        if not self.held:
            return True, None
        if self._comfortable(s):
            self.good += 1
            if self.good >= self.limits["resume_samples"]:
                self.held, self.reason, self.good = False, None, 0
                return True, {"guard": "resumed"}
        else:
            self.good = 0
        return False, None

    def _hold(self, reason, s):
        was_held = self.held
        changed = (not was_held) or reason != self.reason
        self.held, self.reason, self.good = True, reason, 0
        if not changed:
            return False, None
        event = {"guard": "held", "reason": reason}
        if s:  # numbers only: nothing about jobs or files
            event.update({k: round(v, 1) for k, v in s.items()})
        return False, event
