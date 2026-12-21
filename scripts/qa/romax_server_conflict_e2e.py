"""The conflicts of the server-called functions, through the API of a disposable stack.

    python3 romax_server_conflict_e2e.py before   without the fix: retries and late execution
    python3 romax_server_conflict_e2e.py after    with it: one answer, one execution, no late effect
    python3 romax_server_conflict_e2e.py rolled   after the rollback: definitions equal to the first ones

Synthetic data only. Local database only.
"""
import json
import subprocess
import sys
import time
import uuid

from romax_conflict_e2e import DB, call, container, executions, psql, sql_file, version, wait_for_api

SAVED = "/tmp/romax-server-conflict-definitions.json"
HASH, CONFIG, OTHER = "a" * 64, "b" * 64, "c" * 64
CONNECTED = "2026-01-01T00:00:00+00:00"
XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"

FUNCTIONS = (
    "romax_docs_private.claim_downloads(uuid,uuid,uuid,timestamptz,uuid[])",
    "romax_docs_private.finish_download(uuid,uuid,uuid,timestamptz,uuid,uuid,text,bigint,text)",
    "romax_docs_private.unscanned_access(uuid,uuid,uuid,uuid,boolean,boolean,uuid,text)",
    "public.romax_gmail_ai_apply_core(uuid,uuid,uuid,jsonb)",
    "public.romax_ai_shadow_add_items(uuid,uuid,uuid,jsonb,integer,integer,text,boolean)",
    "romax_extract_private.enqueue(uuid,uuid,uuid,uuid,text,text,uuid,boolean,boolean)",
    "romax_extract_private.claim(uuid,uuid,uuid)",
    "romax_extract_private.finish(uuid,uuid,uuid,uuid,text,text,text,jsonb,jsonb)",
    "romax_extract_private.cancel(uuid,uuid,uuid,uuid)",
    "romax_extract_private.assert_source(romax_extract_private.jobs)",
)


