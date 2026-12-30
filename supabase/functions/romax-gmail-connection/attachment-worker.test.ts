import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { createAttachmentWorker } from "./attachment-worker.ts";

const ORG = "a0700000-0000-4000-8000-000000000001";
const SECRET = "s".repeat(40);
const ENV: Record<string, string> = {
  ROMAX_GMAIL_ATTACHMENT_AUTOMATION_ENABLED: "true",
  ROMAX_GMAIL_ATTACHMENT_WORKER_SECRET: SECRET,
  ROMAX_GMAIL_ORGANIZATION_ID: ORG,
  ROMAX_GMAIL_ATTACHMENT_DISCOVERY_ENABLED: "true",
  ROMAX_GMAIL_ATTACHMENT_QUARANTINE_ENABLED: "true",
};

// Any use of the database or of Google beyond what a case allows is a failure of that case.
function worker(env: Record<string, string>, rpc: Record<string, unknown> = {}) {
  const calls: string[] = [];
  const run = createAttachmentWorker({
    readEnv: (name) => env[name],
    request: (input) => {
      calls.push("google " + String(input));
      return Promise.resolve(new Response("{}", { status: 500 }));
    },
    service: () => ({
      rpc: (name: string) => {
        calls.push(name);
        return Promise.resolve(name in rpc ? { data: rpc[name], error: null } : { data: null, error: { code: "x" } });
      },
    }) as never,
  });
  return { run, calls };
}
const post = (secret = SECRET, headers: Record<string, string> = {}) =>
  new Request("https://example.invalid/", { method: "POST", headers: { "x-romax-worker-secret": secret, ...headers } });

Deno.test("off by default and without the right secret: nothing is touched", async () => {
  for (const [env, request, status] of [
    [{}, post(), 403],
    [ENV, post("wrong"), 401],
    [ENV, post(SECRET, { Origin: "https://example.invalid" }), 403],
  ] as const) {
    const { run, calls } = worker(env);
    assertEquals((await run(request)).status, status);
    assertEquals(calls, []);
  }
});

Deno.test("the manual switches also stop it", async () => {
  const { run, calls } = worker({ ...ENV, ROMAX_GMAIL_ATTACHMENT_QUARANTINE_ENABLED: "false" });
  assertEquals(await (await run(post())).json(), { skipped: "disabled" });
  assertEquals(calls, []);
});

Deno.test("an organization that is off reaches neither Google nor any write", async () => {
  const { run, calls } = worker(ENV, { romax_automation_mail_targets: { enabled: false, opportunities: [] } });
  assertEquals(await (await run(post())).json(), { skipped: "disabled" });
  assertEquals(calls, ["romax_automation_mail_targets"]);
});

Deno.test("a database failure is reported by code only", async () => {
  const { run } = worker(ENV);
  const response = await run(post());
  assertEquals(response.status, 503);
  assertEquals(await response.json(), { error: "database" });
});
