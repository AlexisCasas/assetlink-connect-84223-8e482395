// GMAIL-IA-01D: worker authentication, and a guard on the deployed handler, which runs with verify_jwt=false.
import { authorizeWorker, WORKER_HEADER } from "./ai-worker-auth.ts";
import { createHandler } from "./handler.ts";

function equal(actual: unknown, expected: unknown, label = "") {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${label} expected ${e} got ${a}`);
}

const organization = "11111111-1111-4111-8111-111111111111";
const secret = "synthetic-worker-secret-0123456789abcdef";
const env: Record<string, string> = {
  ROMAX_GMAIL_AI_WORKER_ENABLED: "true", ROMAX_GMAIL_AI_WORKER_SECRET: secret, ROMAX_GMAIL_ORGANIZATION_ID: organization,
};
const request = (headers: Record<string, string> = { [WORKER_HEADER]: secret }, method = "POST") =>
  new Request("https://example.test/worker", { method, headers });
const auth = (overrides: Record<string, string>, req = request()) => authorizeWorker(req, (n) => ({ ...env, ...overrides })[n]);

Deno.test("worker is disabled unless the flag is exactly true", async () => {
  for (const value of ["", "false", "TRUE", "1"]) {
    equal(await auth({ ROMAX_GMAIL_AI_WORKER_ENABLED: value }), { ok: false, status: 403 }, value);
  }
  equal(await authorizeWorker(request(), () => undefined), { ok: false, status: 403 });
});
Deno.test("worker fails closed on weak or missing configuration", async () => {
  equal(await auth({ ROMAX_GMAIL_AI_WORKER_SECRET: "" }, request({})), { ok: false, status: 503 });
  equal(await auth({ ROMAX_GMAIL_AI_WORKER_SECRET: "short" }), { ok: false, status: 503 });
  equal(await auth({ ROMAX_GMAIL_ORGANIZATION_ID: "" }), { ok: false, status: 503 });
});
Deno.test("worker rejects wrong secrets, user tokens, browsers and other methods", async () => {
  equal(await auth({}, request({})), { ok: false, status: 401 });
  equal(await auth({}, request({ [WORKER_HEADER]: secret + "x" })), { ok: false, status: 401 });
  equal(await auth({}, request({ Authorization: "Bearer " + secret })), { ok: false, status: 401 });
  equal(await auth({}, request({ [WORKER_HEADER]: secret, Origin: "https://example.test" })), { ok: false, status: 403 });
  equal(await auth({}, request({ [WORKER_HEADER]: secret }, "GET")), { ok: false, status: 405 });
});
Deno.test("worker organization comes from server configuration", async () => {
  equal(await auth({}), { ok: true, organizationId: organization });
});

const ACTIONS = ["status", "start", "complete", "preview", "confirm_import", "enrichment_preview", "save_enrichment",
  "discover_attachments", "quarantine_attachments", "download_unscanned_attachment", "verify", "disconnect", "unknown"];
const origin = "https://example.test";
const configuration: Record<string, string> = {
  ROMAX_GMAIL_ORGANIZATION_ID: organization, ROMAX_GMAIL_EXPECTED_EMAIL: "pilot@example.test", ROMAX_GMAIL_APP_ORIGIN: origin,
  ROMAX_GMAIL_CLIENT_ID: "synthetic", ROMAX_GMAIL_CLIENT_SECRET: "synthetic", ROMAX_GMAIL_ENCRYPTION_KEY: "synthetic",
};
function handler(authenticated: boolean) {
  const touched = { database: 0, network: 0 };
  const handle = createHandler({
    authenticate: () => authenticated ? Promise.resolve({ id: "intruder" }) : Promise.reject(new Error("Unauthorized")),
    service: () => {
      touched.database++;
      // Membership lookup that finds nothing.
      const query: Record<string, unknown> = {};
      for (const method of ["from", "select", "eq"]) query[method] = () => query;
      query.limit = () => Promise.resolve({ data: [], error: null });
      return query as never;
    },
    request: () => { touched.network++; return Promise.reject(new Error("no network")); },
    readEnv: (n) => configuration[n] ?? "",
  });
  const call = (action: string, organization_id = organization) =>
    handle(new Request("https://example.test/fn", { method: "POST", headers: { Origin: origin }, body: JSON.stringify({ action, organization_id }) }));
  return { touched, call };
}

Deno.test("every action rejects an unauthenticated caller before touching data", async () => {
  const { touched, call } = handler(false);
  for (const action of ACTIONS) equal((await call(action)).status, 401, action);
  equal(touched, { database: 0, network: 0 });
});
Deno.test("every action rejects another organization before touching data", async () => {
  const { touched, call } = handler(true);
  for (const action of ACTIONS) equal((await call(action, "22222222-2222-4222-8222-222222222222")).status, 403, action);
  equal(touched, { database: 0, network: 0 });
});
Deno.test("every action rejects a signed-in user who is not the owner", async () => {
  const { touched, call } = handler(true);
  for (const action of ACTIONS) equal((await call(action)).status, 403, action);
  equal(touched.network, 0);
});