class World:
    """One synthetic organization with what each server function needs. tag keeps runs apart."""

    def __init__(self, tag):
        self.tag = tag
        psql("DELETE FROM romax_extract_private.document_gate")  # these cases predate the one-document gate
        self.org, self.owner, self.op = self.id(1), self.id(2), self.id(3)
        sql_file("""
INSERT INTO auth.users(id,email) VALUES ('{owner}','server-conflict-{tag}@example.test');
INSERT INTO public.organizations(id,name,organization_type,status)
 VALUES ('{org}','Synthetic server conflict {tag}','provider_company','active');
INSERT INTO public.organization_members(organization_id,user_id,role,is_active) VALUES ('{org}','{owner}','owner',true);
INSERT INTO public.romax_gmail_connections(organization_id,status,mailbox_email,refresh_ciphertext,connected_by,connected_at)
 VALUES ('{org}','connected','mailbox-{tag}@example.test','synthetic','{owner}','{at}');
INSERT INTO public.romax_opportunities(id,organization_id,subject,source_system,source_thread_id,source_message_id)
 VALUES ('{op}','{org}','Synthetic server conflict','gmail','thread-{tag}','source-{tag}');
""".format(owner=self.owner, org=self.org, op=self.op, tag=tag, at=CONNECTED))

    def id(self, n):
        return "5e%d00000-0000-4000-8000-%012d" % (self.tag, n)

    def document(self, n, stored=False, mime="application/pdf"):
        """An attachment known by metadata, or already in quarantine with its private object."""
        doc, attempt = self.id(100 + n), self.id(200 + n)
        sql_file("""
INSERT INTO public.romax_opportunity_attachments(id,organization_id,opportunity_id,source_system,source_message_id,
 source_attachment_id,source_locator_kind,source_received_at,source_direction,discovered_by,filename,mime_type,size_bytes)
VALUES ('{doc}','{org}','{op}','gmail','message-{n}','attachment-{n}','attachment_id','{at}','incoming','{owner}',
 'synthetic-{n}','{mime}',1024);
""".format(doc=doc, org=self.org, op=self.op, n=n, at=CONNECTED, owner=self.owner, mime=mime))
        if stored:
            path = "quarantine/%s/%s/%s/%s" % (self.org, self.op, doc, attempt)
            sql_file("""
UPDATE public.romax_opportunity_attachments SET availability_status='quarantined',processing_status='downloaded',
 scan_status='pending',checksum_sha256='{hash}' WHERE id='{doc}';
INSERT INTO romax_docs_private.download_attempts(id,organization_id,opportunity_id,attachment_id,actor_id,connection_at,
 lease_until,object_path,state,checksum_sha256,size_bytes,finished_at)
VALUES ('{attempt}','{org}','{op}','{doc}','{owner}','{at}',now(),'{path}','quarantined','{hash}',1024,now());
INSERT INTO storage.objects(bucket_id,name,metadata)
 VALUES ('romax-request-attachments','{path}',jsonb_build_object('size',1024));
-- Where the scan-receipt gate is installed, a file needs a current clean receipt to be claimed.
DO $gate$ BEGIN IF to_regclass('romax_scan_private.receipts') IS NOT NULL THEN
 INSERT INTO romax_scan_private.receipts(organization_id,opportunity_id,attachment_id,source_attempt_id,source_hash,
  source_size,verdict,engine_version,database_version,database_published_at)
 VALUES ('{org}','{op}','{doc}','{attempt}','{hash}',1024,'clean','1.0.0','1',now());
END IF; END $gate$;
""".format(hash=HASH, doc=doc, attempt=attempt, org=self.org, op=self.op, owner=self.owner, at=CONNECTED, path=path))
        return doc

    # --- arguments ------------------------------------------------------------

    def scope(self):
        return {"p_org": self.org, "p_opportunity": self.op, "p_actor": self.owner}

    def claim_download(self, doc):
        return dict(self.scope(), p_connection_at=CONNECTED, p_ids=[doc])

    def finish_download(self, doc, attempt, error):
        return dict(self.scope(), p_connection_at=CONNECTED, p_attachment=doc, p_attempt=attempt, p_hash=None,
                    p_size=None, p_error=error)

    def unscanned(self, doc, commit, attempt=None, digest=None):
        return dict(self.scope(), p_attachment=doc, p_ack=True, p_commit=commit, p_attempt=attempt, p_hash=digest)

    def enqueue(self, doc, again=False):
        return {"p_org": self.org, "p_op": self.op, "p_actor": self.owner, "p_doc": doc, "p_parser": "synthetic-v1",
                "p_config": CONFIG, "p_request": str(uuid.uuid4()), "p_ack": True, "p_reprocess": again}

    def job(self, job):
        return {"p_org": self.org, "p_op": self.op, "p_job": job}

    def finish_job(self, job, lease, digest=HASH):
        return dict(self.job(job), p_lease=lease, p_source_hash=digest, p_status="failed", p_reason="worker_error",
                    p_evidence=[], p_candidates=[])


def ok(rpc, args):
    status, body, _ = call(rpc, args, "service")
    assert status in (200, 204), (rpc, status, body)
    return body


def lease_job(world, message, seconds):
    """A queued mail claimed by the worker, with a lease of the given length."""
    ok("romax_gmail_ai_enqueue", {"p_org": world.org, "p_message": message, "p_thread": message})
    row = ok("romax_gmail_ai_claim", {"p_org": world.org, "p_limit": 1})[0]
    psql("UPDATE public.romax_gmail_ai_queue SET lease_until=clock_timestamp()+interval '%d seconds' WHERE id='%s'"
         % (seconds, row["id"]))
    return row


def apply_args(world, row):
    return {"p_org": world.org, "p_job": row["id"], "p_token": row["lease_token"], "p_decision": {
        "action": "alert", "reason": "synthetic_check", "classifier_version": "synthetic", "evidence": [],
        "references": [], "intent": None}}


