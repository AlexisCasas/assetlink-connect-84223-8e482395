// Synthetic data, fake database and fake provider: no network, no secrets.
import { type AssistDeps, type Caller, createAssistHandler, type Result } from "./handler.ts";

const equal = (actual: unknown, expected: unknown, message = "") => {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${message} expected ${JSON.stringify(expected)} got ${JSON.stringify(actual)}`);
  }
};

const ORG = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const OPPORTUNITY = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const ENV: Record<string, string> = {
  ROMAX_QUOTE_ASSIST_ENABLED: "true", ROMAX_AI_ENABLED: "true", ROMAX_AI_PROVIDER: "fake",
  ROMAX_AI_BASE_URL: "https://provider.invalid/v1", ROMAX_AI_MODEL: "fake-model", ROMAX_AI_API_KEY: "test-key-not-real",
  ROMAX_AI_PRICE_INPUT_USD_PER_MTOK: "0.25", ROMAX_AI_PRICE_OUTPUT_USD_PER_MTOK: "1.5",
  ROMAX_AI_DAILY_BUDGET_USD: "1", ROMAX_AI_MONTHLY_BUDGET_USD: "10",
};
const GOOD = {
  version: "1",
  lines: [{ kind: "item", text: "Ventilador ficticio", quantity: "12", unit: "und", sources: ["P1"] }],
};

type Options = {
  env?: Record<string, string>; anonymous?: boolean; visible?: boolean; decision?: string;
  readError?: string; reserve?: Result; answer?: unknown; status?: number;
};

function setup(options: Options = {}) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const sent: string[] = [];
  const caller: Caller = {
    userId: "cccccccc-cccc-cccc-cccc-cccccccccccc",
    opportunity: () => Promise.resolve({
      data: options.visible === false ? null : { organization_id: ORG, sender_email: "compras@cliente.test" }, error: null,
    }),
    attachments: () => Promise.resolve({
      data: [{ id: "dddddddd-dddd-dddd-dddd-dddddddddddd", filename: "secreto-ficticio.pdf",
        source_received_at: "2026-12-05T14:00:00Z", source_direction: "received" }],
      error: null,
    }),
    rpc: (name) => {
      if (options.readError) return Promise.resolve({ data: null, error: { code: options.readError } });
      if (name === "romax_extract_read_jobs") {
        return Promise.resolve({ error: null, data: [{ job_id: "j1", attachment_id: "dddddddd-dddd-dddd-dddd-dddddddddddd",
          status: "succeeded", created_at: "2026-12-05", run_id: "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee" }] });
      }
      return Promise.resolve({ error: null, data: [{ ordinal: 1, kind: "item", revision: 1,
        decision: options.decision ?? "accepted", correction: null, location: { page: 3, block: 2 },
        proposal: { description: "Ventilador ficticio, avisar al 987 654 321", quantity: "12", unit_raw: "und",
          specification: "P.U. S/ 850.00" } }] });
    },
  };
  const deps: AssistDeps = {
    readEnv: (name) => (options.env ?? ENV)[name],
    caller: () => Promise.resolve(options.anonymous ? null : caller),
    server: (name, args) => {
      calls.push({ name, args });
      return Promise.resolve(name === "romax_quote_assist_reserve"
        ? options.reserve ?? { data: "reservation-1", error: null }
        : { data: true, error: null });
    },
    request: ((_url: string, init: RequestInit) => {
      sent.push(String(init.body));
      return Promise.resolve(new Response(JSON.stringify({
        choices: [{ finish_reason: "stop", message: { content: JSON.stringify(options.answer ?? GOOD) } }],
        usage: { prompt_tokens: 100, completion_tokens: 50 },
      }), { status: options.status ?? 200 }));
    }) as typeof fetch,
  };
  const handler = createAssistHandler(deps);
  const post = async (body: unknown = { opportunity_id: OPPORTUNITY }) => {
    const response = await handler(new Request("https://fn.invalid", { method: "POST", body: JSON.stringify(body) }));
    return { status: response.status, body: await response.json() };
  };
  return { post, calls, sent };
}

Deno.test("returns a draft with its origin and sends only masked text", async () => {
  const { post, calls, sent } = setup();
  const { status, body } = await post();
  equal(status, 200);
  equal(body.lines[0].quantity, "12");
  const source = body.lines[0].sources[0];
  equal([source.filename, source.location, source.received_at, source.candidate], ["secreto-ficticio.pdf", { page: 3, block: 2 }, "2026-12-05T14:00:00Z", 1]);
  equal(sent.length, 1);
  for (const secret of ["987 654 321", "850", "secreto-ficticio", "dddddddd", "compras@", ORG, OPPORTUNITY]) {
    equal(sent[0].includes(secret), false, secret);
  }
  equal(calls.map((c) => c.name), ["romax_quote_assist_reserve", "romax_quote_assist_settle"]);
  equal([calls[0].args.p_org, calls[0].args.p_op, calls[1].args.p_status], [ORG, OPPORTUNITY, "ok"]);
});

for (const [name, options, status, code] of [
  ["switched off", { env: { ...ENV, ROMAX_QUOTE_ASSIST_ENABLED: "false" } }, 503, "disabled"],
  ["without a session", { anonymous: true }, 401, "unauthorized"],
  ["without a provider", { env: { ROMAX_QUOTE_ASSIST_ENABLED: "true" } }, 503, "provider_unavailable"],
  ["another organization's request", { visible: false }, 404, "not_found"],
  ["no permission to read proposals", { readError: "42501" }, 403, "forbidden"],
  ["nothing reviewed", { decision: "pending" }, 409, "no_reviewed_proposals"],
  ["only rejected proposals", { decision: "rejected" }, 409, "no_reviewed_proposals"],
  ["no authorization", { reserve: { data: null, error: { code: "55000" } } }, 403, "not_authorized"],
  ["repeated while in progress", { reserve: { data: null, error: { code: "55006" } } }, 409, "in_progress"],
  ["budget used up", { reserve: { data: null, error: null } }, 429, "budget"],
] as [string, Options, number, string][]) {
  Deno.test(`nothing is sent to the provider: ${name}`, async () => {
    const { post, sent } = setup(options);
    const result = await post();
    equal([result.status, result.body.error, sent.length], [status, code, 0]);
  });
}

Deno.test("an answer with an amount is discarded whole and recorded", async () => {
  const { post, calls } = setup({ answer: { version: "1", lines: [{ ...GOOD.lines[0], text: "Ventilador a S/ 850" }] } });
  const result = await post();
  equal([result.status, result.body], [502, { error: "invented_amount" }]);
  equal([calls[1].args.p_status, calls[1].args.p_code], ["error", "invented_amount"]);
});

Deno.test("a provider failure settles the reservation", async () => {
  const { post, calls } = setup({ status: 500 });
  const result = await post();
  equal([result.status, result.body.error, calls[1].args.p_code, calls[1].args.p_cost], [502, "provider_error", "http_500", null]);
});

Deno.test("only a request id is accepted", async () => {
  const { post, sent } = setup();
  equal((await post({ opportunity_id: "x" })).status, 400);
  equal(sent.length, 0);
});
