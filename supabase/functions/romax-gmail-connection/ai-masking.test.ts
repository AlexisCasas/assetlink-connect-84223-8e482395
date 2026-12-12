// ACT-03a: what actually leaves for the provider. The HTTP request is intercepted; every value
// below is invented.
import { type Deps, type Job, type Payload, processJob, type SourceMessage } from "./ai-engine.ts";
import { createProviderClassifier, type Ledger, type ProviderConfig, type Settlement } from "./ai-provider.ts";
import { createGmailReader } from "./ai-gmail.ts";
import { maskText } from "../romax-gmail-ai-shadow/mask.ts";

function ok(condition: unknown, message: string) {
  if (!condition) throw new Error(message);
}
const config: ProviderConfig = {
  provider: "test", adapter: "openai-compatible", baseUrl: "https://ai.invalid", path: "/chat", model: "m",
  apiKey: "synthetic-key", authStyle: "bearer", authHeader: "Authorization", structuredOutput: "none",
  tokenParam: "max_tokens", temperature: null, reasoningEffort: null, timeoutMs: 1000, maxRetries: 0,
  maxOutputTokens: 200, maxInputChars: 24000, inputUsdPerMTok: 1, outputUsdPerMTok: 1,
  dailyBudgetUsd: 1, monthlyBudgetUsd: 10,
};
const job: Job = { id: "job", organizationId: "org", messageId: "m2", threadId: "t", leaseToken: "l" };
const TOKEN = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJzeW50aGV0aWMifQ.c2ludGV0aWNv";
const PRIVATE = [
  "Marisol", "Quispe", "marisol.quispe", "Tadeo", "Huarcaya", "987 654 321", "987654321", "45871236",
  "001234567", "X1234567", "000-1234567", "193-1234567-0-12", "00219300123456701234",
  "drive.google.com/file", "bit.ly/3synthetic", "https://portal.clienteandino.example", TOKEN,
  "a3f5c9e17b2d4860a1c3e5f7092b4d6e",
];
const KEPT = [
  "25 m2", "drywall", "3 tableros", "220V", "IP65", "NTP 370.304", "SC-2026-00123", "SC-10001", "S/ 12,500.00", "15/12/2026",
  "12x24 mm", "250 kg", "Favor coordinar visita",
];
const FIRST = "Estimados, soy Tadeo Huarcaya. Mi DNI 45871236, CE 001234567 y pasaporte X1234567.\n" +
  "Depositar a Scotiabank cta 000-1234567, BCP 193-1234567-0-12, CCI 00219300123456701234.";
const TARGET = [
  "Favor coordinar visita a Marisol para cotizar 25 m2 de drywall, 3 tableros de 220V IP65 (NTP 370.304),",
  "planchas de 12x24 mm y 250 kg de perfiles. Referencias SC-2026-00123 y SC-10001, presupuesto referencial S/ 12,500.00.",
  "Plazo 15/12/2026. Planos en drive.google.com/file/d/abc123/view y bit.ly/3synthetic o",
  "https://portal.clienteandino.example/docs?token=abc",
  `Clave ${TOKEN} hash a3f5c9e17b2d4860a1c3e5f7092b4d6e`,
  "Escribir a marisol.quispe@clienteandino.example o al 987 654 321.",
  "Saludos",
  "Marisol Quispe",
].join("\n");

const message = (id: string, body: string): SourceMessage => ({
  id, from: '"Marisol Quispe" <marisol.quispe@clienteandino.example>',
  subject: "Solicito cotizacion - Marisol Quispe 987654321", body, receivedAt: "2026-12-12T12:00:00Z",
  labels: ["INBOX"], listUnsubscribe: false,
  senderAuth: { status: "authenticated", reason: "dmarc_pass", spf: "pass", dkim: "pass", dmarc: "pass" },
});

