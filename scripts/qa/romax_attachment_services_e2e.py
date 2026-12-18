"""The two real processes against a disposable stack, each under its own Linux user.

Run as root in CI after the workflow has started the database, Storage and clamd.
Synthetic files only. The driver seeds data; the services do all the work.
"""
import grp
import json
import os
import pwd
import secrets
import shutil
import signal
import subprocess
import sys
import time
import uuid

sys.path.insert(0, os.path.dirname(__file__))
import romax_attachment_joint_e2e as joint
from attachment_pipeline import PROFILES
from romax_attachment_joint_e2e import EICAR, SERVICE, company, document, job_for, person, psql, rpc, text

APP = "/opt/romax/app"
LISTED = "/opt/romax/allowed_hashes"
SOCKET = "/run/romax/scanner.sock"
SCAN_USER, WORK_USER = "clamav", "romax-work"
PASSWORDS = {"romax_issuer_login": secrets.token_hex(24), "romax_worker_login": secrets.token_hex(24)}
items = []


def uid(name):
    return pwd.getpwnam(name).pw_uid


def groups(user):
    link = grp.getgrnam(WORK_USER).gr_gid
    extra = [link] + ([grp.getgrnam("docker").gr_gid] if user == WORK_USER else [])
    return {"user": user, "group": user, "extra_groups": extra}


def base_env(**more):
    env = {"PATH": os.environ["PATH"], "HOME": "/tmp", "PYTHONDONTWRITEBYTECODE": "1",
           "ROMAX_ATTACHMENTS_ENABLED": "true", "ROMAX_ENVIRONMENT": "test", "ROMAX_TEST_PROJECT_REF": "local",
           "ROMAX_DB_HOST": "127.0.0.1", "ROMAX_DB_PORT": "54322", "ROMAX_DB_NAME": "postgres",
           "ROMAX_ALLOWED_HASHES_FILE": LISTED, "ROMAX_SCANNER_SOCKET": SOCKET}
    env.update(more)
    return {k: v for k, v in env.items() if v is not None}


def scanner_env(**more):
    return base_env(ROMAX_SCANNER_DB_USER="romax_issuer_login",
                    ROMAX_SCANNER_DB_PASSWORD=PASSWORDS["romax_issuer_login"],
                    ROMAX_CLAMD_SOCKET=joint.SOCKET, ROMAX_CLAMD_UID=str(joint.CLAMD_UID),
                    ROMAX_WORKER_UID=str(uid(WORK_USER)), **more)


def worker_env(images=None, **more):
    env = base_env(ROMAX_WORKER_DB_USER="romax_worker_login",
                   ROMAX_WORKER_DB_PASSWORD=PASSWORDS["romax_worker_login"],
                   ROMAX_STORAGE_URL=joint.API, ROMAX_STORAGE_KEY=SERVICE, ROMAX_SCANNER_UID=str(uid(SCAN_USER)))
    for kind, mime in (("TXT", joint.TXT), ("DOCX", joint.DOCX), ("PDF", joint.PDF), ("XLSX", joint.XLSX)):
        env["ROMAX_READER_IMAGE_" + kind] = (images or joint.IMAGES)[mime]
    env.update(more)
    return {k: v for k, v in env.items() if v is not None}


def start_scanner():
    process = subprocess.Popen([sys.executable, APP + "/scanner_service.py"], env=scanner_env(),
                               stdout=subprocess.PIPE, text=True, cwd=APP, **groups(SCAN_USER))
    assert "ready" in process.stdout.readline(), "scanner did not start"
    return process


def stop(process):
    process.terminate()
    process.wait(timeout=30)


def start_worker(env=None, once=True):
    args = [sys.executable, APP + "/worker_service.py"] + (["--once"] if once else [])
    return subprocess.Popen(args, env=env or worker_env(), stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                            text=True, cwd=APP, **groups(WORK_USER))


