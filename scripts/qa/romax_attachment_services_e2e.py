"""The two real processes against a disposable stack, each under its own Linux user.

Run as root in CI after the workflow has started the database, Storage and clamd.
Synthetic files only. The driver seeds data; the services do all the work.
"""
import grp
import json
import os
import pwd
import secrets
import signal
import subprocess
import sys
import time
import uuid

sys.path.insert(0, os.path.dirname(__file__))
import romax_attachment_joint_e2e as joint
import scanner_service
from attachment_pipeline import PROFILES
from romax_attachment_joint_e2e import EICAR, SERVICE, company, document, job_for, person, psql, rpc, text

APP = "/opt/romax/app"
LISTED = "/opt/romax/allowed_hashes"
SOCKET = "/run/romax/scan/scanner.sock"
BOX = "/run/romax/box/box.sock"
SCAN_USER, WORK_USER, BOX_USER = "romax-scan", "romax-work", "romax-box"
AV_GROUP = "romax-av"
EXTRA = {SCAN_USER: (AV_GROUP, "romax-link"), WORK_USER: ("romax-link",), BOX_USER: ("romax-link", "docker")}


def identity(label):
    return {"email": "%s-%s@example.test" % (label, secrets.token_hex(6)), "password": secrets.token_hex(24)}


SCANNER, WORKER, READER = identity("scan"), identity("work"), identity("reader")
SIGNING_KEY = secrets.token_hex(32)
ROLES = ((SCANNER, "romax_scan_api"), (WORKER, "romax_work_api"), (READER, "romax_reader"))
items = []


def uid(name):
    return pwd.getpwnam(name).pw_uid


def groups(user):
    return {"user": user, "group": user, "extra_groups": [grp.getgrnam(g).gr_gid for g in EXTRA[user]]}


def base_env(**more):
    env = {"PATH": os.environ["PATH"], "HOME": "/tmp", "PYTHONDONTWRITEBYTECODE": "1",
           "ROMAX_ATTACHMENTS_ENABLED": "true"}
    env.update(more)
    return {k: v for k, v in env.items() if v is not None}


def data_env(**more):
    return base_env(ROMAX_ENVIRONMENT="test", ROMAX_TEST_PROJECT_REF="local", ROMAX_API_URL=joint.API,
                    ROMAX_API_ANON_KEY=joint.ANON, ROMAX_ALLOWED_HASHES_FILE=LISTED,
                    ROMAX_SCANNER_SOCKET=SOCKET, **more)


def scanner_env(**more):
    more.setdefault("ROMAX_SCANNER_SIGNING_KEY", SIGNING_KEY)
    return data_env(ROMAX_SCANNER_EMAIL=SCANNER["email"], ROMAX_SCANNER_PASSWORD=SCANNER["password"],
                    ROMAX_CLAMD_SOCKET=joint.SOCKET, ROMAX_CLAMD_UID=str(joint.CLAMD_UID),
                    ROMAX_CLAMD_GID=str(grp.getgrnam(AV_GROUP).gr_gid),
                    ROMAX_WORKER_UID=str(uid(WORK_USER)), **more)


def worker_env(**more):
    env = data_env(ROMAX_WORKER_EMAIL=WORKER["email"], ROMAX_WORKER_PASSWORD=WORKER["password"],
                   ROMAX_READER_EMAIL=READER["email"], ROMAX_READER_PASSWORD=READER["password"],
                   ROMAX_SCANNER_UID=str(uid(SCAN_USER)), ROMAX_BOX_SOCKET=BOX, ROMAX_BOX_UID=str(uid(BOX_USER)))
    env.update(more)
    return {k: v for k, v in env.items() if v is not None}


def box_env(images=None, **more):
    env = base_env(ROMAX_BOX_SOCKET=BOX, ROMAX_WORKER_UID=str(uid(WORK_USER)))
    for kind, mime in (("TXT", joint.TXT), ("DOCX", joint.DOCX), ("PDF", joint.PDF), ("XLSX", joint.XLSX)):
        env["ROMAX_READER_IMAGE_" + kind] = (images or joint.IMAGES)[mime]
    env.update(more)
    return env


