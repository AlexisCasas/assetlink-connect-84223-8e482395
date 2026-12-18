"""Settings and connections shared by the scanner and the reading service.

Everything is off unless configured on purpose, and only a test environment is
accepted: production references are refused before any connection is opened,
and the database itself must carry the test marker.
"""
import base64
import json
import os
import re
import subprocess
from urllib.parse import urlsplit

PRODUCTION_REFS = ("hplchnsseylngjopgbtl",)
LOOPBACK = ("127.0.0.1", "localhost", "::1")
REF = re.compile(r"[a-z]{20}\Z")
HASH = re.compile(r"[a-f0-9]{64}\Z")
ROLES = {"scanner": "romax_scanner", "worker": "romax_worker"}


class ConfigError(Exception):
    """The service must not start. Messages never include a secret."""


class Unavailable(Exception):
    """The database or a service could not be reached."""


class DbRefused(Exception):
    """The database said no."""


def required(env, name):
    value = env.get(name, "")
    if not value or value != value.strip():
        raise ConfigError("missing setting " + name)
    return value


def _claims(token):
    """Payload of a JWT key, to see which project it belongs to. Not a verification."""
    parts = token.split(".")
    if len(parts) != 3:
        return {}
    try:
        return json.loads(base64.urlsafe_b64decode(parts[1] + "=" * (-len(parts[1]) % 4)))
    except (ValueError, UnicodeError):
        return {}


def _no_production(env):
    for name, value in env.items():
        if not name.startswith("ROMAX_"):
            continue
        claims = _claims(value)
        ref = claims.get("ref", "")
        if claims.get("role") == "service_role" or value.startswith("sb_secret_"):
            raise ConfigError("an administrator key is not accepted: " + name)
        if any(p in value.lower() or p == ref for p in PRODUCTION_REFS):
            raise ConfigError("production reference in " + name)


def load(env, role):
    """Database settings common to both services, already checked against the guard."""
    if env.get("ROMAX_ATTACHMENTS_ENABLED") != "true":
        raise ConfigError("disabled: ROMAX_ATTACHMENTS_ENABLED is not true")
    _no_production(env)
    if env.get("ROMAX_ENVIRONMENT") != "test":
        raise ConfigError("only a test environment is supported")
    ref = required(env, "ROMAX_TEST_PROJECT_REF")
    if ref != "local" and not REF.fullmatch(ref):
        raise ConfigError("invalid test project reference")
    other = "WORKER" if role == "scanner" else "SCANNER"
    if env.get("ROMAX_%s_DB_PASSWORD" % other):
        raise ConfigError("this service must not hold the other service's database password")
    prefix = "ROMAX_%s_DB_" % role.upper()
    db = {"PGHOST": required(env, "ROMAX_DB_HOST"), "PGPORT": required(env, "ROMAX_DB_PORT"),
          "PGDATABASE": required(env, "ROMAX_DB_NAME"), "PGUSER": required(env, prefix + "USER"),
          "PGPASSWORD": required(env, prefix + "PASSWORD"), "PGCONNECT_TIMEOUT": "10"}
    if not db["PGPORT"].isdigit():
        raise ConfigError("invalid database port")
    host = db["PGHOST"]
    if ref == "local":
        if host not in LOOPBACK:
            raise ConfigError("a local environment uses a loopback database")
    else:
        direct = host == "db.%s.supabase.co" % ref
        pooled = host.endswith(".pooler.supabase.com") and db["PGUSER"].endswith("." + ref)
        if not (direct or pooled):
            raise ConfigError("the database does not belong to the test project")
        db["PGSSLMODE"] = "verify-full"
        db["PGSSLROOTCERT"] = required(env, "ROMAX_DB_SSLROOTCERT")
    return {"ref": ref, "role": role, "db": db,
            "allowed_hashes_file": required(env, "ROMAX_ALLOWED_HASHES_FILE")}


