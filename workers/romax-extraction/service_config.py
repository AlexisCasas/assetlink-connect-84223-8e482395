"""Settings and connections shared by the scanner and the reading service.

Everything is off unless configured on purpose. Production references are refused
before any connection is opened except in the two modes that name them on purpose
(controlled and permanent), and the database itself must carry a marker for the mode.

Neither service opens a database connection. Each signs in as an Auth user with
its own role and calls functions through the API, which exposes only the public
schema: a SQL session would also hold whatever PUBLIC holds anywhere.
"""
import base64
import json
import re
import time
import urllib.error
import urllib.request
from urllib.parse import urlsplit

PRODUCTION_REFS = ("hplchnsseylngjopgbtl",)
LOOPBACK = ("127.0.0.1", "localhost", "::1")
REF = re.compile(r"[a-z]{20}\Z")
HASH = re.compile(r"[a-f0-9]{64}\Z")
ROLES = {"scanner": "romax_scan_api", "worker": "romax_work_api"}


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


def _no_production(env, allowed_ref=None):
    for name, value in env.items():
        if not name.startswith("ROMAX_"):
            continue
        claims = _claims(value)
        ref = claims.get("ref", "")
        if claims.get("role") == "service_role" or value.startswith("sb_secret_"):
            raise ConfigError("an administrator key is not accepted: " + name)
        if any((p in value.lower() or p == ref) and p != allowed_ref for p in PRODUCTION_REFS):
            raise ConfigError("production reference in " + name)


UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\Z")
MAX_WINDOW = 72 * 3600


class Controlled:
    """The one document a controlled run may touch. Anything else is refused, whatever the queue holds."""

    def __init__(self, org, document, until, clock=time.time):
        self.org, self.document, self.until, self.clock = org, document, until, clock

    def allows(self, org, document):
        return org == self.org and document == self.document and self.clock() < self.until


def controlled_limit(env, clock=time.time):
    """Production is accepted only as a deliberate, narrow exception: one organization, one document,
    a window of at most 72 hours, and exactly one file hash on the list. All five settings or none."""
    org, document = required(env, "ROMAX_CONTROLLED_ORGANIZATION"), required(env, "ROMAX_CONTROLLED_ATTACHMENT")
    if not UUID.fullmatch(org) or not UUID.fullmatch(document):
        raise ConfigError("the controlled organization and document must be identifiers")
    try:
        until = float(required(env, "ROMAX_CONTROLLED_UNTIL_EPOCH"))
    except ValueError:
        raise ConfigError("the controlled window must be a Unix time") from None
    now = clock()
    if not now < until <= now + MAX_WINDOW:
        raise ConfigError("the controlled window must end within 72 hours from now")
    if len(allowed_hashes(required(env, "ROMAX_ALLOWED_HASHES_FILE"))) != 1:
        raise ConfigError("a controlled run lists exactly one file hash")
    return Controlled(org, document, until, clock)


def load(env, role):
    """Settings common to both services, already checked against the guard."""
    if env.get("ROMAX_ATTACHMENTS_ENABLED") != "true":
        raise ConfigError("disabled: ROMAX_ATTACHMENTS_ENABLED is not true")
    mode = env.get("ROMAX_ENVIRONMENT")
    if mode not in ("test", "controlled", "permanent"):
        raise ConfigError("only a test, a controlled or a permanent environment is supported")
    limit = None
    permanent = mode == "permanent"
    if any(name.startswith("ROMAX_PERMANENT_") for name in env) and not permanent:
        raise ConfigError("permanent settings are only accepted in a permanent environment")
    if permanent:
        if any(name.startswith(("ROMAX_CONTROLLED_", "ROMAX_TEST_")) or name == "ROMAX_ALLOWED_HASHES_FILE" for name in env):
            raise ConfigError("a permanent environment takes no test, controlled or file list settings")
        ref = required(env, "ROMAX_PERMANENT_PROJECT_REF")
        # "local" lets the same path be exercised against a disposable stack.
        if ref != "local" and ref not in PRODUCTION_REFS:
            raise ConfigError("a permanent environment targets the production project only")
        _no_production(env, allowed_ref=ref)
    elif mode == "controlled":
        limit = controlled_limit(env)
        ref = required(env, "ROMAX_CONTROLLED_PROJECT_REF")
        if ref not in PRODUCTION_REFS:
            raise ConfigError("a controlled run targets the production project only")
        _no_production(env, allowed_ref=ref)
    else:
        if any(name.startswith("ROMAX_CONTROLLED_") for name in env):
            raise ConfigError("controlled settings are not accepted in a test environment")
        _no_production(env)
        ref = required(env, "ROMAX_TEST_PROJECT_REF")
    if ref != "local" and not REF.fullmatch(ref):
        raise ConfigError("invalid project reference")
    if any(name.startswith("ROMAX_") and "_DB_" in name for name in env):
        raise ConfigError("no database connection is used; remove the database settings")
    if env.get("ROMAX_STORAGE_KEY"):
        raise ConfigError("no storage key is used")
    other = ("ROMAX_WORKER_PASSWORD", "ROMAX_READER_PASSWORD") if role == "scanner" else (
        "ROMAX_SCANNER_PASSWORD", "ROMAX_SCANNER_SIGNING_KEY")
    if any(env.get(name) for name in other):
        raise ConfigError("this service must not hold another identity's secret")
    url, public = api_settings(env, ref)
    prefix = "ROMAX_%s_" % role.upper()
    return {"ref": ref, "role": role, "url": url, "public": public,
            "email": required(env, prefix + "EMAIL"), "password": required(env, prefix + "PASSWORD"),
            "allowed_hashes_file": None if permanent else required(env, "ROMAX_ALLOWED_HASHES_FILE"),
            "limit": limit, "permanent": permanent}