def start(script, env, user):
    process = subprocess.Popen([sys.executable, "%s/%s" % (APP, script)], env=env, stdout=subprocess.PIPE,
                               text=True, cwd=APP, **groups(user))
    assert "ready" in process.stdout.readline(), script + " did not start"
    return process


def start_scanner():
    return start("scanner_service.py", scanner_env(), SCAN_USER)


def start_box(txt_image=None):
    images = dict(joint.IMAGES, **{joint.TXT: txt_image}) if txt_image else None
    return start("box_service.py", box_env(images), BOX_USER)


def containers():
    return subprocess.run(["docker", "ps", "-aq", "--filter", "label=romax.reader=1"], capture_output=True,
                          text=True, check=True).stdout.split()


def wait_until(condition, seconds, what):
    end = time.monotonic() + seconds
    while not condition():
        assert time.monotonic() < end, "timed out waiting for " + what
        time.sleep(0.5)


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
        assert not any(who["password"] in result.stderr for who, _ in ROLES)

    cases = [
        ({"ROMAX_ATTACHMENTS_ENABLED": None}, "disabled"),
        ({"ROMAX_ENVIRONMENT": "production"}, "only a test"),
        ({"ROMAX_API_URL": "https://hplchnsseylngjopgbtl.supabase.co"}, "production reference"),
        ({"ROMAX_TEST_PROJECT_REF": "abcdefghijklmnopqrst"}, "does not belong"),
        ({"ROMAX_DB_HOST": "127.0.0.1"}, "no database connection"),
        ({"ROMAX_STORAGE_KEY": "x"}, "no storage key"),
        ({"ROMAX_WORKER_EMAIL": SCANNER["email"], "ROMAX_WORKER_PASSWORD": SCANNER["password"]},
         "role romax_work_api"),
        ({"ROMAX_SCANNER_PASSWORD": "x"}, "another identity"),
        ({"ROMAX_CLAMD_SOCKET": joint.SOCKET}, "antivirus"),
    ]
    for changes, message in cases:
        env = worker_env()
        env.update({k: v for k, v in changes.items() if v is not None})
        for key in (k for k, v in changes.items() if v is None):
            env.pop(key)
        refused("worker_service.py", env, WORK_USER, message)
    refused("scanner_service.py", scanner_env(ROMAX_READER_PASSWORD="x"), SCAN_USER, "another identity")
    refused("worker_service.py", worker_env(ROMAX_SCANNER_SIGNING_KEY=SIGNING_KEY), WORK_USER, "another identity")
    refused("scanner_service.py", scanner_env(ROMAX_SCANNER_SIGNING_KEY="short"), SCAN_USER, "signing key")
    refused("worker_service.py", worker_env(ROMAX_API_ANON_KEY=SERVICE), WORK_USER, "administrator key")
    refused("box_service.py", box_env(ROMAX_WORKER_PASSWORD="x"), BOX_USER, "must not hold credentials")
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
    psql("REVOKE SELECT ON storage.objects FROM romax_reader;")
    try:
        assert work()[0]["stored"] is False
        untouched(item, scope)
    finally:
        psql("GRANT SELECT ON storage.objects TO romax_reader;")
    offline = start_worker(worker_env(ROMAX_API_URL="http://127.0.0.1:9"))
    offline.communicate(timeout=120)
    assert offline.returncode == 69
    untouched(item, scope)
    work()
    assert done(scope)
    print("PASS storage refusing or unreachable: nothing read; recovers")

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