def finish(process):
    out, err = process.communicate(timeout=600)
    assert process.returncode == 0, (process.returncode, out, err)
    assert "Servicio ficticio" not in out + err, "document content reached the log"
    return [json.loads(line) for line in out.splitlines()]


def work(env=None):
    return finish(start_worker(env))


# --- data and observation ------------------------------------------------------

def listed(data):
    with open(LISTED, "a") as handle:
        handle.write(joint.hashlib.sha256(data).hexdigest() + "\n")


def add(who, data, mime=joint.TXT, allow=True):
    if allow:
        listed(data)
    item = document(who, data, mime)
    scope = job_for(item)
    items.append((item, scope))
    return item, scope


def job(scope, column="status||':'||coalesce(error_code,'')"):
    return psql("SELECT %s FROM romax_extract_private.jobs WHERE id=:'job';" % column, job=scope.job)


def runs(scope):
    return int(psql("SELECT count(*) FROM romax_extract_private.runs WHERE job_id=:'job';", job=scope.job))


def cancel(who, scope):
    status, body = rpc("romax_extract_cancel", {"p_org": scope.org, "p_op": scope.opportunity,
                       "p_actor": who["owner"]["id"], "p_job": scope.job}, SERVICE)
    assert status == 200, body


def done(scope):
    return job(scope) == "succeeded:" and joint.stored(scope) > 0 and runs(scope) == 1


def untouched(item, scope, expected="queued:"):
    assert job(scope) == expected and joint.stored(scope) == 0, (job(scope), joint.stored(scope))


# --- cases ---------------------------------------------------------------------

def guard():
    def refused(script, env, user, message):
        result = subprocess.run([sys.executable, "%s/%s" % (APP, script)], env=env, capture_output=True,
                                text=True, timeout=60, cwd=APP, **groups(user))
        assert result.returncode == 78 and message in result.stderr, (script, result.returncode, result.stderr)
        assert not any(p in result.stderr for p in PASSWORDS.values())

    cases = [
        ({"ROMAX_ATTACHMENTS_ENABLED": None}, "disabled"),
        ({"ROMAX_ENVIRONMENT": "production"}, "only a test"),
        ({"ROMAX_STORAGE_URL": "https://hplchnsseylngjopgbtl.supabase.co"}, "production reference"),
        ({"ROMAX_DB_HOST": "db.hplchnsseylngjopgbtl.supabase.co"}, "production reference"),
        ({"ROMAX_TEST_PROJECT_REF": "abcdefghijklmnopqrst"}, "does not belong"),
        ({"ROMAX_WORKER_DB_USER": "romax_issuer_login",
          "ROMAX_WORKER_DB_PASSWORD": PASSWORDS["romax_issuer_login"]}, "only the role romax_worker"),
        ({"ROMAX_WORKER_DB_USER": "postgres", "ROMAX_WORKER_DB_PASSWORD": "postgres"}, "only the role"),
        ({"ROMAX_SCANNER_DB_PASSWORD": "x"}, "other service"),
        ({"ROMAX_CLAMD_SOCKET": joint.SOCKET}, "antivirus"),
    ]
    for changes, message in cases:
        env = worker_env()
        env.update({k: v for k, v in changes.items() if v is not None})
        for key in (k for k, v in changes.items() if v is None):
            env.pop(key)
        refused("worker_service.py", env, WORK_USER, message)
    refused("scanner_service.py", scanner_env(ROMAX_STORAGE_KEY=SERVICE), SCAN_USER, "storage key")
    refused("worker_service.py", worker_env(), WORK_USER, "not marked")
    refused("scanner_service.py", scanner_env(), SCAN_USER, "not marked")
    print("PASS guard: disabled, production, another project, wrong identity and unmarked database never start")


