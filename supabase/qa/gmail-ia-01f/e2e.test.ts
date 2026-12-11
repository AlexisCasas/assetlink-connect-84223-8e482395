// End to end with synthetic data: fake Google and a simulated AI; the database is real
// (disposable local Supabase, reached through the same API the Edge Function uses).
import { createClient } from "npm:@supabase/supabase-js@2";
import { importKey, seal } from "../../functions/romax-gmail-connection/crypto.ts";
import { type Classifier, createWorker, type Db } from "../../functions/romax-gmail-connection/ai-worker.ts";
import { WORKER_HEADER } from "../../functions/romax-gmail-connection/ai-worker-auth.ts";

const A = "e1fe0000-0000-4000-8000-00000000000a";
const B = "e1fe0000-0000-4000-8000-00000000000b";
const KEY = btoa("k".repeat(32));
const SECRET = "synthetic-worker-secret-".padEnd(48, "x");
const env: Record<string, string> = {
  ROMAX_GMAIL_AI_WORKER_ENABLED: "true",
  ROMAX_GMAIL_AI_WORKER_SECRET: SECRET,
  ROMAX_GMAIL_ORGANIZATION_ID: A,
  ROMAX_GMAIL_EXPECTED_EMAIL: "e2e@example.test",
  ROMAX_GMAIL_CLIENT_ID: "synthetic-client",
  ROMAX_GMAIL_CLIENT_SECRET: "synthetic-secret",
  ROMAX_GMAIL_ENCRYPTION_KEY: KEY,
};

