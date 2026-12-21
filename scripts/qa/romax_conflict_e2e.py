"""The four conflicts signed-in users can hit, through the API of a disposable stack.

    python3 romax_conflict_e2e.py before    without the fix: the retries are reproduced
    python3 romax_conflict_e2e.py after     with it: one answer, one execution, nothing overwritten
    python3 romax_conflict_e2e.py rolled    after the rollback: definitions equal to the first ones

Synthetic data only. Local database only.
"""
import base64
import hashlib
import hmac
import json
import os
import re
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
import uuid

API = "http://127.0.0.1:54321"
DB = "postgresql://postgres:postgres@127.0.0.1:54322/postgres"
SAVED = "/tmp/romax-conflict-definitions.json"

FUNCTIONS = (
    "public.romax_save_quote_draft(uuid,integer,jsonb,boolean)",
    "romax_sol2_private.save_review_core(uuid,uuid,integer,uuid,jsonb,uuid,jsonb)",
    "romax_extract_private.review_human(uuid,uuid,uuid,integer,uuid,integer,integer,uuid,text,jsonb,text,boolean)",
    "public.update_facility_management_internal_work_order_schedule"
    "(uuid,uuid,text,timestamptz,timestamptz,text,timestamptz,timestamptz)",
)


def env_of_stack():
    out = subprocess.run(["supabase", "status", "-o", "env"], capture_output=True, text=True, check=True).stdout
    return dict((k, v.strip('"')) for k, v in (line.split("=", 1) for line in out.splitlines() if "=" in line))


STACK = env_of_stack()


def psql(sql):
    return subprocess.run(["psql", DB, "-v", "ON_ERROR_STOP=1", "-Atc", sql], capture_output=True, text=True,
                          check=True).stdout.strip()


def token(user):
    part = lambda value: base64.urlsafe_b64encode(json.dumps(value).encode()).rstrip(b"=").decode()
    body = part({"alg": "HS256", "typ": "JWT"}) + "." + part(
        {"sub": user, "role": "authenticated", "aud": "authenticated", "exp": int(time.time()) + 3600})
    signature = hmac.new(STACK["JWT_SECRET"].encode(), body.encode(), hashlib.sha256).digest()
    return body + "." + base64.urlsafe_b64encode(signature).rstrip(b"=").decode()


def call(name, args, user=None, timeout=20):
    """(status, body, seconds). user None is the anonymous visitor, "service" the server key."""
    key = STACK["SERVICE_ROLE_KEY" if user == "service" else "ANON_KEY"]
    request = urllib.request.Request(
        "%s/rest/v1/rpc/%s" % (API, name), data=json.dumps(args).encode(), method="POST",
        headers={"apikey": key, "Authorization": "Bearer " + (token(user) if user and user != "service" else key),
                 "Content-Type": "application/json"})
    began = time.monotonic()
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            status, raw = response.status, response.read()
    except urllib.error.HTTPError as exc:
        status, raw = exc.code, exc.read()
    except OSError:
        return None, None, time.monotonic() - began
    return status, json.loads(raw) if raw else None, time.monotonic() - began


def container(service):
    names = subprocess.run(["docker", "ps", "--filter", "name=supabase_%s_" % service, "--format", "{{.Names}}"],
                           capture_output=True, text=True, check=True).stdout.split()
    assert len(names) == 1, (service, names)
    return names[0]


def executions(message):
    """How many times the database refused with this message: one log line per execution."""
    time.sleep(1.5)
    logs = subprocess.run(["docker", "logs", container("db")], capture_output=True, text=True, errors="replace",
                          check=True)
    return sum(1 for line in (logs.stdout + logs.stderr).splitlines() if "ERROR:" in line and message in line)


# --- synthetic fixtures ----------------------------------------------------------

def sql_file(text):
    with tempfile.NamedTemporaryFile("w", suffix=".sql", delete=False) as handle:
        handle.write(text)
    subprocess.run(["psql", DB, "-q", "-v", "ON_ERROR_STOP=1", "-f", handle.name], check=True, capture_output=True)


QUOTE_USER, QUOTE_ORG, QUOTE_OP, QUOTE_ITEM = ("c0f10000-0000-4000-8000-00000000000%d" % n for n in (1, 2, 3, 4))


