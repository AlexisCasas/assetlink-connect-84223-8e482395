"""Disposable stack for the integrated rehearsal: database, Auth, REST, Storage and one proxy.

Not Supabase Cloud and not the Supabase CLI: five containers with fixed images that apply EVERY migration of the
repository in order, as the `postgres` role (what the dashboard and the CLI use). Used to check what the migrations do
before they are ever applied to the test project, and as the API behind the rehearsal of the VPS script.

    python3 scripts/qa/romax_integrado_sandbox.py up        # create, migrate, print the public settings
    python3 scripts/qa/romax_integrado_sandbox.py effects   # print what the migrations left behind
    python3 scripts/qa/romax_integrado_sandbox.py down      # delete containers, network and volume

Everything is named romax-integ-*; nothing else is touched. No secret is printed: the JWT secret and the keys live in
the file given by --state (default: the system temp folder).
"""
import argparse
import base64
import hashlib
import hmac
import json
import os
import pathlib
import secrets
import subprocess
import sys
import tempfile
import time

ROOT = pathlib.Path(__file__).resolve().parents[2]
PREFIX = "romax-integ"
NETWORK = PREFIX + "-net"
VOLUME = PREFIX + "-pgdata"
IMAGES = {
    "db": "public.ecr.aws/supabase/postgres:17.12.0.009",
    "auth": "public.ecr.aws/supabase/gotrue:v2.200.0",
    "rest": "public.ecr.aws/supabase/postgrest:v16.6",
    "storage": "public.ecr.aws/supabase/storage-api:v1.112.1",
    "proxy": "caddy:2-alpine",
}
PORT = 18321


def docker(*args, check=True, input=None, timeout=300):
    done = subprocess.run(("docker",) + args, capture_output=True, text=True, encoding="utf-8", errors="replace", input=input, timeout=timeout)
    if check and done.returncode != 0:
        raise SystemExit("docker %s failed: %s" % (" ".join(args[:2]), done.stderr.strip()[-600:]))
    return done


def b64(data):
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def jwt(secret, role):
    head = b64(json.dumps({"alg": "HS256", "typ": "JWT"}).encode())
    body = b64(json.dumps({"iss": "romax-integ", "role": role, "iat": 1700000000, "exp": 4102444800}).encode())
    sig = hmac.new(secret.encode(), ("%s.%s" % (head, body)).encode(), hashlib.sha256).digest()
    return "%s.%s.%s" % (head, body, b64(sig))


def run(name, image, env, *extra):
    args = ["run", "-d", "--name", "%s-%s" % (PREFIX, name), "--network", NETWORK, "--network-alias", name]
    for key, value in env.items():
        args += ["-e", "%s=%s" % (key, value)]
    docker(*args, *extra, image)


def wait(condition, seconds, what):
    end = time.time() + seconds
    while time.time() < end:
        if condition():
            return
        time.sleep(2)
    raise SystemExit("timeout waiting for " + what)


def sql(text, user="postgres", ok=True, db="postgres"):
    done = docker("exec", "-i", PREFIX + "-db", "psql", "-U", user, "-d", db, "-qAt", "-v", "ON_ERROR_STOP=1",
                  check=False, input=text)
    if ok and done.returncode != 0:
        raise SystemExit("sql failed: %s" % done.stderr.strip()[-800:])
    return done.stdout.strip()