def happy(a, b, off):
    samples = [(a, text("a-txt"), joint.TXT), (a, joint.text_fixtures.document(), joint.DOCX),
               (a, joint.pdf_fixtures.document(), joint.PDF), (a, joint.xlsx_fixtures.workbook(), joint.XLSX),
               (b, text("b-uno"), joint.TXT), (b, text("b-dos"), joint.TXT)]
    jobs = [add(who, data, mime) for who, data, mime in samples]
    # An organization with reading switched off: queued by hand, never picked up.
    data = text("apagada")
    listed(data)
    hidden = document(off, data)
    parser, config = PROFILES[joint.TXT]
    status, body = rpc("romax_extract_enqueue", {
        "p_org": off["org"], "p_op": off["op"], "p_actor": off["owner"]["id"], "p_doc": hidden["doc"],
        "p_parser": parser, "p_config": config, "p_request": str(uuid.uuid4()), "p_ack": True,
        "p_reprocess": False}, SERVICE)
    assert status == 200, body
    hidden_scope = joint.Scope(off["org"], off["op"], hidden["doc"], body["job_id"])
    outcomes = work()
    assert all(done(s) for _, s in jobs), [(job(s), o) for (_, s), o in zip(jobs, outcomes)]
    for item, scope in jobs:
        assert joint.receipts(item) == "clean"
        assert psql("SELECT organization_id FROM romax_extract_private.runs r JOIN romax_extract_private.jobs j "
                    "ON j.id=r.job_id WHERE j.id=:'job';", job=scope.job) == item["who"]["org"]
    untouched(hidden, hidden_scope)
    assert joint.receipts(hidden) == "" and hidden_scope.job not in {o["job"] for o in outcomes}
    print("PASS happy path: four formats and two organizations through both processes")
    print("PASS organization switched off: its job is never listed, scanned or read")


def several(a, b):
    jobs = [add(a if n % 2 else b, text("varios-%d" % n)) for n in range(8)]
    stored = {}
    for _ in range(10):
        workers = [start_worker() for _ in range(3)]
        for number, process in enumerate(workers):
            for outcome in finish(process):
                if outcome["stored"]:
                    stored.setdefault(outcome["job"], []).append(number)
        if all(job(s) == "succeeded:" for _, s in jobs):
            break
    assert all(done(s) and job(s, "attempts") == "1" for _, s in jobs), [job(s) for _, s in jobs]
    assert all(len(stored.get(s.job, [])) == 1 for _, s in jobs), stored
    print("PASS three workers at once: eight jobs, each saved exactly once, by %d different workers"
          % len({w[0] for w in stored.values()}))


def duplicates(a):
    data = text("duplicado")
    listed(data)
    item = document(a, data)
    request = {"p_org": a["org"], "p_op": a["op"], "p_doc": item["doc"], "p_request": str(uuid.uuid4()),
               "p_ack": True, "p_retry": False}
    ask = lambda body: rpc("romax_extract_request_read", body, joint.ANON, a["owner"]["token"])[1]["job_id"]
    first = ask(request)
    assert ask(request) == first and ask(dict(request, p_request=str(uuid.uuid4()))) == first
    scope = joint.Scope(a["org"], a["op"], item["doc"], first)
    outcomes = [o for p in [start_worker() for _ in range(2)] for o in finish(p)]
    if job(scope) != "succeeded:":
        outcomes += work()
    assert done(scope) and sum(o["stored"] for o in outcomes) == 1, outcomes
    assert not [o for o in work() if o["job"] == first], "a finished job was offered again"
    print("PASS duplicate requests and two workers on one job: one job, one result")