async function run(messages: SourceMessage[]) {
  const sent: string[] = [], settled: Settlement[] = [], logged: string[] = [];
  let applied: Payload | null = null;
  const ledger: Ledger = {
    reserve: () => Promise.resolve("r"),
    settle: (_r, s) => (settled.push(s), Promise.resolve()),
  };
  // A provider that quotes, as evidence, a line exactly as it received it.
  const request = ((_url: string, init: RequestInit) => {
    sent.push(String(init.body));
    const user = JSON.parse(JSON.parse(String(init.body)).messages[1].content);
    const target = user.messages.find((m: { id: string }) => m.id === user.target_message_id);
    const excerpt = target.text.split("\n").find((l: string) => l.includes("Favor coordinar visita"));
    const content = JSON.stringify({
      version: "1", intent: "quote_request", reason: "request",
      evidence: [{ messageId: target.id, excerpt }],
    });
    return Promise.resolve(new Response(JSON.stringify({
      choices: [{ finish_reason: "stop", message: { content } }], usage: { prompt_tokens: 1, completion_tokens: 1 },
    })));
  }) as typeof fetch;
  const provider = createProviderClassifier(config, ledger, request);
  const deps: Deps = {
    classifierVersion: provider.version,
    loadThread: () => Promise.resolve({ messages, complete: true }),
    classify: (texts, target) => provider.classify(job, texts, target),
    match: () => Promise.resolve("none"),
    autoEnabled: () => Promise.resolve(true),
    apply: (_job, payload) => (applied = payload, Promise.resolve({ outcome: "applied" })),
  };
  const originals = { log: console.log, warn: console.warn, error: console.error, info: console.info };
  for (const name of Object.keys(originals) as (keyof typeof originals)[]) {
    console[name] = (...args: unknown[]) => void logged.push(args.map(String).join(" "));
  }
  try {
    await processJob(job, deps);
  } finally {
    Object.assign(console, originals);
  }
  return { sent, settled, logged, applied: applied as Payload | null };
}

Deno.test("the request to the provider carries no personal data and keeps what the request needs", async () => {
  const result = await run([message("m1", FIRST), message("m2", TARGET)]);
  ok(result.sent.length === 1, "one request expected");
  for (const value of PRIVATE) ok(!result.sent[0].includes(value), "sent to the provider: " + value);
  for (const value of KEPT) ok(result.sent[0].includes(value), "lost: " + value);
  const bookkeeping = JSON.stringify([result.settled, result.logged]);
  for (const value of PRIVATE) ok(!bookkeeping.includes(value), "in logs or usage: " + value);
});

Deno.test("evidence quoted from masked text is accepted and the original stays inside", async () => {
  const { applied } = await run([message("m1", FIRST), message("m2", TARGET)]);
  ok(applied && applied.action !== "retry", "no decision");
  if (!applied || applied.action === "retry") return;
  ok(applied.action === "create", "masking turned a valid request into: " + applied.reason);
  ok(applied.source.sender === "marisol.quispe@clienteandino.example", "sender must stay original");
  ok(applied.source.subject.includes("Marisol Quispe"), "subject must stay original");
  ok(applied.source.snippet.includes("visita a Marisol"), "snippet must stay original");
  ok(applied.references.includes("SC-10001"), "reference lost");
  ok(!JSON.stringify(applied.evidence).includes("Marisol"), "evidence is stored as the model saw it");
});

Deno.test("if masking fails nothing is sent and there is no fallback", async () => {
  const broken = message("m2", TARGET);
  Object.defineProperty(broken, "payload", {
    enumerable: true,
    get() {
      throw new Error("Marisol Quispe");
    },
  });
  const result = await run([broken]);
  ok(result.sent.length === 0, "the provider was called");
  ok(result.applied?.action === "retry" && result.applied.error_code === "internal", "expected an internal retry");
  ok(!JSON.stringify([result.applied, result.logged, result.settled]).includes("Marisol"), "the error leaked content");
});

Deno.test("masking twice changes nothing, so the shadow path keeps its text", () => {
  for (const text of [FIRST, TARGET]) {
    const once = maskText(text);
    ok(maskText(once) === once, "not stable: " + once);
  }
});

Deno.test("labelled numbers are hidden and ordinary wording survives", () => {
  ok(maskText("La empresa cuenta con 1500000 unidades") === "La empresa cuenta con 1500000 unidades", "quantity hidden");
  ok(maskText("Certificado CE 2014, codigo TBL-220-IP65-2026") === "Certificado CE 2014, codigo TBL-220-IP65-2026", "code hidden");
  ok(maskText("Huella " + "A".repeat(70)) === "Huella " + "A".repeat(70), "a ruler of letters is not a hash");
  ok(maskText("necesitamos cotizar pintura para Carlos") === "necesitamos cotizar pintura para [persona]", "context lost");
});

Deno.test("a body cut by the size limit does not end in half an address", async () => {
  const body = "Favor cotizar pintura. Escribir a marisol.quispe@clienteandino.example";
  const data = btoa(body).replace(/\+/g, "-").replace(/\//g, "_");
  const reader = createGmailReader((() => Promise.resolve(new Response(JSON.stringify({
    id: "t", messages: [{ id: "m2", internalDate: "1", payload: { mimeType: "text/plain", headers: [], body: { data } } }],
  })))) as typeof fetch, "token");
  const thread = await reader.thread("t", "m2", body.indexOf("@") + 4);
  ok(!thread.complete, "a cut thread is not complete");
  ok(!thread.messages[0].body.includes("marisol"), "partial address kept: " + thread.messages[0].body);
});