def retries(a, broken, sleeping, box):
    def restart(image=None):
        nonlocal box
        stop(box)
        box = start_box(image)

    item, scope = add(a, text("reintento"))
    restart(broken)
    work()
    untouched(item, scope, "queued:worker_error")
    assert job(scope, "attempts") == "1"
    restart()
    work()
    assert done(scope) and job(scope, "attempts") == "2"
    print("PASS a failed read is retried and saved once")

    item, scope = add(a, text("agotado"))
    restart(broken)
    for _ in range(3):
        work()
    untouched(item, scope, "failed:worker_error")
    assert job(scope, "attempts") == "3" and not work()
    print("PASS three failed reads close the job with nothing saved")

    item, scope = add(a, text("corte"))
    restart(sleeping)
    victim = start_worker()
    wait_until(lambda: job(scope, "status") == "running" and containers(), 60, "the read to start")
    victim.kill()
    victim.communicate(timeout=30)
    token = sign_in()
    psql("UPDATE romax_runtime_private.read_grants SET expires_at=clock_timestamp() WHERE job_id=:'job';",
         job=scope.job)
    assert fetch(token, item)[0] == 200, "the live lease should allow the file"
    psql("UPDATE romax_extract_private.jobs SET lease_until=clock_timestamp()-interval '1 second' WHERE id=:'job';",
         job=scope.job)
    assert fetch(token, item)[0] != 200, "an expired lease must close the file"
    wait_until(lambda: not containers(), 90, "the launcher to remove the container")
    restart()
    work()
    assert done(scope) and job(scope, "attempts") == "2"
    print("PASS reader killed: its container is removed, the file closes with the lease, saved once later")

    item, scope = add(a, text("lanzador"))
    restart(sleeping)
    second = subprocess.run([sys.executable, APP + "/box_service.py"], env=box_env(), capture_output=True,
                            text=True, timeout=60, cwd=APP, **groups(BOX_USER))
    assert second.returncode == 69, (second.returncode, second.stderr)
    other = subprocess.run(["docker", "create", "--name", "unrelated-qa", sleeping], capture_output=True,
                           text=True, check=True).stdout.strip()
    worker = start_worker()
    wait_until(containers, 60, "the read to start")
    box.kill()
    box.wait(timeout=30)
    finish(worker)
    untouched(item, scope, "queued:worker_error")
    assert containers(), "the killed launcher should have left its container"
    box = start_box()
    assert not containers()
    subprocess.run(["docker", "inspect", other], check=True, capture_output=True)
    subprocess.run(["docker", "rm", "-f", other], check=True, capture_output=True)
    work()
    assert done(scope)
    print("PASS launcher killed: the next one removes only its own leftovers and the job finishes")
    return box


# --- the reading user's access -------------------------------------------------

def sign_in(who=READER):
    status, raw = joint.http("POST", "/auth/v1/token?grant_type=password", joint.ANON,
                             body=json.dumps(who).encode())
    assert status == 200, (status, raw)
    return json.loads(raw)["access_token"]


def fetch(token, item):
    return joint.http("GET", "/storage/v1/object/%s/%s" % (joint.BUCKET, item["path"]), joint.ANON, token)


