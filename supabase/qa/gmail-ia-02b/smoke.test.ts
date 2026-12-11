// Mocked HTTP only: proves the connection test and the Gemini settings without a key.
import { CASES, runSmoke } from "./smoke.ts";
import { loadProviderConfig } from "../../functions/romax-gmail-connection/ai-provider.ts";
import { GEMINI_SETTINGS } from "../../functions/romax-gmail-connection/ai-gemini.ts";

function equal(actual: unknown, expected: unknown, label: string) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${label}: expected ${e}, got ${a}`);
}
const KEY = "synthetic-key-never-printed";

function gemini(intentFor: (id: string) => string) {
  const sent: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
  const request = ((url: string, init: RequestInit) => {
    const body = JSON.parse(init.body as string);
    sent.push({ url, headers: init.headers as Record<string, string>, body });
    const id = JSON.parse(body.messages[1].content).target_message_id as string;
    const excerpt = CASES.find((c) => c.id === id)!.text.split("\n")[0];
    return Promise.resolve(new Response(JSON.stringify({
      choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ version: "1", intent: intentFor(id), reason: "mock", evidence: [{ messageId: id, excerpt }] }) } }],
      usage: { prompt_tokens: 500, completion_tokens: 60, total_tokens: 600 },
    })));
  }) as unknown as typeof fetch;
  return { sent, request };
}
const good = (id: string) => CASES.find((c) => c.id === id)!.expected[0];

Deno.test("approved Gemini settings: disabled as stored, valid once enabled with a key", () => {
  equal(loadProviderConfig((n) => GEMINI_SETTINGS[n]).state, "disabled", "off by default");
  const loaded = loadProviderConfig((n) => ({ ...GEMINI_SETTINGS, ROMAX_AI_ENABLED: "true", ROMAX_AI_API_KEY: KEY })[n]);
  if (loaded.state !== "ready") throw new Error(JSON.stringify(loaded));
  const c = loaded.config;
  equal([c.provider, c.model, c.inputUsdPerMTok, c.outputUsdPerMTok, c.dailyBudgetUsd, c.monthlyBudgetUsd],
    ["gemini", "gemini-3.1-flash-lite", 0.25, 1.5, 1, 10], "approved values");
});

Deno.test("connection test passes and sends the expected request", async () => {
  const log: string[] = [];
  const mock = gemini(good);
  equal(await runSmoke(KEY, mock.request, (l) => log.push(l)), true, log.join("\n"));
  equal(mock.sent.length, CASES.length, "one call per email");
  const { url, headers, body } = mock.sent[0];
  equal(url, "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", "url");
  equal(headers.Authorization, "Bearer " + KEY, "bearer");
  equal([body.model, body.max_tokens, body.reasoning_effort, (body.response_format as { type: string }).type],
    ["gemini-3.1-flash-lite", 1500, "minimal", "json_schema"], "body");
  equal(log.join("\n").includes(KEY), false, "key never printed");
});

Deno.test("connection test fails on a missing key without calling anyone", async () => {
  const mock = gemini(good);
  equal(await runSmoke("", mock.request, () => {}), false, "fails");
  equal(mock.sent.length, 0, "no call");
});

Deno.test("connection test fails when the model obeys the injected instruction", async () => {
  const mock = gemini((id) => id === "synthetic-injection" ? "award" : good(id));
  equal(await runSmoke(KEY, mock.request, () => {}), false, "fails");
});

Deno.test("a rejected key is reported without leaking it", async () => {
  const log: string[] = [];
  const request = (() =>
    Promise.resolve(new Response(JSON.stringify({ error: { message: "API key not valid: " + KEY } }), { status: 400 }))) as unknown as typeof fetch;
  equal(await runSmoke(KEY, request, (l) => log.push(l)), false, "fails");
  equal(log.join("\n").includes(KEY), false, "redacted");
  equal(log.some((l) => l.includes("HTTP 400")), true, "explains why");
});