function equal(actual: unknown, expected: unknown, label: string) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${label}: expected ${e}, got ${a}`);
}
const b64 = (s: string) => btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

type Mail = { id: string; thread: string; from: string; subject: string; body: string; intent: string; labels?: string[] };
const mails: Mail[] = [
  { id: "m1", thread: "t1", from: "compras@cliente.example", subject: "Solicitud de cotizacion SC-70001", body: "Solicitamos cotizacion para pintado de la sede sintetica.", intent: "quote_request" },
  { id: "m2", thread: "t1", from: "compras@cliente.example", subject: "Re: Solicitud de cotizacion SC-70001", body: "Hacemos seguimiento a nuestra solicitud.", intent: "follow_up" },
  { id: "m3", thread: "t3", from: "intruso@otro.example", subject: "SC-70001", body: "Solicitamos mejora de precio de SC-70001.", intent: "adjustment" },
  { id: "m4", thread: "t4", from: "jefe@cliente.example", subject: "SC-70001", body: "Seguimiento de la solicitud SC-70001.", intent: "follow_up" },
  { id: "m5", thread: "t5", from: "ads@spam.example", subject: "Oferta", body: "Compra ya.", intent: "spam", labels: ["SPAM"] },
  { id: "m6", thread: "t6", from: "alguien@duda.example", subject: "Consulta", body: "Quiero conversar sobre un tema.", intent: "ambiguous" },
];
const later: Mail[] = [
  { id: "m7", thread: "t7", from: "logistica@nuevo.example", subject: "Solicitud de cotizacion SC-70007", body: "Solicitamos cotizacion de tableros sinteticos.", intent: "quote_request" },
  { id: "m8", thread: "t8", from: "obras@paralelo.example", subject: "Solicitud de cotizacion SC-70008", body: "Solicitamos cotizacion de cerco sintetico.", intent: "quote_request" },
];

// ---- fake Google
const world = { current: "100", failSecondPage: true, expired: false, recovered: [] as Mail[], pages: {} as Record<string, Mail[][]> };
const ref = (m: Mail) => ({ id: m.id, threadId: m.thread, labelIds: m.labels ?? ["INBOX"] });
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }));
const google = ((input: string | URL, init?: RequestInit) => {
  const url = new URL(input);
  if (url.hostname === "oauth2.googleapis.com") return reply({ access_token: "synthetic-access" });
  if (url.hostname !== "gmail.googleapis.com" || (init?.method ?? "GET") !== "GET") throw new Error("unexpected request");
  const path = url.pathname.replace("/gmail/v1/users/me/", "");
  if (path === "profile") return reply({ emailAddress: "e2e@example.test", historyId: world.current });
  if (path === "history") {
    if (world.expired) {
      world.expired = false;
      return reply({}, 404);
    }
    const start = url.searchParams.get("startHistoryId")!;
    const pages = world.pages[start] ?? [[]];
    const index = Number(url.searchParams.get("pageToken") ?? 0);
    if (index === 1 && world.failSecondPage) return reply({}, 503);
    return reply({
      historyId: world.current,
      ...(index + 1 < pages.length ? { nextPageToken: String(index + 1) } : {}),
      history: [{ messagesAdded: pages[index].map((m) => ({ message: ref(m) })) }],
    });
  }
  if (path === "messages") return reply({ messages: world.recovered.map(ref) });
  const thread = path.replace("threads/", "");
  const found = [...mails, ...later].filter((m) => m.thread === thread);
  return reply({
    id: thread,
    messages: found.map((m, i) => ({
      id: m.id, threadId: m.thread, labelIds: m.labels ?? ["INBOX"], internalDate: String(Date.now() - 60000 + i),
      payload: { mimeType: "text/plain", headers: [{ name: "Authentication-Results", value: `mx.google.com; dmarc=pass header.from=${m.from.split("@")[1]}` }, { name: "From", value: m.from }, { name: "Subject", value: m.subject }], body: { data: b64(m.body) } },
    })),
  });
}) as typeof fetch;

// ---- simulated AI
const calls: string[] = [];
let failOnce = "m6";
const simulated: Classifier = {
  version: "simulated-1",
  maxInputChars: 12000,
  classify(job, _messages, targetId) {
    calls.push(job.messageId);
    if (targetId === failOnce) {
      failOnce = "";
      return Promise.reject(new Error("simulated outage"));
    }
    const mail = [...mails, ...later].find((m) => m.id === targetId)!;
    return Promise.resolve({ version: "1", intent: mail.intent, reason: "simulated", evidence: [{ messageId: targetId, excerpt: mail.body }] });
  },
};

Deno.test({ name: "Gmail to opportunity, end to end", sanitizeOps: false, sanitizeResources: false }, async () => {
  const db = createClient(Deno.env.get("E2E_URL")!, Deno.env.get("E2E_SERVICE_KEY")!, { auth: { persistSession: false } }) as unknown as Db;
  const sealed = await seal(await importKey(KEY), "synthetic-refresh", A + ":refresh");
  const stored = await db.from("romax_gmail_connections").update({ refresh_ciphertext: sealed }).eq("organization_id", A);
  equal(stored.error, null, "setup");

  const worker = createWorker({ readEnv: (n) => env[n], request: google, service: () => db, classifier: () => simulated });
  const call = async (secret = SECRET) => {
    const response = await worker(new Request("http://worker.local/", { method: "POST", headers: { [WORKER_HEADER]: secret } }));
    return { status: response.status, body: await response.json() };
  };
  const rows = async (table: string, columns: string, org = A) => {
    const { data, error } = await db.from(table).select(columns).eq("organization_id", org);
    if (error) throw new Error(`${table}: ${error.message}`);
    return data as unknown as Record<string, string>[];
  };
  const decisions = async () =>
    Object.fromEntries((await rows("romax_gmail_ai_decisions", "message_id,action,reason")).map((d) => [d.message_id, `${d.action}:${d.reason}`]));
  const queue = async () => Object.fromEntries((await rows("romax_gmail_ai_queue", "message_id,state")).map((q) => [q.message_id, q.state]));
  const opportunities = async () => (await rows("romax_opportunities", "source_message_id")).map((o) => o.source_message_id).sort();
  const dueNow = () => db.from("romax_gmail_ai_queue").update({ available_at: new Date(Date.now() - 1000).toISOString() }).eq("organization_id", A).eq("state", "retry");
  const otherBefore = JSON.stringify(await rows("romax_opportunities", "*", B));

  equal((await call("wrong".padEnd(48, "x"))).status, 401, "wrong secret");

  // 1. First run: no historical import.
  const first = await call();
  equal([first.status, first.body.sync.bootstrapped, first.body.sync.enqueued], [200, true, 0], "bootstrap");

  // 2. Gmail fails on the second page: the first page is already safe.
  world.pages["100"] = [[mails[0]], [...mails.slice(1), { ...mails[0], id: "draft", labels: ["DRAFT"] }]];
  world.current = "200";
  equal((await call()).status, 503, "interrupted sync");
  equal(await queue(), { m1: "pending" }, "first page persisted");

  // 3. Resume.
  world.failSecondPage = false;
  const resumed = await call();
  equal([resumed.status, resumed.body.sync.enqueued], [200, 5], "resumed without repeating");
  equal((await queue()).m6, "retry", "provider failure is retried, not lost");
  await dueNow();
  await call();

  const expected: Record<string, string> = {
    m1: "create:verified_new_request",
    m2: "link:verified_existing_opportunity",
    m3: "alert:unverified_sender",
    m4: "link:verified_existing_opportunity",
    m5: "exclude:confirmed_spam",
    m6: "alert:ambiguous",
  };
  const got = await decisions();
  for (const [id, decision] of Object.entries(expected)) equal(got[id], decision, id);
  equal(await opportunities(), ["m1"], "exactly one opportunity");
  equal(calls.includes("m5"), false, "spam never reaches the AI");

  // 4. Replaying the same Gmail history changes nothing.
  const asked = calls.length;
  await db.from("romax_gmail_ai_cursors").update({ history_id: "100", page_token: null }).eq("organization_id", A);
  const replay = await call();
  equal([replay.body.sync.enqueued, calls.length], [0, asked], "idempotent");
  equal(await opportunities(), ["m1"], "no duplicates");

  // 5. Expired history: recover by date.
  world.expired = true;
  world.recovered = [mails[0], later[0]];
  world.current = "300";
  const recovered = await call();
  equal([recovered.body.sync.resynced, recovered.body.sync.enqueued], [true, 1], "recovered only the new message");
  equal(await opportunities(), ["m1", "m7"], "recovered request created");

  // 6. Two invocations at once.
  world.pages["300"] = [[later[1]]];
  world.current = "400";
  const both = await Promise.all([call(), call()]);
  equal(both.map((r) => r.status), [200, 200], "both succeed");
  equal(await opportunities(), ["m1", "m7", "m8"], "one opportunity under concurrency");
  equal(calls.filter((c) => c === "m8").length, 1, "classified once");

  // 7. The other organization is untouched.
  equal(JSON.stringify(await rows("romax_opportunities", "*", B)), otherBefore, "organization B unchanged");
  equal((await rows("romax_gmail_ai_queue", "id", B)).length, 0, "no jobs for B");

  // 8. Switched off means off.
  env.ROMAX_GMAIL_AI_WORKER_ENABLED = "false";
  equal((await call()).status, 403, "disabled worker");
});