def seed():
    for script in ("romax_sol2_concurrency.sh", "romax_gmail4e1_concurrency.sh", "romax_gmail4e4c_concurrency.sh"):
        subprocess.run(["bash", "scripts/qa/" + script], check=True, capture_output=True)
    with open("supabase/tests/facility_manager_work_orders_manage_access.test.sql", encoding="utf-8") as handle:
        source = handle.read().replace("\r\n", "\n")
    start = source.index("\nINSERT INTO auth.users")
    sql_file(source[start:source.index("\nSET LOCAL ROLE authenticated", start)])
    sql_file("""
INSERT INTO public.facility_management_permissions(relationship_id,permission)
VALUES ('f6700000-0000-0000-0000-0000000000a1','work_orders.manage');
INSERT INTO auth.users(id,email) VALUES ('%(u)s','conflict-quote@example.test');
INSERT INTO public.organizations(id,name,organization_type,status)
VALUES ('%(o)s','Synthetic conflict quote','provider_company','active');
INSERT INTO public.organization_members(organization_id,user_id,role,is_active) VALUES ('%(o)s','%(u)s','owner',true);
INSERT INTO public.romax_opportunities(id,organization_id,subject) VALUES ('%(p)s','%(o)s','Synthetic quote');
WITH a AS (INSERT INTO public.romax_opportunity_analyses(organization_id,opportunity_id,version_number)
 VALUES ('%(o)s','%(p)s',1) RETURNING id)
INSERT INTO public.romax_opportunity_analysis_items(id,organization_id,analysis_id,item_type,description,quantity,unit_code)
SELECT '%(i)s','%(o)s',id,'service','Synthetic item',2,'und' FROM a;
INSERT INTO public.romax_gmail_connections(organization_id,status,mailbox_email,refresh_ciphertext,connected_by,connected_at)
VALUES ('%(g)s','connected','mailbox@example.test','synthetic','%(a)s','%(c)s');
""" % {"u": QUOTE_USER, "o": QUOTE_ORG, "p": QUOTE_OP, "i": QUOTE_ITEM, "g": RequestReview.ORG,
       "a": RequestReview.user, "c": VerifiedReview.CONNECTED})


# --- the four operations -----------------------------------------------------------

def number(sql):
    return int(psql(sql) or 0)


class Quote:
    rpc, message = "romax_save_quote_draft", "Quotation version changed; reload before saving"
    user, outsider = QUOTE_USER, "e3210000-0000-4000-8000-000000000002"

    def current(self):
        return number("SELECT max(version_number) FROM public.romax_opportunity_quote_versions "
                      "WHERE opportunity_id='%s'" % QUOTE_OP)

    def stale(self):
        return self.current() - 1

    def args(self, expected, variant):
        return {"p_opportunity_id": QUOTE_OP, "p_expected_version": expected,
                "p_unit_prices": {QUOTE_ITEM: str(10 + variant)}, "p_simulation": True}

    def data(self):
        return psql("SELECT coalesce(string_agg(version_number||':'||total,',' ORDER BY version_number),'') "
                    "FROM public.romax_opportunity_quote_versions WHERE opportunity_id='%s'" % QUOTE_OP)


class RequestReview:
    rpc, message = "romax_save_request_review", "Review revision conflict"
    user, outsider = "e3210000-0000-4000-8000-000000000002", QUOTE_USER
    ORG, OP = "e3210000-0000-4000-8000-000000000001", "e3210000-0000-4000-8000-000000000003"

    def current(self):
        return number("SELECT max(revision) FROM public.romax_request_revisions WHERE opportunity_id='%s'" % self.OP)

    def stale(self):
        return self.current() - 1

    def args(self, expected, variant):
        snapshot = {k: None for k in ("summary", "scope", "restrictions", "reference", "reference_kind", "specialty",
                                      "deadline_date", "deadline_time", "deadline_note", "client_id", "site_id",
                                      "contact_id")}
        snapshot.update(title="Synthetic %d" % variant, additional_contacts=[], deadline_observations=[],
                        provenance={"title": {"source": "manual"}})
        return {"p_org": self.ORG, "p_opportunity": self.OP, "p_expected": expected, "p_request": str(uuid.uuid4()),
                "p_snapshot": snapshot}

    def data(self):
        return psql("SELECT string_agg(revision||':'||(snapshot->>'title'),',' ORDER BY revision) "
                    "FROM public.romax_request_revisions WHERE opportunity_id='%s'" % self.OP)