def failures(a, scanner):
    item, scope = add(a, text("sin-escaner"))
    stop(scanner)
    assert work()[0]["reason"] == "scanner_unavailable"
    untouched(item, scope)
    assert joint.receipts(item) == ""
    scanner = start_scanner()
    work()
    assert done(scope)
    print("PASS scanner process down: nothing read; the same job finishes when it returns")

    item, scope = add(a, text("antivirus-colgado"))
    with open(os.environ["ROMAX_CLAMD_PIDFILE"]) as handle:
        clamd = int(handle.read())
    os.kill(clamd, signal.SIGSTOP)
    try:
        assert work()[0]["reason"] == "scanner_unavailable"
        untouched(item, scope)
    finally:
        os.kill(clamd, signal.SIGCONT)
    work()
    assert done(scope)
    print("PASS antivirus not answering: nothing certified or read; recovers")

    item, scope = add(a, text("sin-almacen"))
    assert work(worker_env(ROMAX_STORAGE_URL="http://127.0.0.1:9"))[0]["stored"] is False
    untouched(item, scope)
    work()
    assert done(scope)
    print("PASS storage unreachable: nothing read; recovers")

    virus, virus_scope = add(a, EICAR)
    item, scope = add(a, text("sin-lista"), allow=False)
    changed, changed_scope = add(a, text("cambiado"))
    joint.storage.put(changed["path"], changed["data"].replace(b"ficticio", b"alterado"))
    work()
    untouched(virus, virus_scope, "failed:unsafe_structure")
    assert joint.receipts(virus) == "infected"
    untouched(item, scope)
    untouched(changed, changed_scope)
    assert joint.receipts(item) == "" and joint.receipts(changed) == ""
    cancel(a, scope)
    cancel(a, changed_scope)
    print("PASS virus, a file outside the synthetic list and a changed file: no content saved")
    return scanner


def retries(a, broken, sleeping):
    with_image = lambda image: worker_env(dict(joint.IMAGES, **{joint.TXT: image}))
    item, scope = add(a, text("reintento"))
    work(with_image(broken))
    untouched(item, scope, "queued:worker_error")
    assert job(scope, "attempts") == "1"
    work()
    assert done(scope) and job(scope, "attempts") == "2"
    print("PASS a failed read is retried and saved once")

    item, scope = add(a, text("agotado"))
    for _ in range(3):
        work(with_image(broken))
    untouched(item, scope, "failed:worker_error")
    assert job(scope, "attempts") == "3" and not work()
    print("PASS three failed reads close the job with nothing saved")

    item, scope = add(a, text("corte"))
    victim = start_worker(with_image(sleeping))
    for _ in range(120):
        if job(scope, "status") == "running":
            break
        time.sleep(0.5)
    assert job(scope, "status") == "running"
    time.sleep(2)
    victim.kill()
    victim.communicate(timeout=30)
    left = subprocess.run(["docker", "ps", "-aq", "--filter", "name=romax-qa-"], capture_output=True, text=True)
    assert not work(), "a live lease was taken over"
    psql("UPDATE romax_extract_private.jobs SET lease_until=clock_timestamp()-interval '1 second' WHERE id=:'job';",
         job=scope.job)
    work()
    assert done(scope) and job(scope, "attempts") == "2"
    for container in left.stdout.split():
        subprocess.run(["docker", "rm", "-f", container], check=True, capture_output=True)
    print("PASS worker killed while reading: taken over after the lease, saved once (%d container left behind)"
          % len(left.stdout.split()))