def up(state):
    down(quiet=True)
    secret, password = secrets.token_hex(32), secrets.token_hex(16)
    anon, service = jwt(secret, "anon"), jwt(secret, "service_role")
    state.write_text(json.dumps({"api": "http://127.0.0.1:%d" % PORT, "anon": anon, "service": service}))
    docker("network", "create", NETWORK)
    docker("volume", "create", VOLUME)
    run("db", IMAGES["db"], {"POSTGRES_PASSWORD": password, "POSTGRES_HOST": "/var/run/postgresql",
                             "JWT_SECRET": secret}, "-v", VOLUME + ":/var/lib/postgresql/data")
    wait(lambda: docker("exec", PREFIX + "-db", "pg_isready", "-U", "postgres", check=False).returncode == 0, 120, "db")
    time.sleep(8)
    sql("SELECT 1;", user="supabase_admin")
    for role in ("supabase_auth_admin", "supabase_storage_admin", "authenticator"):
        sql("ALTER ROLE %s WITH PASSWORD '%s';" % (role, password), user="supabase_admin")
    dburl = lambda role: "postgres://%s:%s@db:5432/postgres" % (role, password)
    run("auth", IMAGES["auth"], {
        "GOTRUE_API_HOST": "0.0.0.0", "GOTRUE_API_PORT": "9999", "API_EXTERNAL_URL": "http://127.0.0.1:%d" % PORT,
        "GOTRUE_DB_DRIVER": "postgres", "GOTRUE_DB_DATABASE_URL": dburl("supabase_auth_admin"),
        "GOTRUE_SITE_URL": "http://127.0.0.1:5173", "GOTRUE_DISABLE_SIGNUP": "true",
        "GOTRUE_JWT_SECRET": secret, "GOTRUE_JWT_EXP": "3600", "GOTRUE_JWT_AUD": "authenticated",
        "GOTRUE_JWT_DEFAULT_GROUP_NAME": "authenticated", "GOTRUE_JWT_ADMIN_ROLES": "service_role",
        "GOTRUE_MAILER_AUTOCONFIRM": "true", "GOTRUE_EXTERNAL_EMAIL_ENABLED": "true"})
    wait(lambda: sql("SELECT to_regclass('auth.users') IS NOT NULL;", user="supabase_admin") == "t", 120, "auth schema")
    run("storage", IMAGES["storage"], {
        "ANON_KEY": anon, "SERVICE_KEY": service, "AUTH_JWT_SECRET": secret, "PGRST_JWT_SECRET": secret,
        "DATABASE_URL": dburl("supabase_storage_admin"), "DB_INSTALL_ROLES": "false", "STORAGE_BACKEND": "file",
        "FILE_STORAGE_BACKEND_PATH": "/var/lib/storage", "TENANT_ID": "romax", "REGION": "local",
        "GLOBAL_S3_BUCKET": "romax", "ENABLE_IMAGE_TRANSFORMATION": "false", "SERVER_PORT": "5000",
        "UPLOAD_FILE_SIZE_LIMIT": "52428800", "UPLOAD_FILE_SIZE_LIMIT_STANDARD": "52428800"})
    wait(lambda: sql("SELECT to_regclass('storage.objects') IS NOT NULL;", user="supabase_admin") == "t", 120, "storage schema")
    migrate()
    run("rest", IMAGES["rest"], {
        "PGRST_DB_URI": dburl("authenticator"), "PGRST_DB_SCHEMAS": "public,storage", "PGRST_DB_ANON_ROLE": "anon",
        "PGRST_JWT_SECRET": secret, "PGRST_DB_USE_LEGACY_GUCS": "false"})
    routes = "".join("\thandle_path /%s/v1/* {\n\t\treverse_proxy %s\n\t}\n" % (path, target)
                     for path, target in (("auth", "auth:9999"), ("rest", "rest:3000"), ("storage", "storage:5000")))
    caddy = ":%d {\n%s}\n" % (PORT, routes)
    pathlib.Path(tempfile.gettempdir(), PREFIX + "-Caddyfile").write_text(caddy)
    run("proxy", IMAGES["proxy"], {}, "-p", "127.0.0.1:%d:%d" % (PORT, PORT), "-v",
        "%s:/etc/caddy/Caddyfile:ro" % pathlib.Path(tempfile.gettempdir(), PREFIX + "-Caddyfile"))
    print(json.dumps({"api": "http://127.0.0.1:%d" % PORT, "state": str(state), "migrations": migrate.count}))