def apply_while_the_lease_runs_out(world, message):
    """The only way this conflict happens: the lease is alive at the start and gone at the end."""
    row = lease_job(world, message, 3)
    holder = subprocess.Popen(["psql", DB, "-q", "-c",
                               "BEGIN; SELECT 1 FROM public.organizations WHERE id='%s' FOR UPDATE; "
                               "SELECT pg_sleep(6); COMMIT;" % world.org], stdout=subprocess.DEVNULL)
    time.sleep(1)
    answer = call("romax_gmail_ai_apply", apply_args(world, row), "service", timeout=30)
    holder.wait()
    return row, answer


def scenario(world):
    """Runs every normal path and returns the calls that must now be refused."""
    pending, finished = world.document(1), world.document(2)
    released = world.document(3, stored=True)

    claimed = ok("romax_claim_attachment_downloads", world.claim_download(pending))["claims"]
    assert len(claimed) == 1
    attempt = ok("romax_claim_attachment_downloads", world.claim_download(finished))["claims"][0]["attempt"]
    assert ok("romax_finish_attachment_download",
              world.finish_download(finished, attempt, "remote_error"))["status"] == "failed"
    prepared = ok("romax_unscanned_document_access", world.unscanned(released, False))
    assert ok("romax_unscanned_document_access", world.unscanned(released, True, prepared["attempt"],
                                                                 HASH))["status"] == "released_unscanned"

    run = psql("INSERT INTO public.romax_ai_shadow_runs(organization_id,kind,seed,window_start,window_end,quotas,"
               "model,prompt_version,created_by) VALUES ('%s','pilot','syntheticseed',now()-interval '10 days',"
               "now()-interval '2 days','{}','synthetic','v1','%s') RETURNING id" % (world.org, world.owner))
    run = run.splitlines()[0]
    sample = {"p_org": world.org, "p_actor": world.owner, "p_run": run, "p_items": [], "p_expected": 0,
              "p_position": 5, "p_pool": HASH, "p_done": False}
    ok("romax_ai_shadow_add_items", sample)

    # Leases of an earlier scenario must not occupy the two global extraction slots.
    psql("UPDATE romax_extract_private.jobs SET lease_until=clock_timestamp()-interval '1 second' "
         "WHERE status='running'")
    docs = [world.document(n, stored=True, mime=XLSX if n % 2 else "application/pdf") for n in range(10, 21)]
    jobs = [ok("romax_extract_enqueue", world.enqueue(doc))["job_id"] for doc in docs[:10]]
    running, waiting, altered, ended = jobs[:4]
    lease = ok("romax_extract_claim", world.job(running))["lease"]
    psql("UPDATE romax_extract_private.jobs SET lease_until=clock_timestamp()+interval '1 hour' WHERE id='%s'" % running)
    # A newer quarantined copy of the same file: the queued job no longer points at the current source.
    newer = str(uuid.uuid4())
    path = "quarantine/%s/%s/%s/%s" % (world.org, world.op, docs[2], newer)
    sql_file("""
INSERT INTO romax_docs_private.download_attempts(id,organization_id,opportunity_id,attachment_id,actor_id,connection_at,
 lease_until,object_path,state,checksum_sha256,size_bytes,finished_at)
VALUES ('%s','%s','%s','%s','%s','%s',now(),'%s','quarantined','%s',1024,now());
INSERT INTO storage.objects(bucket_id,name,metadata)
 VALUES ('romax-request-attachments','%s',jsonb_build_object('size',1024));
""" % (newer, world.org, world.op, docs[2], world.owner, CONNECTED, path, HASH, path))
    psql("UPDATE romax_extract_private.jobs SET status='failed',error_code='worker_error',finished_at=now() "
         "WHERE id='%s'" % ended)
    ok("romax_extract_enqueue", world.enqueue(docs[10]))  # the tenth pending job of the organization
    spare = world.document(21, stored=True)

    return [
        ("romax_claim_attachment_downloads", world.claim_download(pending), "Download already reserved"),
        ("romax_finish_attachment_download", world.finish_download(finished, attempt, "source_changed"),
         "Download reservation expired or superseded"),
        ("romax_unscanned_document_access", world.unscanned(released, True, prepared["attempt"], OTHER),
         "Document changed"),
        ("romax_ai_shadow_add_items", sample, "sampling moved meanwhile"),
        ("romax_extract_enqueue", world.enqueue(docs[0], again=True), "Extraction already active"),
        ("romax_extract_enqueue", world.enqueue(spare), "Extraction queue limit"),
        ("romax_extract_claim", world.job(running), "Job not claimable"),
        ("romax_extract_claim", world.job(waiting), "Worker concurrency limit"),
        ("romax_extract_claim", world.job(altered), "Source changed"),
        ("romax_extract_finish", world.finish_job(running, lease, OTHER), "Source hash mismatch"),
        ("romax_extract_finish", world.finish_job(running, str(uuid.uuid4())), "Stale extraction lease"),
        ("romax_extract_cancel", dict(world.job(ended), p_actor=world.owner), "Job already terminal"),
    ], {"running": running, "lease": lease, "pending": pending}


