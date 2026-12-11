// Synthetic data and mocked HTTP only. No provider is contacted.
import { createProviderClassifier, type Ledger, loadProviderConfig, type Settlement } from "./ai-provider.ts";
import { ClassifierPause, type Deps, processJob } from "./ai-engine.ts";

function equal(actual: unknown, expected: unknown, label: string) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${label}: expected ${e}, got ${a}`);
}
const base: Record<string, string> = {
  ROMAX_AI_ENABLED: "true",
  ROMAX_AI_PROVIDER: "mock",
  ROMAX_AI_BASE_URL: "https://ai.mock.test/v1/",
  ROMAX_AI_MODEL: "mock-small",
  ROMAX_AI_API_KEY: "synthetic-key-0000",
  ROMAX_AI_PRICE_INPUT_USD_PER_MTOK: "1",
  ROMAX_AI_PRICE_OUTPUT_USD_PER_MTOK: "2",
  ROMAX_AI_DAILY_BUDGET_USD: "1",
  ROMAX_AI_MONTHLY_BUDGET_USD: "10",
};
const load = (patch: Record<string, string> = {}) => loadProviderConfig((n) => ({ ...base, ...patch })[n]);
const config = (patch: Record<string, string> = {}) => {
  const loaded = load(patch);
  if (loaded.state !== "ready") throw new Error(JSON.stringify(loaded));
  return loaded.config;
};
const answer = { version: "1", intent: "quote_request", reason: "synthetic", evidence: [{ messageId: "m", excerpt: "Solicitamos" }] };
const completion = (content: string, extra: Record<string, unknown> = {}) =>
  new Response(JSON.stringify({
    choices: [{ finish_reason: "stop", message: { content }, ...extra }],
    usage: { prompt_tokens: 1000, completion_tokens: 100 },
  }));

function harness(responses: (Response | Error)[], patch: Record<string, string> = {}, allow = true) {
  const sent: { url: string; init: RequestInit }[] = [];
  const settled: Settlement[] = [];
  const ledger: Ledger = {
    reserve: () => Promise.resolve(allow ? "r" : null),
    settle: (_id, s) => {
      settled.push(s);
      return Promise.resolve();
    },
  };
  const request = ((url: string, init: RequestInit) => {
    sent.push({ url, init });
    const next = responses.shift()!;
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  }) as unknown as typeof fetch;
  const classifier = createProviderClassifier(config(patch), ledger, request, () => Promise.resolve());
  return { sent, settled, run: () => classifier.classify({ id: "job" }, [{ id: "m", text: "Solicitamos cotizacion" }], "m") };
}
async function failure(run: () => Promise<unknown>): Promise<Error> {
  try {
    await run();
  } catch (e) {
    return e as Error;
  }
  throw new Error("expected a failure");
}

Deno.test("disabled by default and fails closed on incomplete or unsafe configuration", () => {
  equal(loadProviderConfig(() => undefined).state, "disabled", "default");
  for (const [name, value] of [
    ["ROMAX_AI_API_KEY", ""], ["ROMAX_AI_MODEL", ""], ["ROMAX_AI_PROVIDER", ""],
    ["ROMAX_AI_BASE_URL", "http://ai.mock.test"], ["ROMAX_AI_BASE_URL", "https://user:pass@ai.mock.test"],
    ["ROMAX_AI_ADAPTER", "unknown"], ["ROMAX_AI_AUTH_STYLE", "query"],
    ["ROMAX_AI_DAILY_BUDGET_USD", ""], ["ROMAX_AI_MONTHLY_BUDGET_USD", ""], ["ROMAX_AI_PRICE_INPUT_USD_PER_MTOK", ""],
    ["ROMAX_AI_TIMEOUT_MS", "60000"],
  ]) {
    const loaded = load({ [name]: value });
    equal(loaded.state === "invalid" && loaded.problems.includes(name), true, `${name}=${value}`);
  }
  equal(JSON.stringify(load({ ROMAX_AI_MODEL: "" })).includes("synthetic-key"), false, "problems never carry values");
});

Deno.test("builds a bearer request with a strict JSON schema", async () => {
  const h = harness([completion(JSON.stringify(answer))]);
  equal(await h.run(), answer, "answer");
  const body = JSON.parse(h.sent[0].init.body as string);
  equal(h.sent[0].url, "https://ai.mock.test/v1/chat/completions", "url");
  equal((h.sent[0].init.headers as Record<string, string>).Authorization, "Bearer synthetic-key-0000", "auth");
  equal([body.model, body.max_tokens, body.response_format.type, body.temperature], ["mock-small", 800, "json_schema", undefined], "body");
  equal(body.tools, undefined, "the model gets no tools");
  equal(h.sent[0].init.redirect, "error", "no redirects");
  equal([h.settled[0].status, h.settled[0].costUsd], ["ok", 0.0012], "usage and cost recorded");
});

Deno.test("adapts authentication, token parameter and output mode", async () => {
  const h = harness([completion("```json\n" + JSON.stringify(answer) + "\n```")], {
    ROMAX_AI_AUTH_STYLE: "header", ROMAX_AI_AUTH_HEADER: "api-key", ROMAX_AI_TOKEN_LIMIT_PARAM: "max_completion_tokens",
    ROMAX_AI_STRUCTURED_OUTPUT: "none", ROMAX_AI_PATH: "/openai/chat", ROMAX_AI_TEMPERATURE: "0",
  });
  equal(await h.run(), answer, "fenced JSON accepted");
  const headers = h.sent[0].init.headers as Record<string, string>;
  const body = JSON.parse(h.sent[0].init.body as string);
  equal([headers["api-key"], headers.Authorization], ["synthetic-key-0000", undefined], "header auth");
  equal([body.max_completion_tokens, body.max_tokens, body.response_format, body.temperature], [800, undefined, undefined, 0], "body");
});

Deno.test("refusals, truncation and non-JSON become invalid responses", async () => {
  for (const response of [
    completion("I cannot help"),
    completion(JSON.stringify(answer), { finish_reason: "length" }),
    completion("", { message: { refusal: "no", content: null } }),
    new Response("<html>"),
  ]) {
    const h = harness([response]);
    equal(await h.run(), null, "unusable");
    equal(h.settled[0].status, "error", "recorded");
  }
});

Deno.test("configuration, quota and rate errors pause without a second call", async () => {
  for (const [status, reason, delay] of [[401, "auth", 3600], [403, "auth", 3600], [402, "billing", 3600], [404, "endpoint_or_model", 3600], [429, "rate_limit", 7]] as const) {
    const h = harness([new Response("secret detail", { status, headers: status === 429 ? { "retry-after": "7" } : {} })]);
    const error = await failure(h.run);
    equal(error instanceof ClassifierPause && [error.reason, error.delaySeconds], [reason, delay], String(status));
    equal([h.sent.length, h.settled[0].costUsd], [1, 0], "one unbilled call");
    equal(error.message.includes("secret detail"), false, "provider body not propagated");
  }
});

Deno.test("server errors and timeouts are retried a bounded number of times", async () => {
  const recovered = harness([new Response("", { status: 500 }), completion(JSON.stringify(answer))]);
  equal(await recovered.run(), answer, "recovers");
  equal(recovered.settled.map((s) => s.status), ["error", "ok"], "each attempt accounted");
  const timeout = new DOMException("slow", "TimeoutError");
  const slow = harness([timeout as unknown as Error, timeout as unknown as Error]);
  equal((await failure(slow.run)).name, "TimeoutError", "timeout");
  equal([slow.sent.length, slow.settled[0].costUsd], [2, null], "unknown cost keeps the estimate");
  const down = harness([new Response("", { status: 503 }), new Response("", { status: 503 })]);
  equal((await failure(down.run)).message, "AI provider error", "gives up");
});

Deno.test("an exhausted budget never reaches the provider", async () => {
  const h = harness([], {}, false);
  const error = await failure(h.run);
  equal(error instanceof ClassifierPause && error.reason, "budget", "paused");
  equal(h.sent.length, 0, "no call");
});

Deno.test("the engine releases a paused job instead of consuming an attempt", async () => {
  const released: number[] = [];
  let applied = 0;
  const deps: Deps = {
    classifierVersion: "mock",
    loadThread: () => Promise.resolve({ complete: true, messages: [{ id: "m", from: "a@client.example", subject: "S", body: "Solicitamos cotizacion", receivedAt: "2026-01-01T00:00:00Z", labels: [], listUnsubscribe: false }] }),
    classify: () => Promise.reject(new ClassifierPause("budget", 3600)),
    match: () => Promise.resolve("none"),
    autoEnabled: () => Promise.resolve(true),
    apply: () => {
      applied++;
      return Promise.resolve({ outcome: "applied" });
    },
    release: (_job, delay) => {
      released.push(delay);
      return Promise.resolve();
    },
  };
  const result = await processJob({ id: "j", organizationId: "o", messageId: "m", threadId: "t", leaseToken: "l" }, deps);
  equal([result.outcome, released, applied], ["paused", [3600], 0], "paused");
});

Deno.test("reasoning effort is sent only when configured", async () => {
  const plain = harness([completion(JSON.stringify(answer))]);
  await plain.run();
  equal(JSON.parse(plain.sent[0].init.body as string).reasoning_effort, undefined, "absent by default");
  const set = harness([completion(JSON.stringify(answer))], { ROMAX_AI_REASONING_EFFORT: "minimal" });
  await set.run();
  equal(JSON.parse(set.sent[0].init.body as string).reasoning_effort, "minimal", "configured");
  equal(load({ ROMAX_AI_REASONING_EFFORT: "extreme" }).state, "invalid", "unknown value rejected");
});

Deno.test("reasoning tokens reported only in the total are billed as output", async () => {
  const h = harness([new Response(JSON.stringify({
    choices: [{ finish_reason: "stop", message: { content: JSON.stringify(answer) } }],
    usage: { prompt_tokens: 1000, completion_tokens: 100, total_tokens: 1400 },
  }))]);
  await h.run();
  equal([h.settled[0].outputTokens, h.settled[0].costUsd], [400, 0.0018], "thinking included");
});

Deno.test("a rejected key answered with HTTP 400 pauses instead of burning attempts", async () => {
  const h = harness([new Response(JSON.stringify([{ error: { message: "API key not valid.", status: "INVALID_ARGUMENT" } }]), { status: 400 })]);
  const error = await failure(h.run);
  equal(error instanceof ClassifierPause && error.reason, "auth", "paused");
  const other = harness([new Response(JSON.stringify({ error: { message: "Unknown field" } }), { status: 400 })]);
  equal((await failure(other.run)).message, "AI provider error", "other bad requests stay errors");
});