def api_settings(env, ref):
    """The test project's address and its public key. Never an administrator key."""
    url, public = required(env, "ROMAX_API_URL"), required(env, "ROMAX_API_ANON_KEY")
    parts = urlsplit(url)
    if parts.path or parts.query or parts.fragment or parts.username or parts.password:
        raise ConfigError("the API URL must be a bare origin")
    if ref == "local":
        if parts.scheme != "http" or parts.hostname not in LOOPBACK:
            raise ConfigError("a local environment uses a loopback API")
    elif url != "https://%s.supabase.co" % ref:
        raise ConfigError("the API does not belong to the test project")
    claims = _claims(public)
    if claims.get("role", "anon") != "anon":
        raise ConfigError("the API key must be the public key")
    if claims.get("ref") and ref != "local" and claims["ref"] != ref:
        raise ConfigError("the API key belongs to another project")
    return url, public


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


class AdmittedByDatabase:
    """Permanent mode has no file list on the host: the database names the exact bytes of each job it
    authorizes, and every step compares the downloaded bytes with that hash. This only rejects non-hashes."""

    def __contains__(self, digest):
        return isinstance(digest, str) and HASH.fullmatch(digest) is not None


def hash_list(settings):
    """What a file's hash is checked against: the synthetic list, or in permanent mode the job itself."""
    if settings.get("permanent"):
        return lambda: AdmittedByDatabase()
    listed = settings["allowed_hashes_file"]
    allowed_hashes(listed)
    return lambda: allowed_hashes(listed)


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def opener():
    """No redirects and no proxy, so credentials go to one host."""
    return urllib.request.build_opener(urllib.request.ProxyHandler({}), _NoRedirect())


class Session:
    """One Auth sign-in, which must produce exactly the expected database role."""

    def __init__(self, url, public, email, password, role, clock=time.monotonic):
        self.url, self.public, self.email, self.password = url, public, email, password
        self.role, self.clock, self.opener = role, clock, opener()
        self.token, self.expires = None, 0

    def sign_in(self):
        if self.token and self.clock() < self.expires:
            return self.token
        request = urllib.request.Request(
            self.url + "/auth/v1/token?grant_type=password",
            data=json.dumps({"email": self.email, "password": self.password}).encode(),
            headers={"apikey": self.public, "Content-Type": "application/json"}, method="POST")
        try:
            with self.opener.open(request, timeout=30) as response:
                body = json.load(response)
            token, lifetime = body["access_token"], int(body["expires_in"])
        except (OSError, ValueError, KeyError):
            raise Unavailable("sign-in") from None
        # Refuse to work as anything else, such as an ordinary or administrator user.
        if _claims(token).get("role") != self.role:
            raise ConfigError("the user must have the role " + self.role)
        self.token, self.expires = token, self.clock() + max(0, lifetime - 120)
        return token

    def forget(self):
        self.token = None

    def headers(self):
        return {"apikey": self.public, "Authorization": "Bearer " + self.sign_in()}


class Api:
    """Database functions through the API, as the signed-in identity."""

    def __init__(self, session, ref, permanent=False):
        self.session, self.ref, self.permanent = session, ref, permanent

    def call(self, function, arguments=None, retry=True):
        headers = dict(self.session.headers(), **{"Content-Type": "application/json"})
        request = urllib.request.Request("%s/rest/v1/rpc/%s" % (self.session.url, function),
                                         data=json.dumps(arguments or {}).encode(), headers=headers, method="POST")
        try:
            with self.session.opener.open(request, timeout=60) as response:
                raw = response.read()
            return json.loads(raw) if raw else None
        except urllib.error.HTTPError as exc:
            if exc.code == 401 and retry:
                self.session.forget()
                return self.call(function, arguments, retry=False)
            try:
                body = json.loads(exc.read())
                code, message = str(body["code"]), str(body.get("message", ""))
            except (ValueError, KeyError, TypeError, OSError):
                raise Unavailable("API") from None
            # Lost connections and exhausted resources are not an answer about this request.
            if code[:2] in ("08", "53", "57", "58") or (exc.code >= 500 and len(code) != 5):
                raise Unavailable("API") from None
            raise DbRefused(message) from None
        except (OSError, ValueError):
            raise Unavailable("API") from None

    def verify(self):
        """Right identity and a database marked by hand for this kind of use."""
        self.session.sign_in()
        if self.permanent:
            if self.call("romax_runtime_permanent_marker") != self.ref:
                raise ConfigError("the database is not marked for permanent use")
        elif self.call("romax_runtime_marker") != self.ref:
            raise ConfigError("the database is not marked as this test environment")


def connect(settings):
    session = Session(settings["url"], settings["public"], settings["email"], settings["password"],
                      ROLES[settings["role"]])
    return Api(session, settings["ref"], permanent=settings.get("permanent", False))