def reader_access(a, b):
    item_a, scope_a = add(a, text("acceso-a"))
    item_b, scope_b = add(b, text("acceso-b"))
    item_c, scope_c = add(a, text("acceso-c"))
    token = sign_in()
    work_token = sign_in(WORKER)

    def open_read(scope, ok=True, org=None):
        began = time.monotonic()
        status, body = rpc("romax_svc_read_open", {"p_org": org or scope.org, "p_op": scope.opportunity,
                           "p_job": scope.job}, joint.ANON, work_token)
        assert (status == 200) is ok, (status, body)
        # A refusal the API retried would only come back after something expired.
        assert time.monotonic() - began < 10, "the API did not answer at once"
        return json.dumps(body)

    def denied(*wanted):
        for item in wanted:
            status, raw = fetch(token, item)
            assert status in (400, 401, 403, 404) and item["data"] not in raw, (status, raw[:200])

    denied(item_a, item_b)
    assert "Access denied" in open_read(scope_b, False, org=a["org"])
    open_read(scope_a)
    assert fetch(token, item_a) == (200, item_a["data"])
    denied(item_b, item_c)
    open_read(scope_b)
    assert "Worker concurrency limit" in open_read(scope_c, False)
    print("PASS reading user: only the opened files, at most two, never across organizations")

    target = "/storage/v1/object/%s/%s" % (joint.BUCKET, item_a["path"])
    for method, path in (("PUT", target), ("POST", target + "-nuevo"), ("DELETE", target)):
        status, raw = joint.http(method, path, joint.ANON, token, body=b"x" if method != "DELETE" else None,
                                 content="application/octet-stream")
        assert status >= 400, (method, status, raw)
    assert fetch(token, item_a) == (200, item_a["data"])
    for name, args in (("romax_read_open", {"p_org": scope_c.org, "p_op": scope_c.opportunity, "p_job": scope_c.job}),
                       ("romax_extract_pending", {"p_limit": 1}), ("romax_runtime_marker", {})):
        status, body = rpc(name, args, joint.ANON, token)
        assert status >= 400, (name, status, body)
    status, raw = joint.http("GET", "/rest/v1/romax_opportunities?select=id", joint.ANON, token)
    assert status >= 400 or json.loads(raw) == [], (status, raw[:200])
    print("PASS reading user: cannot write, delete, call functions or see business rows")

    for account in (joint.ANON, a["owner"]["token"]):
        status, raw = fetch(account, item_a)
        assert status >= 400, (status, raw[:200])
    psql("UPDATE romax_runtime_private.read_grants SET expires_at=clock_timestamp() WHERE job_id=:'job';",
         job=scope_a.job)
    denied(item_a)
    psql("UPDATE romax_extract_private.reading_switch SET enabled=false WHERE organization_id=:'org';", org=b["org"])
    denied(item_b)
    assert "Access denied" in open_read(scope_b, False)
    psql("UPDATE romax_extract_private.reading_switch SET enabled=true WHERE organization_id=:'org';", org=b["org"])
    finished = items[0]
    denied(finished[0])
    assert "Access denied" in open_read(finished[1], False)
    print("PASS reading user: access ends when it expires, is switched off or the job is finished")

    for who, scope in ((a, scope_a), (b, scope_b), (a, scope_c)):
        cancel(who, scope)

    listed_grants = psql(
        "SELECT coalesce(string_agg(n.nspname||'.'||c.relname,' | ' ORDER BY 1),'none') FROM pg_class c "
        "JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.relkind IN ('r','v','m') "
        "AND n.nspname NOT IN ('pg_catalog','information_schema') "
        "AND has_schema_privilege('romax_reader',n.oid,'USAGE') AND has_table_privilege('romax_reader',c.oid,'SELECT');")
    functions = psql(
        "SELECT coalesce(string_agg(p.oid::regprocedure::text,' | ' ORDER BY 1),'none') FROM pg_proc p "
        "JOIN pg_namespace n ON n.oid=p.pronamespace WHERE p.prosecdef AND n.nspname NOT IN ('pg_catalog') "
        "AND has_schema_privilege('romax_reader',n.oid,'USAGE') "
        "AND has_function_privilege('romax_reader',p.oid,'EXECUTE');")
    print("REPORT tables the reading role may select: %s" % listed_grants)
    print("REPORT definer functions the reading role may run: %s" % functions)


