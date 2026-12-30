"""The capacity guard with a fake host. Synthetic numbers only: no real /proc values, no queue, no network."""
import os
import unittest

import capacity_guard
from capacity_guard import Guard, GuardConfigError, limits_from_env
from broker import Scope
from worker_service import Dispatcher

LIMITS = limits_from_env({})  # defaults: psi 50, steal 25, memory 3000 MiB, ratio 0.8, 3 samples


class Host:
    """A pretend /proc. `pause` advances the CPU counters like the real clock would."""

    def __init__(self, psi=10.0, steal=2.0, mem=5000):
        self.psi, self.steal, self.mem = psi, steal, mem
        self.counters = [1000, 0, 500, 8000, 10, 0, 5, 0]
        self.broken = set()

    def read(self, path):
        if path in self.broken:
            raise OSError("synthetic: unreadable")
        if path.endswith("/pressure/cpu"):
            return "some avg10=%s avg60=1.00 avg300=1.00 total=1\nfull avg10=0.00 avg60=0.00 avg300=0.00 total=0\n" % self.psi
        if path.endswith("/meminfo"):
            return "MemTotal: 16384000 kB\nMemAvailable: %d kB\n" % (self.mem * 1024)
        if path.endswith("/stat"):
            return "cpu  " + " ".join(str(int(x)) for x in self.counters) + " 0 0\ncpu0 1 2 3\n"
        raise OSError(path)

    def pause(self, _seconds):
        self.counters[3] += int(400 * (100 - self.steal) / 100)  # idle time
        self.counters[7] += int(400 * self.steal / 100)           # steal


def guard_for(host, **env):
    return Guard(limits_from_env(env), read=host.read, pause=host.pause)


class Decisions(unittest.TestCase):
    def test_enough_capacity_takes_work_without_noise(self):
        guard = guard_for(Host())
        self.assertEqual(guard.admit(), (True, None))
        self.assertFalse(guard.held)

    def test_each_resource_stops_the_work(self):
        for field, value, reason in (("psi", 51.0, "cpu_pressure"), ("steal", 30.0, "steal"), ("mem", 2999, "memory")):
            host = Host()
            setattr(host, field, value)
            allowed, event = guard_for(host).admit()
            self.assertFalse(allowed, field)
            self.assertEqual((event["guard"], event["reason"]), ("held", reason))

    def test_exactly_at_the_limit_still_works(self):
        self.assertTrue(guard_for(Host(psi=50.0, mem=3000)).admit()[0])

    def test_event_carries_numbers_only_and_is_logged_once(self):
        host = Host(psi=70.0)
        guard = guard_for(host)
        _, event = guard.admit()
        self.assertEqual(set(event), {"guard", "reason", "cpu_psi", "steal", "mem_mib"})
        self.assertEqual(guard.admit(), (False, None))  # same reason: stays held, says nothing more

    def test_resumes_only_after_consecutive_comfortable_samples(self):
        host = Host(psi=70.0)
        guard = guard_for(host)
        guard.admit()
        host.psi = 45.0  # under the limit (50) but not under 80 % of it (40): not comfortable yet
        for _ in range(5):
            self.assertEqual(guard.admit(), (False, None))
        host.psi = 30.0
        self.assertEqual(guard.admit(), (False, None))
        self.assertEqual(guard.admit(), (False, None))
        host.psi = 45.0  # a not-comfortable sample resets the count
        self.assertEqual(guard.admit(), (False, None))
        host.psi = 30.0
        self.assertEqual(guard.admit(), (False, None))
        self.assertEqual(guard.admit(), (False, None))
        allowed, event = guard.admit()
        self.assertTrue(allowed)
        self.assertEqual(event, {"guard": "resumed"})
        self.assertEqual(guard.admit(), (True, None))

    def test_memory_needs_headroom_to_resume(self):
        host = Host(mem=2000)
        guard = guard_for(host)
        guard.admit()
        host.mem = 3100  # over the minimum, not over minimum / 0.8 = 3750
        for _ in range(4):
            self.assertFalse(guard.admit()[0])
        host.mem = 3800
        results = [guard.admit()[0] for _ in range(3)]
        self.assertEqual(results, [False, False, True])

    def test_limits_are_settings(self):
        host = Host(psi=60.0, mem=2500)
        self.assertFalse(guard_for(host).admit()[0])
        self.assertTrue(guard_for(host, ROMAX_GUARD_CPU_PSI_MAX="80", ROMAX_GUARD_MEM_MIN_MIB="2000").admit()[0])
        quick = guard_for(Host(psi=90.0), ROMAX_GUARD_RESUME_SAMPLES="1")
        quick.admit()
        self.assertEqual(quick.limits["resume_samples"], 1)


