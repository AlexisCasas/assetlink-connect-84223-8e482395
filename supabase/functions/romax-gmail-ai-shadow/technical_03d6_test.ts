// GMAIL-IA-03D.6: synthetic data only. No network, no database; every name is invented.
import { seal, importKey } from "../romax-gmail-connection/crypto.ts";
import { createShadowHandler, type ShadowDeps } from "./handler.ts";
import { maskText, OMITTED, omitTechnical } from "./mask.ts";
import { PROMPT_VERSION } from "./classify.ts";

function check(ok: boolean, label: string) {
  if (!ok) throw new Error(label);
}
const same = (value: string) => check(omitTechnical(value) === value, "changed: " + JSON.stringify(omitTechnical(value)));
const BLOB = "Qm9ndXNPcGFxdWUrU3ludGhldGljL1BheWxvYWQwMTIzNDU2Nzg5QWJDZEVmR2hJaktsTW5PcA";

const BOUNCE = [
  "Delivery has failed to these recipients or groups:",
  "",
  "Jefe de Tienda Acme (tienda@acme.example)",
  "The recipient's mailbox is full and can't accept messages now.",
  "",
  "Diagnostic information for administrators:",
  "",
  "Generating server: MX0001.EXAMPLE.PROD.TEST",
  "",
  "tienda@acme.example",
  "Remote server returned '554 5.2.2 mailbox full; STOREDRV.Deliver.Exception:Quota; [BeginDiagnosticData]1.84300:12345678[EndDiagnosticData]'",
  "",
  "Original message headers:",
  "",
  "ARC-Seal: i=1; a=rsa-sha256; s=synthetic;",
  " b=" + BLOB,
  "Received: from mail.example (203.0.113.7)",
  " by mx.example with SMTPS id abc123",
  "DKIM-Signature: v=1; a=rsa-sha256;",
  "\th=from:to:subject;",
  "b=" + BLOB,
  "From: Zulema Quispe <zulema@cliente.example>",
  "Subject: Visita tecnica SC-0000157011-2026",
  "X-Microsoft-Antispam: BCL:0;",
  "X-Microsoft-Antispam-Message-Info:",
  " =?us-ascii?Q?" + BLOB + "?=",
  " =?us-ascii?Q?" + BLOB + "?=",
  "X-MS-Exchange-CrossTenant-Id: 00000000-0000-0000-0000-000000000000",
].join("\n");

Deno.test("03D6 removes transport headers, diagnostics and opaque blocks of a bounce", () => {
  const out = maskText(BOUNCE);
  for (const gone of [BLOB.slice(0, 30), "ARC-Seal", "DKIM", "Received", "SMTPS", "Antispam", "CrossTenant", "STOREDRV", "DiagnosticData", "MX0001", "203.0.113.7", "Zulema", "Quispe"]) {
    check(!out.includes(gone), "still present: " + gone + "\n" + out);
  }
  for (const kept of ["Delivery has failed", "mailbox is full", "554 5.2.2 mailbox full", "Jefe de Tienda Acme", "Original message headers:", "SC-0000157011-2026", "Subject: Visita tecnica", OMITTED]) {
    check(out.includes(kept), "lost: " + kept + "\n" + out);
  }
  check(!out.includes(OMITTED + "\n" + OMITTED), "repeated markers\n" + out);
  check(maskText(out) === out, "not stable");
});

Deno.test("03D6 removes encoded bodies, data URIs and encrypted blocks", () => {
  const line = BLOB.slice(0, 76);
  for (const block of [[line, line, line, "QWJjMTI="].join("\n"), BLOB.repeat(3), "data:image/png;base64," + BLOB, "-----BEGIN PGP MESSAGE-----\n" + BLOB + "\n-----END PGP MESSAGE-----"]) {
    const out = omitTechnical("Antes\n" + block + "\nDespues");
    check(out === "Antes\n" + OMITTED + "\nDespues", JSON.stringify(out));
  }
});

Deno.test("03D6 keeps references, amounts, quantities, requirements, companies and sites", () => {
  same([
    "Estimados, favor cotizar para Acme Retail S.A.C., sede Los Olivos (almacen 2):",
    "- 24 und luminarias LED 36W IP65 4000K, 120 m2 de pintura epoxica",
    "- Tablero TG-220V, cable N2XOH 3x10 mm2, presupuesto S/ 12,500.00 + IGV",
    "Referencias: SC-0000157011-2026, OC 4500012345, RMX-2026-0212, TK-20261016-161819",
    "Fecha limite 23/10/2026. Received: 3 cajas. Content-Type: no aplica",
    "X-200: modelo de bomba solicitado",
  ].join("\n"));
});

Deno.test("03D6 keeps codes and long lines that are not an encoded block", () => {
  same("Codigo de producto\nAB12CD34EF56GH78IJ90KL12MN34OP56QR78ST90UV12WX34YZ56AB78CD90EF12\nCantidad 4");
  same("_".repeat(90) + "\n" + "=".repeat(70) + "\n" + "A".repeat(70));
});

// ---- Review and sending share one text, protected by the digest ----

const ORG = "11111111-1111-4111-8111-111111111111", RUN = "22222222-2222-4222-8222-222222222222";
const ITEM = "33333333-3333-4333-8333-333333333333", ACTOR = "44444444-4444-4444-8444-444444444444";
const KEY = btoa("k".repeat(32));