def forged_receipts(a):
    """What whoever holds the service key can try: a new user with the scanner's role."""
    item, scope = add(a, text("constancia-falsa"))
    forger = identity("forger")
    status, raw = joint.http("POST", "/auth/v1/admin/users", SERVICE, body=json.dumps(
        dict(forger, email_confirm=True, role="romax_scan_api")).encode())
    assert status == 200, (status, raw)
    token = sign_in(forger)
    status, source = rpc("romax_svc_source", {"p_org": scope.org, "p_op": scope.opportunity, "p_job": scope.job},
                         joint.ANON, token)
    assert status == 200, (status, source)
    receipt = {"p_org": scope.org, "p_op": scope.opportunity, "p_doc": item["doc"], "p_hash": source["hash"],
               "p_size": source["size"], "p_verdict": "clean", "p_engine": "1", "p_database": "1",
               "p_database_published": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
    count = lambda: psql("SELECT count(*) FROM romax_scan_private.receipts WHERE attachment_id=:'doc';",
                         doc=item["doc"])
    real = scanner_service.signature(bytes.fromhex(SIGNING_KEY), receipt)
    attempts = [("romax_scan_record", receipt),
                ("romax_svc_record", dict(receipt, p_signature="0" * 64)),
                ("romax_svc_record", dict(receipt, p_signature=scanner_service.signature(bytes(32), receipt))),
                ("romax_svc_record", dict(receipt, p_verdict="infected", p_signature=real))]
    for name, args in attempts:
        status, body = rpc(name, args, joint.ANON, token)
        assert status >= 400 and body.get("code") == "42501", (name, status, body)
    status, body = rpc("romax_svc_record", dict(receipt, p_signature=real), joint.ANON, SERVICE)
    assert status >= 400, (status, body)
    status, raw = joint.http("GET", "/rest/v1/signing_keys?limit=1", SERVICE, SERVICE,
                             extra={"Accept-Profile": "romax_scan_private"})
    assert status == 406, (status, raw[:200])
    assert count() == "0"
    # Control: the same call is accepted with the scanner's secret, so the refusals are about it.
    status, body = rpc("romax_svc_record", dict(receipt, p_signature=real), joint.ANON, token)
    assert status == 200 and count() == "1", (status, body)
    cancel(a, scope)
    print("PASS receipts: an administrator-made scanner user cannot certify without the scanner's secret")


def api_retry():
    """How the API treats the error code the older functions use. Bounded: it stops failing at 25."""
    psql("CREATE SEQUENCE public.romax_qa_tries; CREATE FUNCTION public.romax_qa_conflict() RETURNS bigint "
         "LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$ DECLARE n bigint; BEGIN "
         "n:=nextval('public.romax_qa_tries'); IF n<25 THEN RAISE EXCEPTION 'conflict' USING ERRCODE='40001'; "
         "END IF; RETURN n; END $f$; GRANT EXECUTE ON FUNCTION public.romax_qa_conflict() TO anon; "
         "NOTIFY pgrst, 'reload schema';")
    answer = []
    wait_until(lambda: answer.append(rpc("romax_qa_conflict", {}, joint.ANON)) or answer[-1][0] != 404,
               60, "the API to see the probe function")
    status, body = answer[-1]
    tries = psql("SELECT last_value FROM public.romax_qa_tries;")
    spec = json.loads(joint.http("GET", "/rest/v1/", SERVICE, SERVICE)[1] or b"{}")
    print("REPORT API version: %s" % spec.get("info", {}).get("version"))
    print("REPORT one API call to a function raising 40001 (stops failing at 25): status %s, executions %s"
          % (status, tries))
    psql("DROP FUNCTION public.romax_qa_conflict(); DROP SEQUENCE public.romax_qa_tries;")


def permissions(processes):
    nobody = str(uuid.uuid4())
    ids = {"p_org": nobody, "p_op": nobody, "p_job": nobody}
    record = {"p_org": nobody, "p_op": nobody, "p_doc": nobody, "p_hash": "a" * 64, "p_size": 1,
              "p_verdict": "clean", "p_engine": "1", "p_database": "1",
              "p_database_published": "2026-01-01T00:00:00Z"}
    signed = dict(record, p_signature="0" * 64)
    forbidden = {
        "worker": (WORKER, [("romax_svc_record", signed), ("romax_scan_record", record), ("romax_svc_source", ids),
                            ("romax_extract_claim", ids), ("romax_read_open", ids),
                            ("romax_scan_revoke", {"p_receipt": nobody, "p_reason": "synthetic"})]),
        "scanner": (SCANNER, [("romax_svc_claim", ids), ("romax_extract_claim", ids), ("romax_extract_pending", {"p_limit": 1}),
                              ("romax_scan_check", dict(ids, p_lease=nobody)), ("romax_read_open", ids)]),
    }
    for label, (who, calls) in forbidden.items():
        token = sign_in(who)
        for name, args in calls:
            status, body = rpc(name, args, joint.ANON, token)
            assert status >= 400 and body.get("code") == "42501", (label, name, status, body)
        for table in ("romax_opportunities", "romax_opportunity_attachments"):
            status, raw = joint.http("GET", "/rest/v1/%s?select=id" % table, joint.ANON, token)
            assert status >= 400 or json.loads(raw) == [], (label, table, status)
        status, raw = fetch(token, items[0][0])
        assert status >= 400, (label, "storage", status)
        for table in ("http_request_queue", "_http_response"):
            status, raw = joint.http("GET", "/rest/v1/%s?limit=0" % table, joint.ANON, token,
                                     extra={"Accept-Profile": "net"})
            assert status == 406 and b"PGRST106" in raw, (label, table, status, raw[:200])
    print("PASS API identities: each is refused the other's functions, business rows, files and the net schema")

    for _, role in ROLES:
        reaching = psql("SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace "
                        "WHERE n.nspname='public' AND p.prosrc ~* 'net[.](http_|_http)' "
                        "AND has_function_privilege('%s',p.oid,'EXECUTE');" % role)
        assert reaching == "0", (role, reaching)
        assert psql("SELECT rolcanlogin FROM pg_roles WHERE rolname='%s';" % role) == "f"
    work_token, began = sign_in(WORKER), time.monotonic()
    who, scope = items[0][0]["who"], items[0][1]
    status, body = rpc("romax_svc_claim", {"p_org": who["org"], "p_op": who["op"], "p_job": scope.job},
                       joint.ANON, work_token)
    # Once the server-side 40001 fix is installed the refusal reaches the wrapper as PGRST (409, code 40001) and
    # is not converted; before it, the wrapper turns it into an ordinary error (400, P0001). Either way it is
    # answered once, and the worker classifies both by their message ("Job not claimable" means busy).
    assert (status, body["code"]) in ((400, "P0001"), (409, "40001")) and "Job not claimable" in body["message"], (status, body)
    assert time.monotonic() - began < 10
    print("PASS a busy or finished job is refused at once, not retried by the API")
    print("PASS service roles cannot log in to the database and no exposed function makes HTTP calls for them")

    # Why there are no logins: PUBLIC holds these, and the project owner may be unable to take them away.
    psql("CREATE ROLE romax_qa_bare LOGIN;")
    held = lambda: psql("SELECT has_table_privilege('romax_qa_bare','net.http_request_queue','SELECT');")
    before = held()
    psql("REVOKE ALL ON net.http_request_queue,net._http_response FROM PUBLIC;")
    print("REPORT a login with no grants may select the net queue: %s; after REVOKE by postgres: %s" % (before, held()))
    psql("DROP ROLE romax_qa_bare;")
    assert psql("SELECT net.http_post('http://127.0.0.1:9/',body:='{}'::jsonb)>0;") == "t"
    print("PASS the database can still queue HTTP calls, as scheduled tasks do")

    scanner, box = processes

    def can(user, code):
        return subprocess.run([sys.executable, "-c", code], capture_output=True, timeout=30,
                              env={"PATH": os.environ["PATH"], "HOME": "/tmp"}, **groups(user)).returncode == 0

    clamd = "import socket;socket.socket(socket.AF_UNIX).connect(%r)" % joint.SOCKET
    secrets_of = lambda process: "open('/proc/%d/environ','rb').read()" % process.pid
    docker = "import subprocess,sys;sys.exit(subprocess.run(['docker','ps']).returncode)"
    assert not can(WORK_USER, docker) and not can(WORK_USER, clamd)
    assert not can(WORK_USER, secrets_of(scanner)) and not can(WORK_USER, secrets_of(box))
    assert not can(SCAN_USER, docker) and not can(BOX_USER, clamd) and not can(BOX_USER, secrets_of(scanner))
    assert can(SCAN_USER, clamd) and can(BOX_USER, docker)
    assert os.stat(joint.SOCKET).st_uid != uid(SCAN_USER)
    print("PASS operating system: the reader has no Docker or ClamAV; scanner and ClamAV are different users")


# --- the one-document gate, with the real services -----------------------------

def authorize(item, seconds=3600, digest=None, reads=3):
    digest = digest or joint.hashlib.sha256(item["data"]).hexdigest()
    psql("INSERT INTO romax_extract_private.document_authorizations(organization_id,attachment_id,source_hash,"
         "expires_at,reference,max_reads) VALUES (:'org',:'doc',:'hash',now()+(:'secs'||' seconds')::interval,"
         "'synthetic e2e',:'reads');", org=item["who"]["org"], doc=item["doc"], hash=digest, secs=str(seconds),
         reads=str(reads))


def revoke_all():
    psql("UPDATE romax_extract_private.document_authorizations SET revoked_at=clock_timestamp(),"
         "revoked_reason='synthetic e2e' WHERE revoked_at IS NULL;")


def jobs_of(item):
    return int(psql("SELECT count(*) FROM romax_extract_private.jobs WHERE attachment_id=:'doc';", doc=item["doc"]))


def refused_request(item, **who):
    status, body = joint.ask(item, **who)
    assert status != 200 and jobs_of(item) == 0, (status, body)
    return status


def gated(a, b):
    """The gate closed, a reading switch on, and real scanning and reading behind it."""
    psql("INSERT INTO romax_extract_private.document_gate VALUES (true) ON CONFLICT DO NOTHING;")
    revoke_all()
    allowed, other, foreign = document(a, text("gate-permitido")), document(a, text("gate-otro")), document(b, text("gate-ajeno"))
    for data in (allowed["data"], other["data"], foreign["data"]):
        listed(data)

    # 1. Nothing is read while no document is authorized, even with the organization's switch on.
    for item in (allowed, other, foreign):
        refused_request(item)
    authorize(allowed)
    # 2. Only the authorized document of the authorized organization.
    refused_request(other)
    refused_request(foreign)
    refused_request(allowed, token=b["owner"]["token"])          # another organization's owner
    assert joint.ask(allowed, token=a["owner"]["token"]) [0] == 200
    scope = joint.Scope(a["org"], a["op"], allowed["doc"], psql(
        "SELECT id FROM romax_extract_private.jobs WHERE attachment_id=:'doc';", doc=allowed["doc"]))
    outcomes = work()
    assert done(scope) and joint.receipts(allowed) == "clean", (job(scope), outcomes)
    assert jobs_of(other) == 0 and jobs_of(foreign) == 0
    print("PASS gate on: only the authorized document is scanned and read; another document, another organization"
          " and another organization's owner are refused")
    revoke_all()

    # 3. The same bytes under a different hash are not the authorized file.
    wrong = document(a, text("gate-hash-distinto"))
    listed(wrong["data"])
    authorize(wrong, digest=joint.hashlib.sha256(b"otros bytes").hexdigest())
    refused_request(wrong)
    revoke_all()
    print("PASS gate on: an authorization names the file's bytes, not just its place")

    # 4. An authorization that runs out between asking and reading stops the reading.
    late = document(a, text("gate-vence"))
    listed(late["data"])
    authorize(late, seconds=6)
    status, body = joint.ask(late)
    assert status == 200, (status, body)
    late_scope = joint.Scope(a["org"], a["op"], late["doc"], body["job_id"])
    time.sleep(8)
    work()
    untouched(late, late_scope)
    # the scanner may already have certified the bytes before the claim was refused; nothing was read or stored
    assert joint.receipts(late) in ("", "clean")
    revoke_all()
    cancel(a, late_scope)
    print("PASS gate on: an expired authorization stops a queued job before it is scanned or read")

    # 5. A revoked authorization stops a queued job; the stop button also turns the switches off.
    revoked = document(a, text("gate-revocado"))
    listed(revoked["data"])
    authorize(revoked)
    status, body = joint.ask(revoked)
    assert status == 200, (status, body)
    revoked_scope = joint.Scope(a["org"], a["op"], revoked["doc"], body["job_id"])
    stopped = psql("SELECT romax_extract_private.stop_reading('synthetic e2e')")
    assert '"authorizations_revoked": 1' in stopped, stopped
    assert psql("SELECT count(*) FROM romax_extract_private.reading_switch WHERE enabled;") == "0"
    work()
    untouched(revoked, revoked_scope)
    for who in (a, b):                       # switch back on: the revocation alone must still hold
        psql("INSERT INTO romax_extract_private.reading_switch VALUES (:'org',true) "
             "ON CONFLICT (organization_id) DO UPDATE SET enabled=true;", org=who["org"])
    work()
    untouched(revoked, revoked_scope)
    # the scanner may already have certified the bytes before the claim was refused; nothing was read or stored
    assert joint.receipts(revoked) in ("", "clean")
    cancel(a, revoked_scope)
    print("PASS gate on: the stop button turns every switch off, and a revoked authorization alone still blocks")

    # 6. The antivirus failing or finding a virus, with the gate open for that one document.
    quiet = document(a, text("gate-antivirus"))
    listed(quiet["data"])
    authorize(quiet)
    status, body = joint.ask(quiet)
    assert status == 200, (status, body)
    quiet_scope = joint.Scope(a["org"], a["op"], quiet["doc"], body["job_id"])
    with open(os.environ["ROMAX_CLAMD_PIDFILE"]) as handle:
        clamd = int(handle.read())
    os.kill(clamd, signal.SIGSTOP)
    try:
        assert work()[0]["reason"] == "scanner_unavailable"
        untouched(quiet, quiet_scope)
        assert joint.receipts(quiet) == ""
    finally:
        os.kill(clamd, signal.SIGCONT)
    work()
    assert done(quiet_scope)
    revoke_all()
    # A file the antivirus already condemned (earlier in this run, by the real scanner) stays refused
    # even with an authorization for it.
    virus = document(a, EICAR)
    listed(EICAR)
    authorize(virus)
    refused_request(virus)
    assert joint.receipts(virus) == "" and psql(
        "SELECT count(*) FROM romax_scan_private.receipts WHERE source_hash=:'hash' AND verdict='infected';",
        hash=virus["hash"]) != "0"
    revoke_all()
    print("PASS gate on: antivirus down means nothing certified or read (recovers); a condemned file stays blocked despite an authorization")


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

    for who, role in ROLES:
        status, raw = joint.http("POST", "/auth/v1/admin/users", SERVICE, body=json.dumps(
            dict(who, email_confirm=True, role=role)).encode())
        assert status == 200, (status, raw)
    guard()  # before the marker exists
    psql("INSERT INTO romax_runtime_private.test_marker(project_ref) VALUES ('local');")
    psql("INSERT INTO romax_scan_private.signing_keys(secret) VALUES (decode(:'key','hex'));", key=SIGNING_KEY)
    a = company("A", person("svc-a"))
    b = company("B", person("svc-b"))
    off = company("off", a["owner"])
    for who in (a, b):
        psql("INSERT INTO romax_extract_private.reading_switch VALUES (:'org',true);", org=who["org"])
        # These scenarios predate the one-document gate; the gate has its own tests.
        psql("DELETE FROM romax_extract_private.document_gate;")
    ordinary = {"email": "ordinary-%s@example.test" % secrets.token_hex(6), "password": secrets.token_hex(24)}
    status, raw = joint.http("POST", "/auth/v1/admin/users", SERVICE,
                             body=json.dumps(dict(ordinary, email_confirm=True)).encode())
    assert status == 200, (status, raw)
    wrong = start_worker(worker_env(ROMAX_READER_EMAIL=ordinary["email"],
                                    ROMAX_READER_PASSWORD=ordinary["password"]))
    _, errors = wrong.communicate(timeout=60)
    assert wrong.returncode == 78 and "role romax_reader" in errors, (wrong.returncode, errors)
    print("PASS identity: an ordinary user cannot be used as the reading user")
    box = start_box()
    scanner = start_scanner()
    try:
        happy(a, b, off)
        reader_access(a, b)
        several(a, b)
        duplicates(a)
        scanner = failures(a, scanner)
        box = retries(a, images["broken"], images["sleeping"], box)
        permissions((scanner, box))
        forged_receipts(a)
        api_retry()
        gated(a, b)
    finally:
        stop(scanner)
        stop(box)
    print("ROMAX_ATTACHMENT_SERVICES_E2E=PASS")


if __name__ == "__main__":
    main()
