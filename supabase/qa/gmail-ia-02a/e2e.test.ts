// End to end with the generic adapter: fake Google, mocked OpenAI-compatible provider, real
// database. Runs after gmail-ia-01f/e2e.test.ts, which leaves the mailbox of organization A synced.
import { createClient } from "npm:@supabase/supabase-js@2";
import { type Db, createWorker } from "../../functions/romax-gmail-connection/ai-worker.ts";
import { configuredClassifier } from "../../functions/romax-gmail-connection/ai-provider.ts";
import { WORKER_HEADER } from "../../functions/romax-gmail-connection/ai-worker-auth.ts";

const A = "e1fe0000-0000-4000-8000-00000000000a";
const SECRET = "synthetic-worker-secret-".padEnd(48, "x");
const env: Record<string, string> = {
  ROMAX_GMAIL_AI_WORKER_ENABLED: "true",
  ROMAX_GMAIL_AI_WORKER_SECRET: SECRET,
  ROMAX_GMAIL_ORGANIZATION_ID: A,
  ROMAX_GMAIL_EXPECTED_EMAIL: "e2e@example.test",
  ROMAX_GMAIL_CLIENT_ID: "synthetic-client",
  ROMAX_GMAIL_CLIENT_SECRET: "synthetic-secret",
  // Same synthetic key that sealed the refresh token in the previous test.
  ROMAX_GMAIL_ENCRYPTION_KEY: btoa("k".repeat(32)),
  ROMAX_AI_ENABLED: "true",
  ROMAX_AI_PROVIDER: "mock",
  ROMAX_AI_BASE_URL: "https://ai.mock.test/v1",
  ROMAX_AI_MODEL: "mock-small",
  ROMAX_AI_API_KEY: "synthetic-key-0000",
  ROMAX_AI_PRICE_INPUT_USD_PER_MTOK: "1",
  ROMAX_AI_PRICE_OUTPUT_USD_PER_MTOK: "2",
  ROMAX_AI_DAILY_BUDGET_USD: "1",
  ROMAX_AI_MONTHLY_BUDGET_USD: "10",
};

function equal(actual: unknown, expected: unknown, label: string) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${label}: expected ${e}, got ${a}`);
}
const b64 = (s: string) => btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }));

let incoming = "";
let history = 1000;
let providerStatus = 200;
let providerCalls = 0;
const bodyOf = (id: string) => `Solicitamos cotizacion de obra sintetica ${id}.`;

const network = ((input: string | URL, init?: RequestInit) => {
  const url = new URL(input);
  if (url.hostname === "ai.mock.test") {
    providerCalls++;
    if (providerStatus !== 200) return reply({ error: "synthetic" }, providerStatus);
    const sent = JSON.parse(JSON.parse(init!.body as string).messages[1].content);
    const id = sent.target_message_id as string;
    return reply({
      choices: [{
        finish_reason: "stop",
        message: { content: JSON.stringify({ version: "1", intent: "quote_request", reason: "mock", evidence: [{ messageId: id, excerpt: bodyOf(id) }] }) },
      }],
      usage: { prompt_tokens: 900, completion_tokens: 80 },
    });
  }
  if (url.hostname === "oauth2.googleapis.com") return reply({ access_token: "synthetic-access" });
  if (url.hostname !== "gmail.googleapis.com") throw new Error("unexpected request");
  const path = url.pathname.replace("/gmail/v1/users/me/", "");
  if (path === "profile") return reply({ emailAddress: "e2e@example.test", historyId: String(history) });
  if (path === "history") {
    const added = incoming ? [{ messagesAdded: [{ message: { id: incoming, threadId: "th-" + incoming, labelIds: ["INBOX"] } }] }] : [];
    return reply({ historyId: String(history), history: added });
  }
  const id = path.replace("threads/th-", "");
  return reply({
    id: "th-" + id,
    messages: [{
      id, threadId: "th-" + id, labelIds: ["INBOX"], internalDate: String(Date.now()),
      payload: {
        mimeType: "text/plain",
        headers: [{ name: "Authentication-Results", value: `mx.google.com; dmarc=pass header.from=${id}.example` }, { name: "From", value: `compras@${id}.example` }, { name: "Subject", value: "Solicitud de cotizacion " + id }],
        body: { data: b64(bodyOf(id)) },
      },
    }],
  });
}) as typeof fetch;

Deno.test({ name: "generic AI adapter, end to end", sanitizeOps: false, sanitizeResources: false }, async () => {
  const db = createClient(Deno.env.get("E2E_URL")!, Deno.env.get("E2E_SERVICE_KEY")!, { auth: { persistSession: false } }) as unknown as Db;
  const readEnv = (n: string) => env[n];
  const worker = createWorker({ readEnv, request: network, service: () => db, classifier: configuredClassifier(readEnv, network) });
  const call = async () => {
    const response = await worker(new Request("http://worker.local/", { method: "POST", headers: { [WORKER_HEADER]: SECRET } }));
    const body = await response.json();
    equal(response.status, 200, "worker " + JSON.stringify(body));
    return body;
  };
  const deliver = (id: string) => {
    incoming = id;
    history++;
    return call();
  };
  const one = async (table: string, columns: string, key: string, value: string) => {
    const { data, error } = await db.from(table).select(columns).eq("organization_id", A).eq(key, value);
    if (error) throw new Error(`${table}: ${error.message}`);
    return data as unknown as Record<string, unknown>[];
  };
  const job = async (id: string) => (await one("romax_gmail_ai_queue", "id,state,attempts", "message_id", id))[0];
  const dueNow = (id: string) =>
    db.from("romax_gmail_ai_queue").update({ available_at: new Date(Date.now() - 1000).toISOString() }).eq("organization_id", A).eq("message_id", id);

  // 1. Success: decision, opportunity and consumption are recorded.
  equal((await deliver("p1")).jobs, { applied: 1 }, "applied");
  equal((await one("romax_opportunities", "id", "source_message_id", "p1")).length, 1, "opportunity");
  const usage = await one("romax_gmail_ai_usage", "status,input_tokens,output_tokens,cost_usd,model", "queue_id", (await job("p1")).id as string);
  equal(usage.map((u) => [u.status, u.input_tokens, u.output_tokens, Number(u.cost_usd), u.model]), [["ok", 900, 80, 0.00106, "mock-small"]], "usage");

  // 2. Spending limit reached: the provider is not called and no attempt is consumed.
  env.ROMAX_AI_DAILY_BUDGET_USD = "0";
  const before = providerCalls;
  equal((await deliver("p2")).jobs, { paused: 1 }, "paused by budget");
  equal(providerCalls, before, "no paid call");
  equal([(await job("p2")).state, (await job("p2")).attempts], ["retry", 0], "job intact");

  // 3. Rejected key: same protection.
  env.ROMAX_AI_DAILY_BUDGET_USD = "1";
  providerStatus = 401;
  await dueNow("p2");
  equal((await call()).jobs, { paused: 1 }, "paused by auth");
  equal((await job("p2")).attempts, 0, "attempt returned");

  // 4. Fixed: the same message is processed.
  providerStatus = 200;
  await dueNow("p2");
  equal((await call()).jobs, { applied: 1 }, "recovered");
  equal((await job("p2")).state, "done", "done");

  // 5. Incomplete configuration: mail is queued and nothing is decided.
  env.ROMAX_AI_API_KEY = "";
  const queued = await deliver("p3");
  equal([queued.classifier, (await job("p3")).state], ["not_configured", "pending"], "queued only");
});
