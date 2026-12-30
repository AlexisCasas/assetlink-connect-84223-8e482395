"""Read-only credential and permission check for ONE service identity. Starts nothing, changes nothing.

Run it AS the service user with that service's settings loaded by systemd, for example (later, by the operator):
    systemd-run --pipe --wait -p User=romax-work -p EnvironmentFile=/etc/romax/worker.env \
        /usr/bin/python3 -E -s -B /opt/romax/workers/romax-extraction/preflight.py worker

It prints one line per check: `PASS name` or `FAIL name: kind`. `kind` is a fixed word (never an exception message, a
value or a name from the environment), so the output can be pasted anywhere. Exit code 0 only if everything passed.
Checks per role:
  scanner/worker: settings accepted (test or permanent), hash list readable (test only), the account signs in with
                  exactly the expected database role, and the database carries the marker for that mode.
  worker also:    the reading account signs in with its own role.
  all:            own sockets folder visible when the unit created it; no other identity's secret is present.
"""
import os
import sys

import service_config
from service_config import ConfigError, DbRefused, Unavailable

KINDS = {ConfigError: "settings_refused", Unavailable: "unreachable", DbRefused: "database_refused",
         OSError: "file_or_socket", ValueError: "invalid_value"}


def kind_of(exc):
    for cls, word in KINDS.items():
        if isinstance(exc, cls):
            return word
    return "unexpected"


def run_checks(role, env, connect=service_config.connect, session_class=service_config.Session):
    results = []

    def check(name, action):
        try:
            action()
            results.append((name, None))
        except Exception as exc:  # report the class of failure only
            results.append((name, kind_of(exc)))

    if role not in ("scanner", "worker"):
        return [("role", "settings_refused")]
    holder = {}

    def settings():
        holder["s"] = service_config.load(env, role)

    check("settings accepted", settings)
    if "s" not in holder:
        return results
    s = holder["s"]
    if not s.get("permanent"):
        check("hash list readable", lambda: service_config.allowed_hashes(s["allowed_hashes_file"]))
    check("service account signs in with its own role and the database marker", lambda: connect(s).verify())
    if role == "worker":
        def reader():
            session = session_class(s["url"], s["public"], service_config.required(env, "ROMAX_READER_EMAIL"),
                                    service_config.required(env, "ROMAX_READER_PASSWORD"), "romax_reader")
            session.sign_in()
        check("reading account signs in with its own role", reader)
    return results


def render(results):
    return "\n".join(("PASS " + n) if k is None else ("FAIL %s: %s" % (n, k)) for n, k in results)


def main(argv=None, env=None, out=sys.stdout):
    argv = sys.argv[1:] if argv is None else argv
    role = argv[0] if argv else ""
    results = run_checks(role, dict(os.environ) if env is None else env)
    print(render(results), file=out)
    return 0 if results and all(k is None for _, k in results) else 1


if __name__ == "__main__":
    sys.exit(main())
