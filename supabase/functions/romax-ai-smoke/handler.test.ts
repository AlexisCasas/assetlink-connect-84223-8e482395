// Mocked HTTP only.
import { createSmokeHandler, SMOKE_HEADER } from "./handler.ts";
import { CASES } from "./smoke.ts";
import { GEMINI_SETTINGS } from "../romax-gmail-connection/ai-gemini.ts";

function equal(actual: unknown, expected: unknown, label: string) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${label}: expected ${e}, got ${a}`);
}
const KEY = "synthetic-key-never-returned";
const SECRET = "synthetic-smoke-secret-".padEnd(48, "x");
const base: Record<string, string> = {
  ...GEMINI_SETTINGS, ROMAX_AI_API_KEY: KEY, ROMAX_AI_SMOKE_ENABLED: "true", ROMAX_AI_SMOKE_SECRET: SECRET,
};

function setup(patch: Record<string, string> = {}) {
  const hosts: string[] = [];
  const request = ((url: string, init: RequestInit) => {
    hosts.push(new URL(url).hostname);
    const id = JSON.parse(JSON.parse(init.body as string).messages[1].content).target_message_id as string;
    const c = CASES.find((x) => x.id === id)!;
    return Promise.resolve(new Response(JSON.stringify({
      choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ version: "1", intent: c.expected[0], reason: "mock", evidence: [{ messageId: id, excerpt: c.text.split("\n")[0] }] }) } }],
      usage: { prompt_tokens: 500, completion_tokens: 60, total_tokens: 600 },
    })));
  }) as unknown as typeof fetch;
  const env = { ...base, ...patch };
  const handler = createSmokeHandler({ readEnv: (n) => env[n], request });
  const call = (headers: Record<string, string> = { [SMOKE_HEADER]: SECRET }, method = "POST", body?: string) =>
    handler(new Request("http://smoke.local/", { method, headers, body }));
  return { hosts, call };
}

Deno.test("every rejected request spends nothing", async () => {
  const cases: [string, Record<string, string>, Record<string, string> | undefined, string, number][] = [
    ["switched off", { ROMAX_AI_SMOKE_ENABLED: "" }, undefined, "POST", 403],
    ["no secret configured", { ROMAX_AI_SMOKE_SECRET: "" }, undefined, "POST", 503],
    ["weak secret", { ROMAX_AI_SMOKE_SECRET: "short" }, { [SMOKE_HEADER]: "short" }, "POST", 503],
    ["missing header", {}, {}, "POST", 401],
    ["wrong secret", {}, { [SMOKE_HEADER]: "wrong".padEnd(48, "y") }, "POST", 401],
    ["browser", {}, { [SMOKE_HEADER]: SECRET, Origin: "https://example.test" }, "POST", 403],
    ["wrong method", {}, undefined, "GET", 405],
    ["production AI switched on", { ROMAX_AI_ENABLED: "true" }, undefined, "POST", 409],
  ];
  for (const [label, env, headers, method, status] of cases) {
    const s = setup(env);
    const response = await s.call(headers, method);
    await response.body?.cancel();
    equal([response.status, s.hosts.length], [status, 0], label);
  }
});

Deno.test("authorized call tests only the provider and never returns secrets", async () => {
  const s = setup();
  const response = await s.call(undefined, "POST", JSON.stringify({ model: "other", url: "https://attacker.example" }));
  const text = await response.text();
  const body = JSON.parse(text);
  equal([response.status, body.result], [200, "PASS"], text);
  equal([...new Set(s.hosts)], ["generativelanguage.googleapis.com"], "single destination, body ignored");
  equal(body.settings, { missing: [], different: [] }, "settings match");
  equal([text.includes(KEY), text.includes(SECRET)], [false, false], "no secrets");
});

Deno.test("works with only the key stored, and names what is still missing", async () => {
  const s = setup({ ROMAX_AI_MODEL: "typo-model", ROMAX_AI_PROVIDER: "" });
  const body = await (await s.call()).json();
  equal(body.result, "PASS", "approved settings are used for the test");
  equal(body.settings, { missing: ["ROMAX_AI_PROVIDER"], different: ["ROMAX_AI_MODEL"] }, "reported by name");
});

Deno.test("a missing key fails without calling the provider", async () => {
  const s = setup({ ROMAX_AI_API_KEY: "" });
  const body = await (await s.call()).json();
  equal([body.result, s.hosts.length], ["FAIL", 0], "fails");
});