class VerifiedReview(RequestReview):
    """The save the Gmail server function makes for «Releer hilo Gmail» suggestions."""
    rpc, user = "romax_save_request_review_verified", "service"
    outsider = RequestReview.user  # a signed-in owner may not call it directly
    CONNECTED = "2026-10-01T00:00:00+00:00"

    def args(self, expected, variant):
        return dict(super().args(expected, variant), p_actor=RequestReview.user,
                    p_verified={"connection_at": self.CONNECTED, "fields": {}, "observations": {}})


class ProposalReview:
    rpc, message = "romax_extract_review_human", "Review version conflict"
    user, outsider = "e4e10000-0000-4000-8000-000000000003", QUOTE_USER
    ORG, OP = "e4e10000-0000-4000-8000-000000000001", "e4e10000-0000-4000-8000-000000000004"
    DOC = "e4e10000-0000-4000-8000-000000000010"

    def run(self):
        return psql("SELECT r.id FROM romax_extract_private.runs r JOIN romax_extract_private.jobs j ON j.id=r.job_id "
                    "WHERE j.attachment_id='%s' AND r.outcome='succeeded'" % self.DOC)

    def current(self):
        return number("SELECT max(revision) FROM romax_extract_private.review_events "
                      "WHERE run_id='%s' AND candidate_ordinal=1" % self.run())

    def stale(self):
        return self.current() - 1

    def args(self, expected, variant):
        return {"p_org": self.ORG, "p_op": self.OP, "p_doc": self.DOC, "p_generation": 1, "p_run": self.run(),
                "p_candidate": 1, "p_expected": expected, "p_request": str(uuid.uuid4()), "p_decision": "rejected",
                "p_correction": None, "p_reason": "Synthetic reason %d" % variant, "p_partial_ack": False}

    def data(self):
        return psql("SELECT string_agg(revision||':'||justification,',' ORDER BY revision) "
                    "FROM romax_extract_private.review_events WHERE run_id='%s'" % self.run())


class Planning:
    rpc = "update_facility_management_internal_work_order_schedule"
    message = "Work order planning changed; reload before saving"
    user, outsider = "f6100000-0000-0000-0000-000000000004", "f6100000-0000-0000-0000-000000000009"
    CLIENT, ORDER = "f6200000-0000-0000-0000-0000000000a1", "f6a00000-0000-0000-0000-0000000000a3"
    PRIORITIES = ("low", "medium", "high", "urgent")

    def current(self):
        return psql("SELECT priority FROM public.work_orders WHERE id='%s'" % self.ORDER)

    def stale(self):
        return next(p for p in self.PRIORITIES if p != self.current())

    def args(self, expected, variant):
        choices = [p for p in self.PRIORITIES if p != expected]
        return {"_client_organization_id": self.CLIENT, "_work_order_id": self.ORDER, "_expected_priority": expected,
                "_expected_scheduled_at": None, "_expected_due_at": None,
                "_priority": choices[variant % len(choices)], "_scheduled_at": None, "_due_at": None}

    def data(self):
        return psql("SELECT priority||':'||(SELECT count(*) FROM public.audit_logs WHERE record_id=w.id) "
                    "FROM public.work_orders w WHERE id='%s'" % self.ORDER)


OPERATIONS = (Quote(), RequestReview(), VerifiedReview(), ProposalReview(), Planning())


def succeed(op, variant):
    status, body, _ = call(op.rpc, op.args(op.current(), variant), op.user)
    assert status == 200, (op.rpc, status, body)


def definitions():
    return {fn: {"definition": psql("SELECT pg_get_functiondef('%s'::regprocedure)" % fn),
                 "access": psql("SELECT prosecdef::text||'|'||coalesce(proacl::text,'')||'|'||proowner::regrole "
                                "FROM pg_proc WHERE oid='%s'::regprocedure" % fn)} for fn in FUNCTIONS}


def version():
    key = STACK["SERVICE_ROLE_KEY"]
    request = urllib.request.Request(API + "/rest/v1/", headers={"apikey": key, "Authorization": "Bearer " + key})
    with urllib.request.urlopen(request, timeout=30) as response:
        found = json.load(response)["info"]["version"]
    assert found.startswith("14.5"), "PostgREST %s is not the production version 14.5" % found
    return found


