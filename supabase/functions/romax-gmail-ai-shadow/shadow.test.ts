// Synthetic data only. No network, no database.
import type { SourceMessage } from "../romax-gmail-connection/ai-engine.ts";
import { ClassifierPause } from "../romax-gmail-connection/ai-engine.ts";
import { type ShadowClassifier, shadowClassify } from "./classify.ts";
import { maskText, participants } from "./mask.ts";
import { computeMetrics, type Row } from "./metrics.ts";
import { orderPool, QUOTAS, sampleBatch, STRATA } from "./sample.ts";

function equal(actual: unknown, expected: unknown, label: string) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${label}: expected ${e}, got ${a}`);
}

Deno.test("personal identifiers are masked", () => {
  const cases: [string, string][] = [
    ["Escriba a ana.perez@cliente.example hoy", "Escriba a [correo] hoy"],
    ["Mi celular es 987 654 321.", "Mi celular es [telefono]."],
    ["Llamar al +51 987654321", "Llamar al [telefono]"],
    ["Central (01) 234-5678", "Central [telefono]"],
    ["RUC 20123456789 adjunto", "RUC [ruc] adjunto"],
    ["DNI: 45678912.", "DNI: [dni]."],
    ["CCI 00219300123456789011", "CCI [cuenta]"],
    ["Ver https://portal.example/orden?token=abc ahora", "Ver [enlace] ahora"],
  ];
  for (const [input, expected] of cases) equal(maskText(input), expected, input);
});
Deno.test("people are masked, company names and amounts are kept", () => {
  const people = participants([{
    from: "Yamileth Quispe Ccori <yquispe@acmeretail.example>",
    body: "De: Proveedor Andino S.A.C. <ventas@andino.example>",
    payload: { headers: [{ name: "To", value: '"Huaman, Percy" <phuaman@romax.example>, Acme Retail <compras@acmeretail.example>' }] },
  }]);
  const cases: [string, string][] = [
    ["Hola Percy, necesitamos pintar.", "Hola [persona], necesitamos pintar."],
    ["Estimado Ing. Rodolfo Paredes Soto:", "Estimado Ing. [persona]:"],
    ["Coordinar con Yamileth Quispe antes.", "Coordinar con [persona] antes."],
    ["Atendido por la señora QUISPE CCORI.", "Atendido por la señora [persona]."],
    ["Saludos,\n\nBrayhan Ñahui Poma\nAcme Retail", "Saludos,\n\n[persona]\nAcme Retail"],
    ["Acme Retail y Proveedor Andino S.A.C. piden S/ 1,500.00", "Acme Retail y Proveedor Andino S.A.C. piden S/ 1,500.00"],
    ["Estimados señores, buenos días", "Estimados señores, buenos días"],
    ["Sede San Miguel, tienda Santa Anita", "Sede San Miguel, tienda Santa Anita"],
    ["Plazo: julio. Adjuntamos la propuesta.", "Plazo: julio. Adjuntamos la propuesta."],
  ];
  for (const [input, expected] of cases) equal(maskText(input, people), expected, input);
});
Deno.test("exact addresses are masked, sites and quantities are kept", () => {
  const cases: [string, string][] = [
    ["Visitar Av. Javier Prado Este 4200, Surco", "Visitar [direccion], Surco"],
    ["en Jr. Las Begonias N° 451 Of. 302.", "en [direccion]."],
    ["Calle Los Pinos 123, piso 4", "[direccion]"],
    ["Carretera Central km 12.5", "[direccion]"],
    ["Mz. B Lt. 14, Urb. Los Álamos", "[direccion], Urb. Los Álamos"],
    ["tienda de la Av. Larco", "tienda de la Av. Larco"],
    ["pintar la calle 120 m2", "pintar la calle 120 m2"],
  ];
  for (const [input, expected] of cases) equal(maskText(input), expected, input);
});
Deno.test("references, dates and amounts survive masking", () => {
  const text = "SC-12345678 y SC 87654321, RMX-2026-001, plazo 15/12/2026, 2026-12-15, S/ 1,500.00, 120 m2, piso 3";
  equal(maskText(text), text, "kept");
});

const DAY = 86400000;
const FROM = new Date("2026-01-01T00:00:00Z"), TO = new Date("2026-03-01T00:00:00Z");
const KINDS = [
  { subject: "Solicitud de cotización", body: "Solicitamos cotización para pintado", bulk: false },
  { subject: "Factura del mes", body: "Adjuntamos la factura del servicio", bulk: false },
  { subject: "Saludos", body: "Feliz fin de semana a todos", bulk: false },
  { subject: "Ofertas", body: "Solicita tu cotización con descuento", bulk: true },
];
const message = (thread: string, extra: Partial<SourceMessage> = {}): SourceMessage => {
  const n = Number(thread.slice(1));
  const kind = KINDS[n % KINDS.length];
  return {
    id: "m" + n, from: `persona${n}@cliente.example`, subject: `${kind.subject} ${n}`, body: `${kind.body} ${n}.`,
    receivedAt: new Date(FROM.getTime() + DAY).toISOString(), labels: ["INBOX"], listUnsubscribe: kind.bulk,
    payload: { headers: [{ name: "From", value: `persona${n}@cliente.example` }, { name: "Subject", value: `${kind.subject} ${n}` }] },
    ...extra,
  };
};
const mailbox = {
  threadOutline: (t: string) => Promise.resolve([{ id: "m" + t.slice(1), labels: ["INBOX"], receivedAt: FROM.getTime() + DAY }]),
  thread: (t: string) => Promise.resolve({ messages: [message(t)], complete: true }),
};
const POOL = Array.from({ length: 80 }, (_, i) => "t" + i);
const none = () => ({ likely_request: 0, commercial_other: 0, non_commercial: 0, hard: 0 });
async function sample(seed: string, ids: string[], taken: string[] = [], maxThreads = 1000) {
  const { ordered } = await orderPool(seed, ids);
  const have = none(), items = [];
  let position = 0, done = false;
  while (!done) {
    const batch = await sampleBatch({
      gmail: mailbox, ordered, seed, position, from: FROM, to: TO, quotas: QUOTAS.pilot, have,
      taken: new Set([...taken, ...items.map((i) => i.thread_id)]), maxThreads, deadline: Date.now() + 10000,
    });
    for (const item of batch.items) have[item.stratum]++;
    items.push(...batch.items);
    ({ position, done } = batch);
  }
  return { items, have };
}

Deno.test("the same seed gives the same sample, in any listing order and any batch size", async () => {
  const a = await sample("seed-0001", POOL);
  const b = await sample("seed-0001", [...POOL].reverse());
  const c = await sample("seed-0001", POOL, [], 3);
  equal(b.items, a.items, "listing order");
  equal(c.items, a.items, "batches");
  const other = await sample("seed-0002", POOL);
  if (JSON.stringify(other.items) === JSON.stringify(a.items)) throw new Error("seed has no effect");
});
Deno.test("quotas are respected and nothing repeats", async () => {
  const { items, have } = await sample("seed-0001", [...POOL, ...POOL]);
  for (const s of STRATA) if (have[s] > QUOTAS.pilot[s]) throw new Error("over quota " + s);
  equal(new Set(items.map((i) => i.thread_id)).size, items.length, "unique conversations");
  equal(new Set(items.map((i) => i.fingerprint)).size, items.length, "unique text");
});
Deno.test("conversations used by the pilot never enter the evaluation", async () => {
  const pilot = (await sample("seed-0001", POOL)).items.map((i) => i.thread_id);
  const evaluation = (await sample("seed-0002", POOL, pilot)).items.map((i) => i.thread_id);
  equal(evaluation.filter((t) => pilot.includes(t)), [], "overlap");
});

const thread = (patch: Partial<SourceMessage> = {}) => ({
  complete: true,
  messages: [message("t0", {
    body: "Solicitamos cotización para pintado. Contacto 987654321 y ana@cliente.example",
    senderAuth: { status: "authenticated", reason: "dmarc_pass", spf: "pass", dkim: "pass", dmarc: "pass" },
    ...patch,
  })],
});
const classifier = (answer: (text: string) => unknown, seen: string[] = []): ShadowClassifier => ({
  version: "mock", maxInputChars: 24000,
  classify(_job, messages) {
    seen.push(messages[0].text);
    return Promise.resolve().then(() => answer(messages[0].text));
  },
});
const quote = () => ({ version: "1", intent: "quote_request", reason: "x", evidence: [{ messageId: "m0", excerpt: "Solicitamos cotización" }] });
const classify = (c: ShadowClassifier, t = thread()) =>
  shadowClassify({
    organizationId: "o", itemId: "i", threadId: "t0", messageId: "m0", thread: t, classifier: c,
    usage: () => ({ inputTokens: 10, outputTokens: 5, costUsd: 0.00001 }),
  });

Deno.test("the model only receives masked text and the decision is recorded, not applied", async () => {
  const seen: string[] = [];
  const outcome = await classify(classifier(quote, seen));
  if (seen[0].includes("987654321") || seen[0].includes("ana@")) throw new Error("unmasked text sent");
  if (outcome.kind !== "result") throw new Error(outcome.kind);
  const p = outcome.prediction;
  equal([p.valid, p.intent, p.would_action, p.rules_category, p.sender_status], [true, "quote_request", "create", "quote_request", "authenticated"], "prediction");
});
Deno.test("an unauthenticated sender would go to a person", async () => {
  const outcome = await classify(classifier(quote), thread({ senderAuth: undefined }));
  equal(outcome.kind === "result" && [outcome.prediction.would_action, outcome.prediction.would_reason], ["alert", "unauthenticated_sender"], "review");
});
Deno.test("an unusable answer counts against the model; an outage does not", async () => {
  const bad = await classify(classifier(() => ({ intent: "quote_request" })));
  equal(bad.kind === "result" && [bad.prediction.valid, bad.prediction.error_code], [false, "invalid_response"], "invalid");
  equal((await classify(classifier(() => { throw new Error("503"); }))).kind, "deferred", "outage");
  equal(await classify(classifier(() => { throw new ClassifierPause("budget", 60); })), { kind: "paused", reason: "budget" }, "budget");
});

const row = (human: string, ai: string | null, rules: string, action = "alert", blind = human): Row => ({
  final: { intent: human, should_create: human === "quote_request" },
  blind: { intent: blind, should_create: blind === "quote_request" },
  prediction: {
    classifier_called: true, valid: ai !== null, intent: ai, would_action: ai === null ? null : action,
    rules_category: rules, sender_status: "authenticated", input_tokens: 100, output_tokens: 10, latency_ms: 500,
  },
});
const many = (n: number, make: () => Row) => Array.from({ length: n }, make);

Deno.test("precision, recall, errors and confusion matrix", () => {
  const rows = [
    ...many(3, () => row("quote_request", "quote_request", "quote_request", "create")),
    row("quote_request", "follow_up", "other"),
    row("other", "quote_request", "quote_request", "create"),
    ...many(5, () => row("other", "other", "other", "exclude")),
    row("not_evaluable", "other", "other"),
  ];
  const m = computeMetrics(rows, 0.01, "evaluation");
  equal([m.ai.truePositives, m.ai.falsePositives, m.ai.falseNegatives, m.ai.trueNegatives], [3, 1, 1, 5], "counts");
  equal([m.ai.precision, m.ai.recall, m.rules.recall], [0.75, 0.75, 0.75], "rates");
  equal(m.confusion.quote_request, { quote_request: 3, follow_up: 1 }, "matrix");
  equal([m.total, m.notEvaluable, m.usage.inputTokens, m.verdict], [11, 1, 1000, "no_cumple"], "totals");
});
Deno.test("all criteria met", () => {
  const rows = [...many(20, () => row("quote_request", "quote_request", "review", "create")), ...many(30, () => row("other", "other", "other", "exclude"))];
  const m = computeMetrics(rows, 0.5, "evaluation");
  equal([m.verdict, m.criteria.map((c) => c.met)], ["cumple", [true, true, true, true, true]], "pass");
  equal(computeMetrics(rows, 0.5, "pilot").verdict, "no_concluyente", "pilot never certifies");
  equal(computeMetrics(rows, 2.01, "evaluation").verdict, "no_cumple", "over budget");
});
Deno.test("one discarded request or one invalid answer in 40 fails", () => {
  const good = many(40, () => row("quote_request", "quote_request", "other", "create"));
  equal(computeMetrics([...good, row("quote_request", "other", "other", "exclude")], 0, "evaluation").discardedRequests, 1, "discarded");
  equal(computeMetrics([...good, row("quote_request", "other", "other", "exclude")], 0, "evaluation").verdict, "no_cumple", "verdict");
  equal(computeMetrics([...good, row("other", null, "other")], 0, "evaluation").verdict, "no_cumple", "97.6% valid");
});
Deno.test("pending items and corrections are visible", () => {
  const unclassified: Row = { ...row("other", "other", "other"), prediction: null };
  const m = computeMetrics([row("quote_request", "quote_request", "other", "create", "other"), unclassified], 0, "evaluation");
  equal([m.pending, m.corrections, m.verdict, m.ai.precision, m.aiBlind.precision], [1, 1, "no_concluyente", 1, 0], "blind vs final");
});