def storage_settings(env, ref):
    """The public project key plus the reading user's own password. Never an admin key."""
    url, public = required(env, "ROMAX_STORAGE_URL"), required(env, "ROMAX_STORAGE_ANON_KEY")
    if env.get("ROMAX_STORAGE_KEY"):
        raise ConfigError("the reading service no longer takes a storage key")
    parts = urlsplit(url)
    if parts.path or parts.query or parts.fragment or parts.username or parts.password:
        raise ConfigError("the storage URL must be a bare origin")
    if ref == "local":
        if parts.scheme != "http" or parts.hostname not in LOOPBACK:
            raise ConfigError("a local environment uses loopback storage")
    elif url != "https://%s.supabase.co" % ref:
        raise ConfigError("the storage does not belong to the test project")
    claims = _claims(public)
    if claims.get("role", "anon") != "anon":
        raise ConfigError("the storage key must be the public key")
    if claims.get("ref") and ref != "local" and claims["ref"] != ref:
        raise ConfigError("the storage key belongs to another project")
    return url, public, required(env, "ROMAX_READER_EMAIL"), required(env, "ROMAX_READER_PASSWORD")


def allowed_hashes(path):
    """Synthetic-only guarantee: only bytes listed here are ever scanned or read."""
    try:
        with open(path, encoding="ascii") as handle:
            lines = [line.strip() for line in handle if line.strip()]
    except (OSError, UnicodeError):
        raise ConfigError("the list of synthetic files cannot be read") from None
    if not all(HASH.fullmatch(line) for line in lines):
        raise ConfigError("the list of synthetic files is malformed")
    return frozenset(lines)


class Database:
    """One `psql` per call. Secrets travel in the environment, values as base64 on stdin."""

    def __init__(self, settings, run=subprocess.run):
        self.settings, self._run = settings, run

    def call(self, function, *arguments):
        """SELECT public.function(...) with (value, sql type) arguments."""
        values = []
        for value, kind in arguments:
            if value is None:
                values.append("NULL::" + kind)
                continue
            if kind == "jsonb":
                value = json.dumps(value)
            encoded = base64.b64encode(str(value).encode("utf-8")).decode("ascii")
            values.append("convert_from(decode('%s','base64'),'UTF8')::%s" % (encoded, kind))
        return self._query("SELECT to_jsonb(public.%s(%s));" % (function, ",".join(values)))

    def _query(self, sql):
        env = dict(self.settings["db"], PATH=os.environ.get("PATH", ""))
        try:
            done = self._run(["psql", "-X", "-qAt", "-v", "ON_ERROR_STOP=1"], input=sql, env=env,
                             capture_output=True, text=True, timeout=60)
        except (OSError, subprocess.TimeoutExpired):
            raise Unavailable("database") from None
        # 3 is a script error: the server answered and refused. Anything else is not an answer.
        if done.returncode == 3:
            raise DbRefused(done.stderr)
        if done.returncode != 0:
            raise Unavailable("database")
        out = done.stdout.strip()
        return json.loads(out) if out else None

    def verify(self):
        """Right identity, nothing above it, and a database marked for testing."""
        wanted = ROLES[self.settings["role"]]
        unwanted = next(r for r in ROLES.values() if r != wanted)
        identity = self._query(
            "SELECT jsonb_build_object('wanted',pg_has_role(current_user,'%s','USAGE'),"
            "'unwanted',pg_has_role(current_user,'%s','USAGE') OR pg_has_role(current_user,'service_role','MEMBER'),"
            "'elevated',rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb) "
            "FROM pg_roles WHERE rolname=current_user;" % (wanted, unwanted))
        if identity != {"wanted": True, "unwanted": False, "elevated": False}:
            raise ConfigError("the database user must hold only the role " + wanted)
        if self.call("romax_runtime_marker") != self.settings["ref"]:
            raise ConfigError("the database is not marked as this test environment")