def read(path):
    # Windows refuses paths over 260 characters unless they carry this prefix.
    name = str(path)
    if os.name == "nt":
        name = "\\\\?\\" + os.path.abspath(name)
    with open(name, encoding="utf-8") as handle:
        return handle.read()


def migrate():
    files = sorted((ROOT / "supabase" / "migrations").glob("*.sql"))
    for f in files:
        done = docker("exec", "-i", PREFIX + "-db", "psql", "-U", "postgres", "-d", "postgres", "-q",
                      "-v", "ON_ERROR_STOP=1", "--single-transaction", check=False, input=read(f))
        if done.returncode != 0:
            raise SystemExit("migration %s failed: %s" % (f.name, done.stderr.strip()[-800:]))
    migrate.count = len(files)


migrate.count = 0

EFFECTS = """
SELECT 'objetos_romax|' || (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname LIKE 'romax%' OR c.relname LIKE 'romax%');
SELECT 'esquemas_romax|' || coalesce(string_agg(nspname, ',' ORDER BY nspname), '') FROM pg_namespace WHERE nspname LIKE 'romax%';
SELECT 'roles_romax|' || coalesce(string_agg(rolname || ':' || (CASE WHEN rolcanlogin THEN 'login' ELSE 'nologin' END), ',' ORDER BY rolname), '')
   FROM pg_roles WHERE rolname LIKE 'romax%';
SELECT 'funciones_publicas_romax|' || count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname LIKE 'romax%';
SELECT 'tablas_sin_rls_romax|' || coalesce(string_agg(n.nspname || '.' || c.relname, ',' ORDER BY 1), 'ninguna')
   FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE c.relkind='r' AND NOT c.relrowsecurity AND (n.nspname LIKE 'romax%' OR (n.nspname='public' AND c.relname LIKE 'romax%'));
SELECT 'anon_ejecuta_romax|' || coalesce(string_agg(p.proname, ',' ORDER BY p.proname), 'ninguna')
   FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname='public' AND p.proname LIKE 'romax%' AND has_function_privilege('anon', p.oid, 'EXECUTE');
SELECT 'marca_de_pruebas|' || (SELECT count(*) FROM romax_runtime_private.test_marker);
SELECT 'claves_de_firma|' || (SELECT count(*) FROM romax_scan_private.signing_keys);
SELECT 'interruptores_de_lectura|' || (SELECT count(*) FROM romax_extract_private.reading_switch);
SELECT 'buckets|' || coalesce(string_agg(id, ',' ORDER BY id), 'ninguno') FROM storage.buckets;
SELECT 'extensiones|' || string_agg(extname, ',' ORDER BY extname) FROM pg_extension;
SELECT 'cron_jobs|' || CASE WHEN to_regclass('cron.job') IS NULL THEN 'sin pg_cron' ELSE (SELECT count(*)::text FROM cron.job) END;
SELECT 'esquema_net_expuesto|' || coalesce((SELECT 'si' WHERE 'net' = ANY(string_to_array(coalesce(current_setting('pgrst.db_schemas', true), 'public,storage'), ','))), 'no');
"""


def effects():
    print(sql(EFFECTS, user="supabase_admin"))


def down(quiet=False):
    names = [PREFIX + "-" + n for n in ("proxy", "rest", "storage", "auth", "db")]
    docker("rm", "-f", *names, check=False)
    docker("network", "rm", NETWORK, check=False)
    docker("volume", "rm", VOLUME, check=False)
    if not quiet:
        print("removed")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=("up", "effects", "down"))
    parser.add_argument("--state", default=str(pathlib.Path(tempfile.gettempdir()) / (PREFIX + "-state.json")))
    args = parser.parse_args()
    {"up": lambda: up(pathlib.Path(args.state)), "effects": effects, "down": down}[args.action]()
