// Shadow evaluation end to end with synthetic data: fake Google and a mocked Gemini; the
// database is real (disposable local Supabase, reached through the same API the function uses).
import { createClient } from "npm:@supabase/supabase-js@2";
import { importKey, seal } from "../../functions/romax-gmail-connection/crypto.ts";
import { GEMINI_SETTINGS } from "../../functions/romax-gmail-connection/ai-gemini.ts";
import { createShadowHandler, type ShadowDeps } from "../../functions/romax-gmail-ai-shadow/handler.ts";

const ORG = "e3ae0000-0000-4000-8000-00000000000a";
const OWNER = "e3ae0000-0000-4000-8000-0000000000a1";
const OUTSIDER = "e3ae0000-0000-4000-8000-0000000000a2";
const KEY = btoa("k".repeat(32));
const env: Record<string, string> = {
  ...GEMINI_SETTINGS,
  ROMAX_AI_API_KEY: "synthetic-key-0000",
  ROMAX_AI_SHADOW_ENABLED: "false",
  ROMAX_GMAIL_ORGANIZATION_ID: ORG,
  ROMAX_GMAIL_EXPECTED_EMAIL: "shadow@example.test",
  ROMAX_GMAIL_CLIENT_ID: "synthetic-client",
  ROMAX_GMAIL_CLIENT_SECRET: "synthetic-secret",
  ROMAX_GMAIL_ENCRYPTION_KEY: KEY,
};