class MeasuringFailsClosed(unittest.TestCase):
    def assert_held_on_error(self, host, reason_start="measure_error"):
        guard = guard_for(host)
        allowed, event = guard.admit()
        self.assertFalse(allowed)
        self.assertTrue(event["reason"].startswith(reason_start), event)
        return guard

    def test_missing_files(self):
        for path in ("/proc/pressure/cpu", "/proc/meminfo", "/proc/stat"):
            host = Host()
            host.broken.add(path)
            self.assert_held_on_error(host)

    def test_unreadable_or_impossible_values(self):
        cases = []
        for text in ("garbage", "", "some avg10=abc", "some avg10=nan avg60=0", "some avg10=-5.0 avg60=0", "some avg10=250.0 avg60=0"):
            host = Host()
            host.read = (lambda t: lambda path: t if path.endswith("/pressure/cpu") else Host().read(path))(text)
            cases.append(host)
        for text in ("MemTotal: 1 kB\n", "MemAvailable: abc kB\n", "MemAvailable: -4 kB\n"):
            host = Host()
            host.read = (lambda t: lambda path: t if path.endswith("/meminfo") else Host().read(path))(text)
            cases.append(host)
        for text in ("intr 1 2 3\n", "cpu  1 2\n", "cpu  -1 0 0 0 0 0 0 0\n"):
            host = Host()
            host.read = (lambda t: lambda path: t if path.endswith("/stat") else Host().read(path))(text)
            cases.append(host)
        for host in cases:
            self.assert_held_on_error(host)

    def test_counters_that_do_not_advance_or_go_back(self):
        host = Host()
        host.pause = lambda _s: None  # the clock does not advance: no window to measure
        self.assert_held_on_error(host)
        host = Host()
        host.pause = lambda _s: host.counters.__setitem__(7, host.counters[7] - 1) or host.counters.__setitem__(3, host.counters[3] + 500)
        host.counters[7] = 100
        self.assert_held_on_error(host)

    def test_an_unexpected_exception_also_stops_the_work(self):
        guard = Guard(LIMITS, read=lambda p: 1 / 0, pause=lambda s: None)
        allowed, event = guard.admit()
        self.assertFalse(allowed)
        self.assertEqual(event["reason"], "measure_error:unexpected")

    def test_error_then_recovery_still_needs_the_comfort_samples(self):
        host = Host()
        guard = guard_for(host)
        self.assertTrue(guard.admit()[0])
        host.broken.add("/proc/meminfo")
        self.assertFalse(guard.admit()[0])
        host.broken.clear()
        self.assertFalse(guard.admit()[0])
        self.assertFalse(guard.admit()[0])
        self.assertTrue(guard.admit()[0])

    def test_without_pressure_information_it_does_not_guess(self):
        host = Host()
        host.broken.add("/proc/pressure/cpu")  # kernel without PSI
        guard = guard_for(host)
        for _ in range(10):
            self.assertFalse(guard.admit()[0])


class Configuration(unittest.TestCase):
    def test_defaults(self):
        self.assertEqual(limits_from_env({}), {"cpu_psi_max": 50.0, "steal_max": 25.0, "mem_min_mib": 3000,
                                               "resume_ratio": 0.8, "resume_samples": 3})

    def test_bad_values_stop_the_service_instead_of_loosening_the_guard(self):
        for name, value in (("ROMAX_GUARD_CPU_PSI_MAX", "abc"), ("ROMAX_GUARD_CPU_PSI_MAX", "0"), ("ROMAX_GUARD_CPU_PSI_MAX", "101"),
                            ("ROMAX_GUARD_STEAL_MAX", "nan"), ("ROMAX_GUARD_STEAL_MAX", ""), ("ROMAX_GUARD_MEM_MIN_MIB", "100"),
                            ("ROMAX_GUARD_MEM_MIN_MIB", "3000.5"), ("ROMAX_GUARD_RESUME_RATIO", "0"), ("ROMAX_GUARD_RESUME_RATIO", "1.5"),
                            ("ROMAX_GUARD_RESUME_SAMPLES", "0")):
            with self.assertRaises(GuardConfigError, msg=name + "=" + value):
                limits_from_env({name: value})

    def test_templates_ship_the_same_defaults(self):
        here = os.path.dirname(os.path.abspath(__file__))
        shipped = {}
        with open(os.path.join(here, "deploy", "worker.env.example"), encoding="utf8") as handle:
            for line in handle:
                if line.startswith("ROMAX_GUARD_"):
                    key, _, value = line.strip().partition("=")
                    shipped[key] = value
        self.assertEqual(shipped, capacity_guard.DEFAULTS)