def before():
    print("REPORT PostgREST %s" % version())
    with open(SAVED, "w") as handle:
        json.dump(definitions(), handle)
    seed()
    succeed(Quote(), 1)
    succeed(Planning(), 0)
    for op in OPERATIONS:
        data, earlier = op.data(), executions(op.message)
        status, body, seconds = call(op.rpc, op.args(op.stale(), 2), op.user, timeout=6)
        count = executions(op.message) - earlier
        print("REPORT without the fix, %s: status %s after %.0fs, %d executions for one call"
              % (op.rpc, status, seconds, count))
        assert count > 5, (op.rpc, count)
        assert op.data() == data
        # Ends the loop left behind, so the next measurement is clean.
        subprocess.run(["docker", "restart", container("rest")], check=True, capture_output=True)
        wait_for_api()
    print("PASS without the fix each of these conflicts is executed again and again")


def wait_for_api():
    end = time.monotonic() + 90
    while True:
        status = call("romax_no_such_function", {}, timeout=5)[0]
        if status == 404:
            return
        assert time.monotonic() < end, "the API did not come back"
        time.sleep(1)


def refused_once(op, args, seconds_limit=10):
    data, earlier = op.data(), executions(op.message)
    status, body, seconds = call(op.rpc, args, op.user)
    assert status == 409 and body["code"] == "40001" and body["message"] == op.message, (op.rpc, status, body)
    assert seconds < seconds_limit, (op.rpc, seconds)
    time.sleep(2)
    assert executions(op.message) - earlier == 1, (op.rpc, "executed more than once")
    assert op.data() == data, (op.rpc, "a refused call changed data")


def after():
    version()
    wait_for_api()
    with open(SAVED) as handle:
        original = json.load(handle)
    for fn, now in definitions().items():
        assert now["access"] == original[fn]["access"], (fn, "owner, grants or security changed")
    print("PASS owner, grants and security of the four functions are unchanged")
    for op in OPERATIONS:
        succeed(op, 1)
        succeed(op, 2)
        refused_once(op, op.args(op.stale(), 3))
        print("PASS %s: saves without conflict; a stale call gets 409 and 40001 once and changes nothing" % op.rpc)

        data, earlier = op.data(), executions(op.message)
        expected, answers = op.current(), []
        threads = [threading.Thread(target=lambda a=op.args(expected, n): answers.append(call(op.rpc, a, op.user)))
                   for n in (0, 1)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        assert sorted(a[0] for a in answers) == [200, 409], (op.rpc, answers)
        assert all(a[2] < 10 for a in answers)
        assert executions(op.message) - earlier == 1
        assert op.data() != data
        print("PASS %s: two people at once, one saves and the other is told" % op.rpc)

        data = op.data()
        for who in (op.outsider, None):
            for expected in (op.current(), op.stale()):
                status, body, _ = call(op.rpc, op.args(expected, 4), who)
                assert status in (401, 403) and body["code"] == "42501", (op.rpc, who, status, body)
        assert op.data() == data
        print("PASS %s: another organization and anonymous visitors are refused, stale or not" % op.rpc)
    op = VerifiedReview()
    data = op.data()
    for expected in (op.current(), op.stale()):
        status, body, _ = call(op.rpc, dict(op.args(expected, 5), p_actor=QUOTE_USER), "service")
        assert status == 403 and body["code"] == "42501", (status, body)
    assert op.data() == data
    print("PASS the server save refuses an actor from another organization")
    left = psql(
        "SELECT coalesce(string_agg(p.proname,', ' ORDER BY p.proname),'none') FROM pg_proc p "
        "JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' "
        "AND has_function_privilege('authenticated',p.oid,'EXECUTE') "
        "AND p.prosrc ~* 'errcode *= *''(40001|40P01)''' AND p.prosrc !~ 'PGRST'")
    print("REPORT other functions a signed-in user can call that still raise 40001: %s" % left)
    print("ROMAX_CONFLICT_E2E=PASS")


def rolled():
    with open(SAVED) as handle:
        original = json.load(handle)
    assert definitions() == original
    print("PASS rollback: definitions, owner and grants equal to the ones before the fix")


if __name__ == "__main__":
    {"before": before, "after": after, "rolled": rolled}[sys.argv[1]]()