function equal(actual: unknown, expected: unknown, label: string) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${label}: expected ${e}, got ${a}`);
}
const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }));

// ---- synthetic mailbox: 40 conversations, more than one pilot takes
const KINDS = [
  { intent: "quote_request", subject: "Solicitud de cotización", body: "Solicitamos cotización para pintado de la sede", bulk: false },
  { intent: "operational", subject: "Factura", body: "Adjuntamos la factura del servicio de la sede", bulk: false },
  { intent: "promotion", subject: "Ofertas de la semana", body: "Compra ahora con envio gratis en tienda", bulk: true },
  { intent: "other", subject: "Saludos", body: "Les deseamos un feliz fin de semana en la sede", bulk: false },
];
const WHEN = Date.parse("2026-02-10T12:00:00Z");
const mails = Array.from({ length: 40 }, (_, n) => {
  const kind = KINDS[n % KINDS.length];
  return {
    ...kind, n, thread: "th" + n, id: "msg" + n, from: `contacto@cliente${n}.example`,
    subject: `${kind.subject} ${n}`, body: `${kind.body} ${n}. Mi celular es 987654321.`,
  };
});
const sentToModel: string[] = [];
const gmailMethods = new Set<string>();

const network = ((input: string | URL, init?: RequestInit) => {
  const url = new URL(input);
  if (url.hostname === "generativelanguage.googleapis.com") {
    const request = JSON.parse(init!.body as string);
    sentToModel.push(request.messages[1].content);
    const sent = JSON.parse(request.messages[1].content);
    const mail = mails.find((m) => m.id === sent.target_message_id)!;
    return reply({
      choices: [{
        finish_reason: "stop",
        message: { content: JSON.stringify({ version: "1", intent: mail.intent, reason: "mock", evidence: [{ messageId: mail.id, excerpt: `${mail.body.split(". Mi")[0]}` }] }) },
      }],
      usage: { prompt_tokens: 800, completion_tokens: 60 },
    });
  }
  if (url.hostname === "oauth2.googleapis.com") return reply({ access_token: "synthetic-access" });
  if (url.hostname !== "gmail.googleapis.com") throw new Error("unexpected request");
  gmailMethods.add(init?.method ?? "GET");
  const path = url.pathname.replace("/gmail/v1/users/me/", "");
  if (path === "profile") return reply({ emailAddress: "shadow@example.test", historyId: "500" });
  if (path === "threads") return reply({ threads: mails.map((m) => ({ id: m.thread })) });
  const mail = mails.find((m) => "threads/" + m.thread === path);
  if (!mail) return reply({}, 404);
  const headers = [
    { name: "Authentication-Results", value: `mx.google.com; dmarc=pass header.from=cliente${mail.n}.example` },
    { name: "From", value: mail.from }, { name: "Subject", value: mail.subject },
    ...(mail.bulk ? [{ name: "List-Unsubscribe", value: "<mailto:baja@example.test>" }] : []),
  ];
  return reply({
    id: mail.thread,
    messages: [{
      id: mail.id, threadId: mail.thread, labelIds: mail.bulk ? ["INBOX", "CATEGORY_PROMOTIONS"] : ["INBOX"], internalDate: String(WHEN + mail.n),
      payload: { mimeType: "text/plain", headers, body: { data: b64(mail.body) } },
    }],
  });
}) as typeof fetch;

Deno.test({ name: "shadow evaluation, end to end", sanitizeOps: false, sanitizeResources: false }, async () => {
  const db = createClient(Deno.env.get("E2E_URL")!, Deno.env.get("E2E_SERVICE_KEY")!, { auth: { persistSession: false } });
  const sealed = await seal(await importKey(KEY), "synthetic-refresh", ORG + ":refresh");
  equal((await db.from("romax_gmail_connections").update({ refresh_ciphertext: sealed }).eq("organization_id", ORG)).error, null, "setup");

  const handler = createShadowHandler({
    readEnv: (n) => env[n],
    request: network,
    service: () => db as unknown as ReturnType<ShadowDeps["service"]>,
    user: (req) => Promise.resolve(req.headers.get("x-synthetic-user")),
  });
  const raw = async (action: string, extra: Record<string, unknown> = {}, user: string | null = OWNER, organization = ORG) => {
    const response = await handler(new Request("http://shadow.local/", {
      method: "POST",
      headers: user ? { "x-synthetic-user": user } : {},
      body: JSON.stringify({ organization_id: organization, action, ...extra }),
    }));
    return { status: response.status, body: await response.json() };
  };
  const call = async (action: string, extra: Record<string, unknown> = {}) => {
    const result = await raw(action, extra);
    equal(result.status, 200, `${action} ${JSON.stringify(result.body)}`);
    return result.body;
  };

  // 1. Closed by default, and only for administrators of the mailbox's organization.
  equal((await raw("overview")).status, 403, "disabled");
  env.ROMAX_AI_SHADOW_ENABLED = "true";
  equal((await raw("overview", {}, null)).status, 401, "anonymous");
  equal((await raw("overview", {}, OUTSIDER)).status, 403, "not a member");
  equal((await raw("overview", {}, OWNER, "e3ae0000-0000-4000-8000-00000000000b")).status, 403, "other organization");
  equal((await call("overview")).runs, [], "empty");

  // 2. Reproducible sample.
  const window = { from: "2026-02-01T00:00:00Z", to: "2026-03-01T00:00:00Z" };
  const sampleAll = async (runId: string) => {
    for (let i = 0; i < 10; i++) if ((await call("sample", { run_id: runId })).done) return;
    throw new Error("sampling never finished");
  };
  const pilot = (await call("create", { kind: "pilot", seed: "e2e-seed-0001", ...window })).run_id;
  await sampleAll(pilot);
  const items = (await call("items", { run_id: pilot })).items as { id: string; label: unknown }[];
  if (items.length < 10) throw new Error("sample too small: " + items.length);

  const progress = await call("overview");
  equal([progress.runs.length, progress.runs[0].total, progress.runs[0].labelled, progress.runs[0].classified], [1, items.length, 0, 0], "progress");

  // 3. The person sees masked text and no hint of any answer.
  const shown = await call("item", { item_id: items[0].id });
  const shownText = JSON.stringify(shown);
  if (shownText.includes("987654321") || shownText.includes("contacto@")) throw new Error("unmasked");
  if (/intent|would_|stratum|rules_category/.test(shownText)) throw new Error("hint shown to the labeller");

  // External transmission is denied by default, even for an authorized owner.
  const denied = await raw("classify", { run_id: pilot });
  equal([denied.status, denied.body.error], [403, "privacy_review_required"], "send disabled");
  env.ROMAX_AI_SHADOW_SEND_ENABLED = "true"; // synthetic network only
  const premature = await raw("classify", { run_id: pilot });
  equal([premature.status, premature.body.error], [409, "labels_pending"], "labels required");
  equal(sentToModel.length, 0, "no transmission before authorization and labels");
  equal((await raw("reveal", { run_id: pilot })).status, 409, "no reveal before labelling");
  // 4. Label everything the way the synthetic mail was written.
  const truth = async (itemId: string) => {
    const mail = await call("item", { item_id: itemId });
    const subject = mail.messages.find((m: { is_target: boolean }) => m.is_target).subject as string;
    return KINDS.find((k) => subject.startsWith(k.subject))!.intent;
  };
  for (const item of items) {
    const intent = await truth(item.id);
    await call("label", { item_id: item.id, intent, should_create: intent === "quote_request" });
  }
  // 5. AI runs after all blind labels, answering with counters only.
  const preview = await call("item", { item_id: items[0].id });
  const missing = await raw("classify", { run_id: pilot, item_id: items[0].id });
  equal([missing.status, missing.body.error], [403, "privacy_review_required"], "digest required");
  const stale = await raw("classify", { run_id: pilot, item_id: items[0].id, review_digest: "0".repeat(64) });
  equal([stale.status, stale.body.error], [409, "privacy_content_changed"], "stale digest rejected");
  equal(sentToModel.length, 0, "no transmission on stale approval");
  const source = mails.find((m) => preview.messages.some((v: { subject: string }) => v.subject === m.subject))!;
  const original = source.body;
  source.body += " New synthetic content.";
  const changed = await raw("classify", { run_id: pilot, item_id: items[0].id, review_digest: preview.review_digest });
  equal([changed.status, changed.body.error], [409, "privacy_content_changed"], "changed Gmail payload rejected");
  equal(sentToModel.length, 0, "no transmission on changed content");
  source.body = original;
  for (const item of items) {
    const reviewed = await call("item", { item_id: item.id });
    const result = await call("classify", { run_id: pilot, item_id: item.id, review_digest: reviewed.review_digest });
    equal(Object.keys(result).sort(), ["classified", "deferred", "paused", "remaining"], "no results leaked");
  }
  if (sentToModel.some((t) => t.includes("987654321") || t.includes("contacto@"))) throw new Error("unmasked text reached the model");
  equal((await raw("report", { run_id: pilot })).status, 409, "no report before reveal");

  await call("reveal", { run_id: pilot });
  const report = await call("report", { run_id: pilot });
  equal([report.metrics.pending, report.metrics.ai.recall, report.metrics.ai.precision, report.metrics.discardedRequests], [0, 1, 1, 0], "mock agrees");
  equal(report.metrics.verdict, "no_concluyente", "a pilot certifies nothing");
  if (!(report.metrics.usage.costUsd > 0 && report.metrics.usage.costUsd < 0.1)) throw new Error("cost " + report.metrics.usage.costUsd);

  // 6. A correction becomes a versioned example.
  await call("label", { item_id: items[0].id, intent: "ambiguous", should_create: false, note: "Llamar al 987654321" });
  equal((await call("promote", { item_id: items[0].id })).dataset_version, 1, "example");
  const example = await db.from("romax_ai_shadow_examples").select("masked_text").eq("organization_id", ORG).single();
  if (example.data!.masked_text.includes("987654321")) throw new Error("unmasked example");
  const note = await db.from("romax_ai_shadow_labels").select("note,after_reveal").eq("item_id", items[0].id).eq("version", 2).single();
  equal(note.data, { note: "Llamar al [telefono]", after_reveal: true }, "correction recorded");
  const noted = (await call("report", { run_id: pilot })).disagreements.find((d: { item_id: string }) => d.item_id === items[0].id);
  equal(noted?.note, "Llamar al [telefono]", "comment shown with the disagreement");
  await call("close", { run_id: pilot });

  // 7. The evaluation never reuses a pilot conversation, and its examples are refused.
  const evaluation = (await call("create", { kind: "evaluation", seed: "e2e-seed-0002", ...window })).run_id;
  await sampleAll(evaluation);
  const rows = await db.from("romax_ai_shadow_items").select("run_id,thread_id").eq("organization_id", ORG);
  equal(new Set(rows.data!.map((r) => r.thread_id)).size, rows.data!.length, "no conversation twice");
  const rest = (await call("items", { run_id: evaluation })).items as { id: string }[];
  if (!rest.length) throw new Error("evaluation got nothing");
  for (const item of rest) await call("label", { item_id: item.id, intent: "other", should_create: false });
  await call("reveal", { run_id: evaluation });
  equal((await raw("promote", { item_id: rest[0].id })).status, 400, "evaluation cannot feed examples");
  equal([...gmailMethods], ["GET"], "Gmail was only read");
});