def data(world):
    org = world.org
    return psql("SELECT " + " || ".join(
        "(SELECT coalesce(md5(string_agg(t::text,'' ORDER BY t::text)),'-') FROM %s t WHERE %s)" % (table, where)
        for table, where in (
            ("public.romax_opportunity_attachments", "organization_id='%s'" % org),
            ("romax_docs_private.download_attempts", "organization_id='%s'" % org),
            ("romax_docs_private.attachment_events", "organization_id='%s'" % org),
            ("romax_extract_private.jobs", "organization_id='%s'" % org),
            ("romax_extract_private.receipts", "organization_id='%s'" % org),
            ("public.romax_ai_shadow_runs", "organization_id='%s'" % org),
            ("public.romax_gmail_ai_queue", "organization_id='%s'" % org),
            ("public.romax_gmail_ai_alerts", "organization_id='%s'" % org),
            ("public.romax_gmail_ai_decisions", "organization_id='%s'" % org))))


def restart_api():
    subprocess.run(["docker", "restart", container("rest")], check=True, capture_output=True)
    wait_for_api()


def late_executions(world, names):
    """The caller gives up after 2 s; what happens when the blocking lease ends 5 s after the call?"""
    doc = names["pending"]
    psql("UPDATE romax_docs_private.download_attempts SET lease_until=clock_timestamp()+interval '5 seconds' "
         "WHERE attachment_id='%s' AND state='leased'" % doc)
    attempts = lambda: int(psql("SELECT count(*) FROM romax_docs_private.download_attempts "
                                "WHERE attachment_id='%s'" % doc))
    before = attempts()
    first = call("romax_claim_attachment_downloads", world.claim_download(doc), "service", timeout=2)
    time.sleep(8)
    reserved = attempts() - before

    job = names["running"]
    psql("UPDATE romax_extract_private.jobs SET lease_until=clock_timestamp()+interval '5 seconds' WHERE id='%s'" % job)
    tries = lambda: int(psql("SELECT attempts FROM romax_extract_private.jobs WHERE id='%s'" % job))
    before = tries()
    second = call("romax_extract_claim", world.job(job), "service", timeout=2)
    time.sleep(8)
    return first, reserved, second, tries() - before


def definitions():
    return {fn: {"definition": psql("SELECT pg_get_functiondef('%s'::regprocedure)" % fn),
                 "access": psql("SELECT prosecdef::text||'|'||coalesce(proacl::text,'')||'|'||proowner::regrole||'|'"
                                "||coalesce(proconfig::text,'') FROM pg_proc WHERE oid='%s'::regprocedure" % fn)}
            for fn in FUNCTIONS}


def before():
    print("REPORT PostgREST %s" % version())
    with open(SAVED, "w") as handle:
        json.dump(definitions(), handle)
    world = World(1)
    conflicts, names = scenario(world)
    for rpc, args, message in conflicts:
        earlier = executions(message)
        status, _, seconds = call(rpc, args, "service", timeout=6)
        count = executions(message) - earlier
        print("REPORT without the fix, %s (%s): status %s after %.0fs, %d executions for one call"
              % (rpc, message, status, seconds, count))
        assert count > 5, (rpc, message, count)
        restart_api()
    earlier = executions("lease lost")
    row, (status, body, seconds) = apply_while_the_lease_runs_out(world, "lease-before")
    count = executions("lease lost") - earlier
    print("REPORT without the fix, romax_gmail_ai_apply: status %s %s after %.0fs, %d execution(s) refused"
          % (status, body, seconds, count))
    assert status == 200 and body["outcome"] == "lease_lost" and count == 1, "this one ends by itself"
    first, reserved, second, tried = late_executions(world, names)
    print("REPORT without the fix, caller gone after 2s: %d download reservation(s) and %d extraction claim(s) "
          "executed afterwards" % (reserved, tried))
    assert first[0] is None and reserved == 1 and second[0] is None and tried == 1
    restart_api()
    print("PASS without the fix: endless repetitions, and two of them act after the caller gave up")