async function harness(send: boolean) {
  const env: Record<string, string> = {
    ROMAX_AI_SHADOW_ENABLED: "true", ROMAX_AI_SHADOW_SEND_ENABLED: String(send), ROMAX_GMAIL_ORGANIZATION_ID: ORG,
    ROMAX_GMAIL_EXPECTED_EMAIL: "buzon@romax.example", ROMAX_GMAIL_CLIENT_ID: "id", ROMAX_GMAIL_CLIENT_SECRET: "secret",
    ROMAX_GMAIL_ENCRYPTION_KEY: KEY, ROMAX_AI_PROVIDER: "test", ROMAX_AI_BASE_URL: "https://ai.example/v1",
    ROMAX_AI_MODEL: "test-model", ROMAX_AI_API_KEY: "synthetic-key-0001", ROMAX_AI_PRICE_INPUT_USD_PER_MTOK: "1",
    ROMAX_AI_PRICE_OUTPUT_USD_PER_MTOK: "1", ROMAX_AI_DAILY_BUDGET_USD: "1", ROMAX_AI_MONTHLY_BUDGET_USD: "10",
  };
  const ciphertext = await seal(await importKey(KEY), "refresh", ORG + ":refresh");
  const rows: Record<string, unknown> = {
    romax_gmail_connections: { status: "connected", mailbox_email: "buzon@romax.example", refresh_ciphertext: ciphertext, connected_at: null },
    romax_ai_shadow_runs: { id: RUN, status: "labeling", model: "test-model", prompt_version: PROMPT_VERSION },
    romax_ai_shadow_items: { id: ITEM, run_id: RUN, message_id: "m1", thread_id: "t1" },
  };
  const service = () => ({
    from(table: string) {
      const one = rows[table];
      const many = table === "romax_ai_shadow_items"
        ? [{ ...(one as object), romax_ai_shadow_labels: [{ version: 1 }], romax_ai_shadow_predictions: [] }]
        : [one];
      // deno-lint-ignore no-explicit-any
      const query: any = {
        select: () => query, eq: () => query, order: () => query,
        maybeSingle: () => Promise.resolve({ data: one, error: null }),
        then: (done: (v: unknown) => unknown) => done({ data: many, error: null }),
      };
      return query;
    },
    rpc: (name: string) => Promise.resolve({ data: name.endsWith("reserve") ? "reservation" : {}, error: null }),
  }) as unknown as ReturnType<ShadowDeps["service"]>;

  const sent: string[] = [];
  const mail = { text: BOUNCE };
  const json = (value: unknown) => new Response(JSON.stringify(value));
  const request = ((input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith("https://oauth2.googleapis.com/")) return Promise.resolve(json({ access_token: "token" }));
    if (url.includes("/profile")) return Promise.resolve(json({ emailAddress: "buzon@romax.example", historyId: "1" }));
    if (url.includes("/threads/t1")) {
      return Promise.resolve(json({
        id: "t1",
        messages: [{
          id: "m1", labelIds: ["INBOX"], internalDate: "1790000000000",
          payload: {
            mimeType: "text/plain",
            headers: [{ name: "From", value: "compras@cliente.example" }, { name: "Subject", value: "Undeliverable: Visita tecnica" }],
            body: { data: btoa(mail.text).replace(/\+/g, "-").replace(/\//g, "_") },
          },
        }],
      }));
    }
    if (url.startsWith("https://ai.example/")) sent.push(String(init?.body));
    return Promise.resolve(new Response("{}", { status: 200 }));
  }) as typeof fetch;

  const handler = createShadowHandler({ readEnv: (n) => env[n], request, service, user: () => Promise.resolve(ACTOR) });
  const call = async (body: Record<string, unknown>) => {
    const response = await handler(new Request("https://fn.example", { method: "POST", body: JSON.stringify({ organization_id: ORG, ...body }) }));
    return { status: response.status, data: await response.json() };
  };
  return { call, sent, mail };
}

const review = async (call: Awaited<ReturnType<typeof harness>>["call"]) => {
  const out = await call({ action: "item", item_id: ITEM });
  check(out.status === 200, "item " + out.status + " " + JSON.stringify(out.data));
  return out.data as { review_digest: string; messages: { subject: string; body: string }[] };
};

Deno.test("03D6 the provider receives exactly the reviewed text", async () => {
  const { call, sent } = await harness(true);
  const reviewed = await review(call);
  const out = await call({ action: "classify", run_id: RUN, item_id: ITEM, review_digest: reviewed.review_digest });
  check(out.status === 200 && sent.length === 1, "classify " + out.status + " " + JSON.stringify(out.data));
  const user = JSON.parse(JSON.parse(sent[0]).messages[1].content);
  check(user.messages[0].text === reviewed.messages[0].subject + "\n" + reviewed.messages[0].body, "text differs");
  check(!sent[0].includes(BLOB.slice(0, 30)) && !sent[0].includes("DKIM"), "technical content sent");
});

Deno.test("03D6 a stale digest is rejected and nothing is sent", async () => {
  const { call, sent, mail } = await harness(true);
  const reviewed = await review(call);
  mail.text += "\nTexto agregado despues de revisar";
  const out = await call({ action: "classify", run_id: RUN, item_id: ITEM, review_digest: reviewed.review_digest });
  check(out.status === 409 && out.data.error === "privacy_content_changed", JSON.stringify(out));
  check(sent.length === 0, "sent");
});

Deno.test("03D6 the send switch off blocks every provider call", async () => {
  const { call, sent } = await harness(false);
  const reviewed = await review(call);
  const out = await call({ action: "classify", run_id: RUN, item_id: ITEM, review_digest: reviewed.review_digest });
  check(out.status === 403, JSON.stringify(out));
  check(sent.length === 0, "sent");
});