class Queue:
    def __init__(self, jobs):
        self.jobs, self.asked = jobs, 0

    def pending(self, limit):
        self.asked += 1
        return self.jobs


class Taker(Dispatcher):
    """Records which jobs it would have taken; the real reading is not involved."""

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.taken = []

    def handle(self, scope):
        self.taken.append(scope.job)
        return {"status": "ok", "reason": None, "stored": True}


def uid(prefix, i):
    return "%08x-0000-4000-8000-%012x" % (prefix, i)


def jobs(n):
    return [{"job": uid(3, i), "org": uid(1, 0), "op": uid(2, 0), "doc": uid(4, i)} for i in range(n)]


class DispatcherWithGuard(unittest.TestCase):
    def dispatcher(self, host, queue, alerts):
        return Taker(queue, None, None, None, set, alert=alerts.append, guard=guard_for(host))

    def test_no_capacity_means_the_queue_is_not_even_asked(self):
        for host in (Host(psi=90.0), Host(steal=40.0), Host(mem=1000)):
            queue, alerts = Queue(jobs(3)), []
            d = self.dispatcher(host, queue, alerts)
            self.assertEqual(d.once(), [])
            self.assertEqual((queue.asked, d.taken), (0, []))
            self.assertEqual(alerts[0]["alert"], "capacity_held")

    def test_a_measuring_error_leaves_the_reading_stopped(self):
        host = Host()
        host.broken.add("/proc/meminfo")
        queue, alerts = Queue(jobs(2)), []
        d = self.dispatcher(host, queue, alerts)
        for _ in range(3):
            self.assertEqual(d.once(), [])
        self.assertEqual((queue.asked, d.taken), (0, []))
        self.assertEqual(len(alerts), 1)  # one notice, not one per pass
        self.assertTrue(alerts[0]["reason"].startswith("measure_error"))

    def test_work_returns_when_capacity_returns(self):
        host, queue, alerts = Host(psi=90.0), Queue(jobs(2)), []
        d = self.dispatcher(host, queue, alerts)
        self.assertEqual(d.once(), [])
        host.psi = 10.0
        self.assertEqual(d.once(), [])
        self.assertEqual(d.once(), [])
        self.assertEqual(len(d.once()), 2)  # third comfortable pass: resumed
        self.assertEqual(d.taken, [uid(3, 0), uid(3, 1)])
        self.assertEqual([a["alert"] for a in alerts], ["capacity_held", "capacity_resumed"])

    def test_it_stops_between_jobs_when_capacity_runs_out(self):
        host, queue = Host(), Queue(jobs(3))
        d = self.dispatcher(host, queue, [])
        original = d.handle

        def handle(scope):
            result = original(scope)
            host.mem = 1000  # the first job used up the memory
            return result
        d.handle = handle
        self.assertEqual(len(d.once()), 1)
        self.assertEqual(d.taken, [uid(3, 0)])

    def test_without_a_guard_nothing_changes(self):
        queue = Queue(jobs(2))
        d = Taker(queue, None, None, None, set)
        self.assertEqual(len(d.once()), 2)


@unittest.skipUnless(os.path.exists("/proc/pressure/cpu") and os.path.exists("/proc/meminfo"), "needs Linux with pressure information")
class RealKernelFiles(unittest.TestCase):
    def test_sample_reads_plausible_numbers_from_this_machine(self):
        s = Guard(LIMITS, window=0.2).sample()
        self.assertTrue(0 <= s["cpu_psi"] <= 100 and 0 <= s["steal"] <= 100 and s["mem_mib"] > 0, s)


if __name__ == "__main__":
    unittest.main()
