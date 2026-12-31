// Synthetic data only: the database, Google and the provider are replaced.
import { importKey, seal } from "./crypto.ts";
import { type Classifier, createWorker, type Db } from "./ai-worker.ts";
import { WORKER_HEADER } from "./ai-worker-auth.ts";
import { APPROVED_BUDGET_USD, configuredClassifier } from "./ai-provider.ts";

function equal(actual: unknown, expected: unknown, label: string) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${label}: expected ${e}, got ${a}`);
}
const ORG = "e4000000-0000-4000-8000-00000000000a";
const KEY = btoa("k".repeat(32));
const SECRET = "synthetic-worker-secret-".padEnd(48, "x");
const env: Record<string, string> = {
  ROMAX_GMAIL_AI_WORKER_ENABLED: "true", ROMAX_GMAIL_AI_WORKER_SECRET: SECRET, ROMAX_GMAIL_ORGANIZATION_ID: ORG,
  ROMAX_GMAIL_EXPECTED_EMAIL: "box@example.test", ROMAX_GMAIL_CLIENT_ID: "synthetic-client",
  ROMAX_GMAIL_CLIENT_SECRET: "synthetic-secret", ROMAX_GMAIL_ENCRYPTION_KEY: KEY,
};
const refresh_ciphertext = await seal(await importKey(KEY), "synthetic-refresh", ORG + ":refresh");

type World = {
  switches?: { sync_enabled: boolean; classification_enabled: boolean };
  busy?: boolean; historyStatus?: number; queued?: number; threadStatus?: number; attempts?: number;
};
function harness(world: World) {
  const rpc: [string, Record<string, unknown>][] = [];
  const google: string[] = [];
  let queued = world.queued ?? 0;
  const rows: Record<string, unknown> = {
    romax_gmail_ai_settings: world.switches ?? null,
    romax_gmail_connections: { status: "connected", mailbox_email: "box@example.test", refresh_ciphertext, connected_at: "2026-01-01T00:00:00Z" },
    romax_gmail_ai_cursors: { version: 1, mailbox_email: "box@example.test", history_id: "100", page_token: null, resync_after: null, resync_history_id: null, synced_at: "2026-01-01T00:00:00Z" },
  };
  const db = {
    from(table: string) {
      const chain = { select: () => chain, eq: () => chain, maybeSingle: () => Promise.resolve({ data: rows[table] ?? null, error: null }) };
      return chain;
    },
    rpc(name: string, args: Record<string, unknown>) {
      rpc.push([name, args]);
      const data = name === "romax_gmail_ai_run_begin" ? (world.busy ? null : "run-1")
        : name === "romax_gmail_ai_ingest" ? { applied: true, enqueued: 2 }
        : name === "romax_gmail_ai_claim" ? (queued-- > 0 ? [{ id: "j", organization_id: ORG, message_id: "m", thread_id: "t", lease_token: "l", attempts: world.attempts }] : [])
        : true;
      return Promise.resolve({ data, error: null });
    },
  } as unknown as Db;
  const request = ((input: string | URL) => {
    const url = new URL(input);
    google.push(url.hostname + url.pathname);
    const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }));
    if (url.hostname === "oauth2.googleapis.com") return reply({ access_token: "synthetic-access" });
    if (url.pathname.endsWith("/profile")) return reply({ emailAddress: "box@example.test", historyId: "200" });
    if (url.pathname.endsWith("/history")) return reply({ historyId: "200", history: [] }, world.historyStatus ?? 200);
    if (url.pathname.includes("/threads/")) return reply({}, world.threadStatus ?? 500);
    return reply({}, 500);
  }) as typeof fetch;
  let asked = 0;
  const classifier: Classifier = { version: "mock", maxInputChars: 1000, classify: () => Promise.resolve({}) };
  const worker = createWorker({ readEnv: (n) => env[n], request, service: () => db, classifier: () => (asked++, classifier) });
  const call = async () => {
    const response = await worker(new Request("http://worker.local/", { method: "POST", headers: { [WORKER_HEADER]: SECRET } }));
    return { status: response.status, body: await response.json() };
  };
  const names = () => rpc.map(([n]) => n.replace("romax_gmail_ai_", ""));
  const ended = () => rpc.find(([n]) => n === "romax_gmail_ai_run_end")?.[1];
  const applied = () => rpc.filter(([n]) => n === "romax_gmail_ai_apply").map(([, a]) => a.p_decision as Record<string, unknown>);
  return { call, names, ended, applied, google, classifierAsked: () => asked };
}
const on = (sync_enabled: boolean, classification_enabled: boolean) => ({ sync_enabled, classification_enabled });

Deno.test("everything is off by default: no Google, no provider, no writes", async () => {
  for (const switches of [undefined, on(false, false)]) {
    const h = harness({ switches });
    equal((await h.call()).body, { skipped: "disabled" }, "skipped");
    equal([h.names(), h.google, h.classifierAsked()], [[], [], 0], "untouched");
  }
});

Deno.test("synchronization alone queues mail and never asks the classifier", async () => {
  const h = harness({ switches: on(true, false), queued: 5 });
  const { body } = await h.call();
  equal([body.classifier, body.sync.enqueued], ["off", 2], "reply");
  equal(h.names(), ["run_begin", "ingest", "run_end"], "no claim");
  equal(h.classifierAsked(), 0, "no provider");
  equal([h.ended()?.p_status, h.ended()?.p_code, h.ended()?.p_enqueued], ["ok", null, 2], "recorded");
});

Deno.test("classification alone works the queue without reading new mail", async () => {
  const h = harness({ switches: on(false, true) });
  const { body } = await h.call();
  equal([body.sync, body.classifier], [null, "ready"], "reply");
  equal(h.names(), ["run_begin", "claim", "run_end"], "no ingest");
  equal(h.google.some((p) => p.endsWith("/history")), false, "no history read");
});

Deno.test("a second run while one is in progress does nothing", async () => {
  const h = harness({ switches: on(true, true), busy: true });
  equal((await h.call()).body, { skipped: "already_running" }, "skipped");
  equal([h.names(), h.google], [["run_begin"], []], "untouched");
});

Deno.test("a failure is recorded as a short code and releases the run", async () => {
  const h = harness({ switches: on(true, false), historyStatus: 429 });
  const { status, body } = await h.call();
  equal([status, body], [503, { error: "worker_failed" }], "reply");
  equal([h.ended()?.p_status, h.ended()?.p_code], ["failed", "gmail_429"], "recorded");
  equal(JSON.stringify(h.ended()).includes("synthetic"), false, "no secrets recorded");
});

Deno.test("the operative classifier never reserves above the approved budgets", async () => {
  const provider: Record<string, string> = {
    ROMAX_AI_ENABLED: "true", ROMAX_AI_PROVIDER: "mock", ROMAX_AI_BASE_URL: "https://ai.mock.test/v1", ROMAX_AI_MODEL: "mock-small",
    ROMAX_AI_API_KEY: "synthetic-key-0000", ROMAX_AI_PRICE_INPUT_USD_PER_MTOK: "1", ROMAX_AI_PRICE_OUTPUT_USD_PER_MTOK: "2",
  };
  for (const [daily, monthly, expected] of [["500", "5000", [1, 10]], ["0.5", "4", [0.5, 4]]] as const) {
    const seen: unknown[] = [];
    const db = { rpc: (_n: string, args: Record<string, unknown>) => (seen.push(args.p_daily, args.p_monthly), Promise.resolve({ data: null, error: null })) };
    const classifier = configuredClassifier((n) => ({ ...provider, ROMAX_AI_DAILY_BUDGET_USD: daily, ROMAX_AI_MONTHLY_BUDGET_USD: monthly })[n], fetch)(db, ORG)!;
    await classifier.classify({ id: "j" }, [{ id: "m", text: "Solicitamos" }], "m")
      .catch(() => undefined);
    equal(seen, expected, `${daily}/${monthly}`);
  }
  equal(APPROVED_BUDGET_USD, { daily: 1, monthly: 10 }, "approved");
});

Deno.test("Q22 a backlog above one run's capacity is finished by the next run, nothing lost", async () => {
  const h = harness({ switches: on(false, true), queued: 45 });
  await h.call();
  const first = h.names().filter((n) => n === "claim").length;
  await h.call();
  const total = h.names().filter((n) => n === "claim").length;
  // One run claims at most 40; the second takes the remaining five and one empty claim.
  equal([first, total - first], [40, 6], "claims");
});

Deno.test("a claimed message Gmail no longer has is closed on its second attempt", async () => {
  for (const [attempts, expected] of [[1, ["retry", undefined]], [2, ["exclude", "message_not_found"]]] as const) {
    const h = harness({ switches: on(false, true), queued: 1, threadStatus: 404, attempts });
    await h.call();
    equal(h.applied().map((d) => [d.action, d.reason]), [expected], `attempt ${attempts}`);
  }
});
