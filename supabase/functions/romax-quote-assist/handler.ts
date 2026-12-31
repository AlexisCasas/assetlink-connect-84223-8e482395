// QUOTE-ASSIST-01: proposes a technical draft from the reviewed document proposals of one request.
// Off unless ROMAX_QUOTE_ASSIST_ENABLED=true. Everything is read as the signed-in user, so the
// database decides who may see it. Before any model call the database must hold an unexpired
// authorization for the organization and room in its budget. Nothing of the analysis or the quote
// is written here, and nothing is logged.
import { ADAPTERS, loadProviderConfig } from "../romax-gmail-connection/ai-provider.ts";
import {
  buildPrompt, ContractError, MAX_SOURCES, PROMPT_VERSION, type Reviewed, type ReviewedValue, validateAnswer,
} from "./contract.ts";

export const MAX_OUTPUT_TOKENS = 4000;
const MAX_RESPONSE_BYTES = 256 * 1024;

export type Result = { data: unknown; error: { code?: string } | null };
/** Reads made with the caller's own session. */
export type Caller = {
  userId: string;
  opportunity(id: string): PromiseLike<Result>;
  attachments(organizationId: string, opportunityId: string): PromiseLike<Result>;
  rpc(name: string, args: Record<string, unknown>): PromiseLike<Result>;
};
export type AssistDeps = {
  readEnv(name: string): string | undefined;
  request: typeof fetch;
  /** Null when the request has no valid session. */
  caller(req: Request): Promise<Caller | null>;
  /** Server-only ledger of authorizations and spending. */
  server(name: string, args: Record<string, unknown>): PromiseLike<Result>;
};

class Refusal extends Error {
  readonly status: number;
  constructor(status: number, code: string) {
    super(code);
    this.status = status;
  }
}

const HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: HEADERS });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function unwrap(result: Result): unknown {
  if (!result.error) return result.data;
  if (result.error.code === "42501") throw new Refusal(403, "forbidden");
  throw new Refusal(503, "database");
}
const rows = <T>(result: Result): T[] => (unwrap(result) ?? []) as T[];

type Job = { job_id: string; attachment_id: string; status: string; created_at: string; run_id: string | null };
type Candidate = {
  ordinal: number; kind: string; revision: number; decision: string;
  proposal: ReviewedValue; correction: ReviewedValue | null; location: Reviewed["location"];
};
type Attachment = { id: string; filename: string; source_received_at: string | null; source_direction: string | null };

/** Accepted or corrected proposals of the newest reading of each attachment. */
async function loadReviewed(caller: Caller, organizationId: string, opportunityId: string): Promise<Reviewed[]> {
  const scope = { p_org: organizationId, p_op: opportunityId };
  const latest = new Map<string, Job>();
  for (let page = 0; page < 10; page++) {
    const jobs = rows<Job>(await caller.rpc("romax_extract_read_jobs", { ...scope, p_offset: page * 50, p_limit: 50 }));
    // Newest first, so the first job seen for an attachment is the one that counts.
    for (const job of jobs) if (!latest.has(job.attachment_id)) latest.set(job.attachment_id, job);
    if (jobs.length < 50) break;
  }
  const files = new Map(
    rows<Attachment>(await caller.attachments(organizationId, opportunityId)).map((file) => [file.id, file]),
  );
  const reviewed: Reviewed[] = [];
  for (const job of latest.values()) {
    const file = files.get(job.attachment_id);
    if (!file || !job.run_id || !["succeeded", "partial"].includes(job.status)) continue;
    for (let after = 0, page = 0; page < 10; page++) {
      const found = rows<Candidate>(await caller.rpc("romax_extract_read_candidates", {
        ...scope, p_run: job.run_id, p_after: after, p_limit: 50,
      }));
      for (const c of found) {
        if (c.decision !== "accepted" && c.decision !== "corrected") continue;
        const value = c.decision === "corrected" ? c.correction : c.proposal;
        if (!value?.description?.trim()) continue;
        reviewed.push({
          attachment_id: job.attachment_id, run_id: job.run_id, candidate: c.ordinal, revision: c.revision, kind: c.kind,
          filename: file.filename, received_at: file.source_received_at, direction: file.source_direction,
          location: c.location, value,
        });
      }
      if (found.length < 50) break;
      after = found[found.length - 1].ordinal;
    }
  }
  return reviewed;
}

const sha256 = async (text: string) =>
  Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))),
    (byte) => byte.toString(16).padStart(2, "0")).join("");

function parseJson(text: string | null): unknown {
  if (text === null) return null;
  try {
    return JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/g, ""));
  } catch {
    return null;
  }
}

