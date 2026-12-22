"""Reference decisions through PostgREST on a disposable local stack."""
import threading
import time
import uuid
from pathlib import Path
from romax_conflict_e2e import call, executions, psql, sql_file, version, wait_for_api

ORG = "f6a00000-0000-4000-8000-00000000000a"
USER = "f6a00000-0000-4000-8000-0000000000a4"
OUTSIDER = "f6a00000-0000-4000-8000-0000000000b1"
QUOTE = "f6a00000-0000-4000-8000-000000000301"
RPC = "romax_quote_reference_decide"
MESSAGE = "Reference revision conflict"

def args(expected, decision="include"):
    return {"p_org": ORG, "p_version": QUOTE, "p_expected": expected,
            "p_request": str(uuid.uuid4()), "p_decision": decision,
            "p_reason": "Synthetic reason for the decision"}

def rows():
    return psql("SELECT coalesce(string_agg(revision || ':' || decision, ',' ORDER BY revision), '') "
                "FROM public.romax_quote_reference_decisions WHERE quote_version_id='%s'" % QUOTE)

def main():
    print("PostgREST", version(), flush=True)
    assert version().startswith("14.5"), "test must use the production PostgREST version"
    fixture = Path("supabase/tests/romax_historical_reference.test.sql").read_text()
    sql_file(fixture[fixture.index("INSERT INTO auth.users"):fixture.index("CREATE SCHEMA hr_t")])
    wait_for_api()

    first = args(0)
    status, body, _ = call(RPC, first, USER)
    assert status == 200 and body["outcome"] == "saved", (status, body)
    status, body, _ = call(RPC, first, USER)
    assert status == 200 and body["outcome"] == "unchanged", (status, body)
    before, log_before = rows(), executions(MESSAGE)
    status, body, seconds = call(RPC, args(0, "exclude"), USER, timeout=10)
    assert status == 409 and body["code"] == "40001" and body["message"] == MESSAGE, (status, body)
    assert seconds < 10 and rows() == before
    time.sleep(2)
    assert executions(MESSAGE) - log_before == 1, "stale request did not execute exactly once"

    results = []
    def worker():
        results.append(call(RPC, args(1, "exclude"), USER, timeout=10))
    pair = [threading.Thread(target=worker) for _ in range(2)]
    for t in pair: t.start()
    for t in pair: t.join()
    assert sorted(r[0] for r in results) == [200, 409], results
    assert rows() == "1:include,2:exclude", rows()
    before = rows()
    for user in (None, OUTSIDER):
        status, body, _ = call(RPC, args(2), user, timeout=10)
        assert status in (401, 403) and body["code"] == "42501", (status, body)
    assert rows() == before
    print("HISTORICAL_REFERENCE_CONFLICT_API=PASS", flush=True)

if __name__ == "__main__":
    main()