def permissions(scanner):
    def login(user, sql):
        url = "postgresql://%s:%s@127.0.0.1:54322/postgres" % (user, PASSWORDS[user])
        return psql(sql, False, db=url, x=str(uuid.uuid4()))

    ids = ":'x',:'x',:'x'"
    forbidden = {
        "romax_worker_login": [
            "SELECT public.romax_scan_record(%s,repeat('a',64),1,'clean','1','1',now());" % ids,
            "SELECT public.romax_scan_source(%s);" % ids, "SELECT public.romax_scan_revoke(:'x','synthetic');",
            "SELECT public.romax_extract_cancel(%s,:'x');" % ids,
            "SELECT count(*) FROM romax_scan_private.receipts;", "SELECT count(*) FROM romax_extract_private.jobs;",
            "SELECT count(*) FROM public.romax_opportunities;", "SELECT count(*) FROM storage.objects;"],
        "romax_issuer_login": [
            "SELECT public.romax_extract_claim(%s);" % ids, "SELECT public.romax_extract_pending(1);",
            "SELECT public.romax_scan_check(%s,:'x');" % ids,
            "SELECT count(*) FROM romax_extract_private.jobs;",
            "SELECT count(*) FROM public.romax_opportunities;", "SELECT count(*) FROM storage.objects;"],
    }
    for user, statements in forbidden.items():
        for sql in statements:
            error = login(user, sql)
            assert "permission denied" in error, (user, sql, error)
    print("PASS database: each login is refused the other's functions and every table")

    for user, password in PASSWORDS.items():
        url = "postgresql://%s:%s@127.0.0.1:54322/postgres" % (user, password)
        extra = psql("SELECT coalesce(string_agg(p.oid::regprocedure::text,' | ' ORDER BY 1),'none') FROM pg_proc p "
                     "JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.prosecdef "
                     "AND has_function_privilege(p.oid,'EXECUTE');", db=url)
        print("REPORT definer functions in public open to %s: %s" % (user, extra))

    def can(user, code):
        return subprocess.run([sys.executable, "-c", code], capture_output=True, timeout=30,
                              env={"PATH": os.environ["PATH"], "HOME": "/tmp"}, **groups(user)).returncode == 0

    clamd = "import socket;socket.socket(socket.AF_UNIX).connect(%r)" % joint.SOCKET
    environ = "open('/proc/%d/environ','rb').read()" % scanner.pid
    docker = "import subprocess,sys;sys.exit(subprocess.run(['docker','ps']).returncode)"
    assert not can(WORK_USER, clamd) and not can(WORK_USER, environ) and not can(SCAN_USER, docker)
    assert can(SCAN_USER, clamd) and can(WORK_USER, docker)
    print("PASS operating system: the worker reaches neither ClamAV nor the scanner's secrets; the scanner has no Docker")


def main():
    open(LISTED, "w").close()
    os.chmod(LISTED, 0o644)
    images = {}
    base = subprocess.run(["docker", "image", "inspect", "python:3.12-slim-bookworm", "--format",
                           "{{index .RepoDigests 0}}"], capture_output=True, text=True, check=True).stdout.strip()
    for name, entry in (("broken", '["false"]'), ("sleeping", '["sleep","45"]')):
        out = "/tmp/romax-%s-iid" % name
        subprocess.run(["docker", "build", "-q", "--network=none", "--iidfile", out, "-"],
                       input="FROM %s\nUSER 65532\nENTRYPOINT %s\n" % (base, entry), text=True, check=True,
                       capture_output=True)
        with open(out) as handle:
            images[name] = handle.read().strip()

    for user, role in (("romax_issuer_login", "romax_scanner"), ("romax_worker_login", "romax_worker")):
        psql("CREATE ROLE %s LOGIN PASSWORD '%s'; GRANT %s TO %s;" % (user, PASSWORDS[user], role, user))
    guard()  # before the marker exists
    psql("INSERT INTO romax_runtime_private.test_marker(project_ref) VALUES ('local');")
    a = company("A", person("svc-a"))
    b = company("B", person("svc-b"))
    off = company("off", a["owner"])
    for who in (a, b):
        psql("INSERT INTO romax_extract_private.reading_switch VALUES (:'org',true);", org=who["org"])
    scanner = start_scanner()
    try:
        happy(a, b, off)
        several(a, b)
        duplicates(a)
        scanner = failures(a, scanner)
        retries(a, images["broken"], images["sleeping"])
        permissions(scanner)
    finally:
        stop(scanner)
    print("ROMAX_ATTACHMENT_SERVICES_E2E=PASS")


if __name__ == "__main__":
    main()