def after():
    version()
    wait_for_api()
    with open(SAVED) as handle:
        original = json.load(handle)
    for fn, now in definitions().items():
        assert now["access"] == original[fn]["access"], (fn, "owner, grants or security changed")
    print("PASS owner, grants, security and settings of the ten functions are unchanged")

    world = World(2)
    conflicts, names = scenario(world)
    print("PASS normal paths: reserve, finish, document access, sample, enqueue, claim")
    for rpc, args, message in conflicts:
        state, earlier = data(world), executions(message)
        for attempt in (1, 2):  # a caller that retries by itself is refused again, and nothing else happens
            status, body, seconds = call(rpc, args, "service")
            assert status == 409 and body["code"] == "40001" and body["message"] == message, (rpc, status, body)
            assert seconds < 10, (rpc, seconds)
        time.sleep(2)
        assert executions(message) - earlier == 2, (rpc, message, "executed more than once per call")
        assert data(world) == state, (rpc, message, "a refused call changed data")
        for who in (world.owner, None):
            status, body, _ = call(rpc, args, who)
            assert status in (401, 403) and body["code"] == "42501", (rpc, who, status, body)
        assert data(world) == state
        print("PASS %s (%s): 409 and 40001 once per call, no change; signed-in and anonymous refused" % (rpc, message))

    state, earlier = data(world), executions("lease lost")
    row, (status, body, seconds) = apply_while_the_lease_runs_out(world, "lease-after")
    assert status == 409 and body["code"] == "40001" and body["message"] == "lease lost", (status, body)
    assert executions("lease lost") - earlier == 1
    retried = dict(apply_args(world, row), p_decision={"action": "retry", "error_code": "internal"})
    assert ok("romax_gmail_ai_apply", retried) == {"outcome": "lease_lost"}, "what the worker does next"
    assert psql("SELECT state||':'||(SELECT count(*) FROM public.romax_gmail_ai_decisions d WHERE d.queue_id=q.id) "
                "FROM public.romax_gmail_ai_queue q WHERE id='%s'" % row["id"]) == "processing:0"
    print("PASS a lease that runs out mid-way writes nothing: 409, then the worker's retry says lease_lost")

    normal = lease_job(world, "normal", 180)
    assert ok("romax_gmail_ai_apply", apply_args(world, normal))["outcome"] == "applied"
    assert ok("romax_gmail_ai_apply", apply_args(world, normal))["outcome"] == "noop"
    print("PASS a mail is applied once; applying it again changes nothing")

    first, reserved, second, tried = late_executions(world, names)
    assert first[0] == 409 and second[0] == 409 and reserved == 0 and tried == 0, (first, reserved, second, tried)
    print("PASS refused at once, and nothing happens when the lease ends later")
    # Once the lease has ended, a new deliberate call works, once.
    assert len(ok("romax_claim_attachment_downloads", world.claim_download(names["pending"]))["claims"]) == 1
    assert ok("romax_extract_claim", world.job(names["running"]))["status"] == "running"
    print("PASS a later deliberate call succeeds")
    print("ROMAX_SERVER_CONFLICT_E2E=PASS")


def rolled():
    with open(SAVED) as handle:
        original = json.load(handle)
    assert definitions() == original
    print("PASS rollback: definitions, owner, grants and settings equal to the ones before the fix")


if __name__ == "__main__":
    {"before": before, "after": after, "rolled": rolled}[sys.argv[1]]()