export function createAssistHandler(deps: AssistDeps) {
  async function run(req: Request) {
    if (deps.readEnv("ROMAX_QUOTE_ASSIST_ENABLED") !== "true") throw new Refusal(503, "disabled");
    const caller = await deps.caller(req);
    if (!caller) throw new Refusal(401, "unauthorized");
    const body = await req.json().catch(() => null) as { opportunity_id?: unknown } | null;
    const opportunityId = body?.opportunity_id;
    if (typeof opportunityId !== "string" || !UUID.test(opportunityId)) throw new Refusal(400, "invalid_request");

    const loaded = loadProviderConfig(deps.readEnv);
    if (loaded.state !== "ready") throw new Refusal(503, "provider_unavailable");
    const config = { ...loaded.config, maxOutputTokens: MAX_OUTPUT_TOKENS };

    const opportunity = unwrap(await caller.opportunity(opportunityId)) as
      { organization_id: string; sender_email: string | null } | null;
    if (!opportunity) throw new Refusal(404, "not_found");
    const organizationId = opportunity.organization_id;
    const reviewed = await loadReviewed(caller, organizationId, opportunityId);
    if (!reviewed.length) throw new Refusal(409, "no_reviewed_proposals");
    if (reviewed.length > MAX_SOURCES) throw new Refusal(413, "too_large");

    const prompt = buildPrompt(reviewed, opportunity.sender_email);
    if (prompt.system.length + prompt.user.length > config.maxInputChars) throw new Refusal(413, "too_large");
    const adapter = ADAPTERS[config.adapter];
    const built = adapter.build(config, { system: prompt.system, user: prompt.user, schema: prompt.schema });
    const payload = JSON.stringify(built.body);
    const price = (input: number, output: number) =>
      (input * config.inputUsdPerMTok + output * config.outputUsdPerMTok) / 1e6;

    const reservation = await deps.server("romax_quote_assist_reserve", {
      p_org: organizationId, p_op: opportunityId, p_actor: caller.userId,
      p_provider: config.provider, p_model: config.model, p_prompt: PROMPT_VERSION,
      p_digest: await sha256(prompt.system + "\n" + prompt.user),
      // Deliberately high: three characters per token and the whole output allowance.
      p_estimate: price(Math.ceil(payload.length / 3), MAX_OUTPUT_TOKENS).toFixed(6),
    });
    if (reservation.error?.code === "55000") throw new Refusal(403, "not_authorized");
    if (reservation.error?.code === "55006") throw new Refusal(409, "in_progress");
    const reservationId = unwrap(reservation) as string | null;
    if (!reservationId) throw new Refusal(429, "budget");

    // A settlement that fails leaves the estimate counted against the budget.
    const settle = async (status: "ok" | "error", code: string | null, input: number | null, output: number | null,
      cost: number | null) => {
      try {
        await deps.server("romax_quote_assist_settle", {
          p_org: organizationId, p_id: reservationId, p_status: status, p_code: code,
          p_input: input, p_output: output, p_cost: cost === null ? null : cost.toFixed(6),
        });
      } catch { /* kept as reserved */ }
    };

    let answer: unknown = null;
    let usage: [number | null, number | null] = [null, null];
    try {
      // One attempt: a person asked for this and can ask again.
      const response = await deps.request(built.url, {
        method: "POST", headers: built.headers, body: payload, redirect: "error",
        signal: AbortSignal.timeout(config.timeoutMs),
      });
      if (!response.ok) {
        await response.body?.cancel();
        // Rejected requests are not billed; server errors may have been.
        await settle("error", "http_" + response.status, null, null, response.status < 500 ? 0 : null);
        throw new Refusal(502, "provider_error");
      }
      const raw = await response.text();
      const read = adapter.read(raw.length > MAX_RESPONSE_BYTES ? null : parseJson(raw));
      usage = [read.inputTokens, read.outputTokens];
      answer = parseJson(read.text);
    } catch (error) {
      if (error instanceof Refusal) throw error;
      await settle("error", "network", null, null, null);
      throw new Refusal(502, "provider_error");
    }
    const [input, output] = usage;
    const cost = input === null || output === null ? null : price(input, output);

    let draft;
    try {
      draft = validateAnswer(answer, prompt.sent);
    } catch (error) {
      const code = error instanceof ContractError ? error.code : "invalid_response";
      await settle("error", code, input, output, cost);
      throw new Refusal(502, code);
    }
    await settle("ok", null, input, output, cost);

    const byRef = new Map(prompt.sources.map((source) => [source.ref, source]));
    return reply({
      prompt_version: PROMPT_VERSION,
      model: config.model,
      discarded: draft.discarded,
      lines: draft.lines.map(({ refs, ...line }) => ({
        ...line,
        sources: refs.map((ref) => {
          const { value, ref: _ref, ...origin } = byRef.get(ref)!;
          // The reviewed text goes back to its own reader, unmasked, so it can be checked.
          return { ...origin, reviewed_text: value.description };
        }),
      })),
    });
  }

  return async (req: Request): Promise<Response> => {
    if (req.method === "OPTIONS") return new Response("ok", { headers: HEADERS });
    if (req.method !== "POST") return reply({ error: "method_not_allowed" }, 405);
    try {
      return await run(req);
    } catch (error) {
      return error instanceof Refusal ? reply({ error: error.message }, error.status) : reply({ error: "internal" }, 500);
    }
  };
}
