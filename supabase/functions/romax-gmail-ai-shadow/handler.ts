// GMAIL-IA-03A: shadow evaluation API for the labelling screen. Off unless
// ROMAX_AI_SHADOW_ENABLED=true, signed-in owners and admins only, Gmail read-only.
// It writes only romax_ai_shadow_* tables and never imports the worker or calls the action
// engine's database functions. Nothing is logged.
import type { createServiceClient } from "../_shared/adminAuth.ts";
import { openMailbox, ServiceError } from "../romax-gmail-connection/ai-mailbox.ts";
import { GmailError, type GmailReader } from "../romax-gmail-connection/ai-gmail.ts";
import { createProviderClassifier, type Ledger, loadProviderConfig } from "../romax-gmail-connection/ai-provider.ts";
import { senderAddress } from "../romax-gmail-connection/ai-engine.ts";
import { maskThread, PROMPT_VERSION, shadowClassify } from "./classify.ts";
import { maskText } from "./mask.ts";
import { computeMetrics, type Row } from "./metrics.ts";
import { loadPool, orderPool, PoolTooLarge, QUOTAS, type Quotas, sampleBatch, STRATA } from "./sample.ts";

type Db = ReturnType<typeof createServiceClient>;
export type ShadowDeps = {
  readEnv(name: string): string | undefined;
  request: typeof fetch;
  service(): Db;
  /** The verified signed-in user, or null. */
  user(req: Request): Promise<string | null>;
};

const SAMPLE_THREADS = 30;
const TIME_BUDGET_MS = 45000;
const BUDGET_USD = 2;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
  "Cache-Control": "no-store",
};
const SQL_STATUS: Record<string, [number, string]> = {
  "42501": [403, "forbidden"], "55000": [409, "invalid_state"], "40001": [409, "try_again"],
  "23514": [400, "invalid_request"], "22023": [400, "invalid_request"], "22007": [400, "invalid_request"],
};

type Result = { data: unknown; error: { code?: string } | null };
// deno-lint-ignore no-explicit-any
function unwrap(result: Result): any {
  if (!result.error) return result.data;
  const [status, code] = SQL_STATUS[result.error.code ?? ""] ?? [503, "database"];
  throw new ServiceError(status, code);
}
const list = <T>(value: T | T[] | null | undefined): T[] => value == null ? [] : Array.isArray(value) ? value : [value];
const id = (value: unknown): string => {
  if (typeof value !== "string" || !UUID.test(value)) throw new ServiceError(400, "invalid_request");
  return value;
};

type Label = { version: number; intent: string; should_create: boolean; after_reveal: boolean; note?: string | null };
const latest = (labels: Label[]) => [...labels].sort((a, b) => b.version - a.version)[0] ?? null;

// Hash precisely the ordered message text and target sent by the decision engine.
// No email text is persisted; changes on refetch invalidate the approval.
async function reviewDigest(thread: ReturnType<typeof maskThread>, target: string, actor: string, item: string): Promise<string> {
  const payload = JSON.stringify({ actor, item, target, complete: thread.complete,
    messages: thread.messages.map((m) => ({ id: m.id, text: m.subject + "\n" + m.body })) });
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(payload));
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function createShadowHandler(deps: ShadowDeps) {
  async function run(db: Db, org: string, actor: string, body: Record<string, unknown>) {
    const rpc = async (name: string, args: Record<string, unknown>) => unwrap(await db.rpc("romax_ai_shadow_" + name, args));
    const loadRun = async () => {
      const row = unwrap(await db.from("romax_ai_shadow_runs").select("*").eq("organization_id", org).eq("id", id(body.run_id)).maybeSingle());
      if (!row) throw new ServiceError(404, "not_found");
      return row;
    };
    const loadItem = async () => {
      const row = unwrap(await db.from("romax_ai_shadow_items").select("id,run_id,message_id,thread_id")
        .eq("organization_id", org).eq("id", id(body.item_id)).maybeSingle());
      if (!row) throw new ServiceError(404, "not_found");
      return row as { id: string; run_id: string; message_id: string; thread_id: string };
    };
    const mailbox = async (): Promise<GmailReader> => (await openMailbox(deps, db, org)).gmail;
    const itemsOf = async (runId: string, columns: string) =>
      unwrap(await db.from("romax_ai_shadow_items").select(columns).eq("organization_id", org).eq("run_id", runId).order("position")) as
        // deno-lint-ignore no-explicit-any
        any[];

    switch (body.action) {
      case "overview": {
        await rpc("purge", { p_org: org });
        const runs = unwrap(await db.from("romax_ai_shadow_runs")
          .select("id,kind,status,seed,window_start,window_end,created_at").eq("organization_id", org).order("created_at", { ascending: false }));
        let spent = 0;
        const out = [];
        for (const r of runs) {
          // Only whether a prediction exists is read, never its content.
          const items = await itemsOf(r.id, "id,romax_ai_shadow_labels(version),romax_ai_shadow_predictions(id),romax_ai_shadow_usage(cost_usd)");
          const cost = items.flatMap((i) => list<{ cost_usd: number }>(i.romax_ai_shadow_usage)).reduce((n, u) => n + Number(u.cost_usd), 0);
          spent += cost;
          out.push({
            ...r, total: items.length,
            labelled: items.filter((i) => list(i.romax_ai_shadow_labels).length).length,
            classified: items.filter((i) => list(i.romax_ai_shadow_predictions).length).length,
          });
        }
        return { runs: out, budget: { limit_usd: BUDGET_USD, spent_usd: Number(spent.toFixed(6)) } };
      }
      case "create": {
        const kind = body.kind === "pilot" || body.kind === "evaluation" ? body.kind : null;
        const from = Date.parse(String(body.from)), to = Date.parse(String(body.to));
        if (!kind || !Number.isFinite(from) || !Number.isFinite(to)) throw new ServiceError(400, "invalid_request");
        const seed = typeof body.seed === "string" && body.seed ? body.seed : crypto.randomUUID().replaceAll("-", "").slice(0, 16);
        const model = (deps.readEnv("ROMAX_AI_MODEL") ?? "").trim();
        if (!model) throw new ServiceError(503, "not_configured");
        const runId = await rpc("create", {
          p_org: org, p_actor: actor, p_kind: kind, p_seed: seed, p_start: new Date(from).toISOString(),
          p_end: new Date(to).toISOString(), p_quotas: QUOTAS[kind], p_model: model, p_prompt: PROMPT_VERSION,
        });
        return { run_id: runId, seed };
      }
      case "sample": {
        const r = await loadRun();
        if (r.status !== "sampling") throw new ServiceError(409, "invalid_state");
        const deadline = Date.now() + TIME_BUDGET_MS;
        const gmail = await mailbox();
        const from = new Date(r.window_start), to = new Date(r.window_end);
        const { ordered, hash } = await orderPool(r.seed, await loadPool(gmail, from, to));
        if (r.pool_hash && r.pool_hash !== hash) throw new ServiceError(409, "pool_changed");
        const existing = unwrap(await db.from("romax_ai_shadow_items").select("run_id,thread_id,stratum").eq("organization_id", org).limit(1000)) as
          { run_id: string; thread_id: string; stratum: string }[];
        const have = Object.fromEntries(STRATA.map((s) => [s, existing.filter((i) => i.run_id === r.id && i.stratum === s).length])) as Quotas;
        const batch = await sampleBatch({
          gmail, ordered, seed: r.seed, position: r.sample_position, from, to, quotas: r.quotas, have,
          taken: new Set(existing.map((i) => i.thread_id)), maxThreads: SAMPLE_THREADS, deadline,
        });
        const saved = await rpc("add_items", {
          p_org: org, p_actor: actor, p_run: r.id, p_items: batch.items, p_expected: r.sample_position,
          p_position: batch.position, p_pool: hash, p_done: batch.done,
        });
        return { added: saved.added, total: saved.total, done: batch.done, reviewed: batch.position, pool: ordered.length };
      }
      case "items": {
        const r = await loadRun();
        const items = await itemsOf(r.id, "id,position,received_at,romax_ai_shadow_labels(version,intent,should_create,after_reveal)");
        return {
          items: items.map((i) => {
            const label = latest(list<Label>(i.romax_ai_shadow_labels));
            return { id: i.id, position: i.position, received_at: i.received_at, label: label && { intent: label.intent, should_create: label.should_create } };
          }),
        };
      }
      case "item": {
        // Read live from Gmail and masked; never stored. No prediction is included.
        const item = await loadItem();
        const loaded = loadProviderConfig((name) => name === "ROMAX_AI_ENABLED" ? "true" : deps.readEnv(name));
        if (loaded.state !== "ready") throw new ServiceError(503, "not_configured");
        const thread = maskThread(await (await mailbox()).thread(item.thread_id, item.message_id, loaded.config.maxInputChars));
        return {
          complete: thread.complete,
          review_digest: await reviewDigest(thread, item.message_id, actor, item.id),
          messages: thread.messages.map((m) => ({
            is_target: m.id === item.message_id,
            own: m.labels.includes("SENT"),
            sender_domain: senderAddress(m.from).split("@")[1] ?? "",
            received_at: m.receivedAt, subject: m.subject, body: m.body,
          })),
        };
      }
      case "label": {
        if (typeof body.intent !== "string" || typeof body.should_create !== "boolean") throw new ServiceError(400, "invalid_request");
        const note = typeof body.note === "string" ? maskText(body.note).slice(0, 300) : null;
        return {
          version: await rpc("label", {
            p_org: org, p_actor: actor, p_item: id(body.item_id), p_intent: body.intent, p_should_create: body.should_create, p_note: note,
          }),
        };
      }
      case "classify": {
        const r = await loadRun();
        if (r.status !== "labeling" && r.status !== "review") throw new ServiceError(409, "invalid_state");
        if (deps.readEnv("ROMAX_AI_SHADOW_SEND_ENABLED") !== "true") throw new ServiceError(403, "privacy_review_required");
        const labelled = await itemsOf(r.id, "id,romax_ai_shadow_labels(version)");
        if (!labelled.length || labelled.some((i) => !list(i.romax_ai_shadow_labels).length)) throw new ServiceError(409, "labels_pending");
        // The production switch stays off; this evaluation has its own.
        const loaded = loadProviderConfig((name) => name === "ROMAX_AI_ENABLED" ? "true" : deps.readEnv(name));
        if (loaded.state !== "ready") throw new ServiceError(503, "not_configured");
        // One run measures one model and one prompt.
        if (loaded.config.model !== r.model || r.prompt_version !== PROMPT_VERSION) throw new ServiceError(409, "model_changed");
        const deadline = Date.now() + TIME_BUDGET_MS;
        const items = await itemsOf(r.id, "id,message_id,thread_id,romax_ai_shadow_predictions(id)");
        const pending = items.filter((i) => !list(i.romax_ai_shadow_predictions).length);
        const requested = id(body.item_id);
        if (!items.some((i) => i.id === requested)) throw new ServiceError(404, "not_found");
        if (typeof body.review_digest !== "string" || !/^[0-9a-f]{64}$/.test(body.review_digest)) throw new ServiceError(403, "privacy_review_required");
        const selected = pending.filter((i) => i.id === requested);
        if (!selected.length) return { classified: 0, deferred: 0, remaining: pending.length, paused: null };
        const gmail = await mailbox();
        let classified = 0, deferred = 0, paused: string | null = null;
        for (const item of selected) {
          if (Date.now() > deadline) break;
          const usage = { inputTokens: 0, outputTokens: 0, costUsd: 0 };
          const estimates = new Map<string, number>();
          const ledger: Ledger = {
            async reserve(itemId, estimate) {
              const reservation = await rpc("reserve", { p_org: org, p_item: itemId, p_estimate: estimate.toFixed(6) });
              if (reservation) estimates.set(reservation, estimate);
              return reservation;
            },
            async settle(reservation, s) {
              usage.inputTokens += s.inputTokens ?? 0;
              usage.outputTokens += s.outputTokens ?? 0;
              usage.costUsd += s.costUsd ?? estimates.get(reservation) ?? 0;
              await rpc("settle", {
                p_org: org, p_id: reservation, p_status: s.status, p_input: s.inputTokens, p_output: s.outputTokens,
                p_cost: s.costUsd === null ? null : s.costUsd.toFixed(6),
              });
            },
          };
          const classifier = createProviderClassifier(loaded.config, ledger, deps.request);
          let thread;
          try {
            thread = await gmail!.thread(item.thread_id, item.message_id, classifier.maxInputChars);
          } catch (error) {
            if (!(error instanceof GmailError)) throw error;
            deferred++;
            continue;
          }
          const masked = maskThread(thread);
          if (!masked.messages.some((m) => m.id === item.message_id) ||
              await reviewDigest(masked, item.message_id, actor, item.id) !== body.review_digest) {
            throw new ServiceError(409, "privacy_content_changed");
          }
          const outcome = await shadowClassify({
            organizationId: org, itemId: item.id, threadId: item.thread_id, messageId: item.message_id,
            thread, classifier, usage: () => usage,
          });
          if (outcome.kind === "paused") {
            paused = outcome.reason;
            break;
          }
          if (outcome.kind === "deferred") deferred++;
          else {
            await rpc("record", { p_org: org, p_item: item.id, p: outcome.prediction, p_excerpt: outcome.excerpt });
            classified++;
          }
        }
        // Counters only: answering with results would break blind labelling.
        return { classified, deferred, remaining: pending.length - classified, paused };
      }
      case "reveal":
        await rpc("reveal", { p_org: org, p_actor: actor, p_run: id(body.run_id) });
        return { status: "review" };
      case "close":
        await rpc("close", { p_org: org, p_actor: actor, p_run: id(body.run_id) });
        return { status: "closed" };
      case "report": {
        const r = await loadRun();
        if (r.status !== "review" && r.status !== "closed") throw new ServiceError(409, "labels_pending");
        const items = await itemsOf(
          r.id,
          "id,position,romax_ai_shadow_labels(version,intent,should_create,after_reveal,note),romax_ai_shadow_predictions(classifier_called,valid,intent,would_action,would_reason,rules_category,sender_status,input_tokens,output_tokens,latency_ms),romax_ai_shadow_usage(cost_usd),romax_ai_shadow_evidence(excerpt)",
        );
        const spent = items.flatMap((i) => list<{ cost_usd: number }>(i.romax_ai_shadow_usage)).reduce((n, u) => n + Number(u.cost_usd), 0);
        const rows = items.map((i) => {
          const labels = list<Label>(i.romax_ai_shadow_labels);
          const final = latest(labels)!;
          return {
            id: i.id as string, position: i.position as number,
            final, blind: latest(labels.filter((l) => !l.after_reveal)) ?? final,
            prediction: list<NonNullable<Row["prediction"]> & { would_reason: string | null }>(i.romax_ai_shadow_predictions)[0] ?? null,
            excerpt: list<{ excerpt: string }>(i.romax_ai_shadow_evidence)[0]?.excerpt ?? null,
          };
        });
        return {
          kind: r.kind, status: r.status, model: r.model, prompt_version: r.prompt_version, seed: r.seed,
          metrics: computeMetrics(rows, Number(spent.toFixed(6)), r.kind),
          disagreements: rows.filter((x) => x.prediction && x.final.intent !== "not_evaluable" && x.final.intent !== x.prediction.intent)
            .map((x) => ({
              item_id: x.id, position: x.position, human: x.final.intent, ai: x.prediction!.intent, rules: x.prediction!.rules_category,
              would_action: x.prediction!.would_action, would_reason: x.prediction!.would_reason,
              sender_status: x.prediction!.sender_status, excerpt: x.excerpt, note: x.final.note ?? null,
            })),
        };
      }
      case "promote": {
        const item = await loadItem();
        const thread = maskThread(await (await mailbox()).thread(item.thread_id, item.message_id, 4000));
        const target = thread.messages.find((m) => m.id === item.message_id);
        if (!target) throw new ServiceError(404, "not_found");
        return {
          dataset_version: await rpc("promote", {
            p_org: org, p_actor: actor, p_item: item.id, p_text: `${target.subject}\n${target.body}`.trim().slice(0, 1500),
          }),
        };
      }
      default:
        throw new ServiceError(400, "invalid_request");
    }
  }

  return async (req: Request): Promise<Response> => {
    const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: HEADERS });
    if (req.method === "OPTIONS") return new Response("ok", { headers: HEADERS });
    if (req.method !== "POST") return reply({ error: "method_not_allowed" }, 405);
    if (deps.readEnv("ROMAX_AI_SHADOW_ENABLED") !== "true") return reply({ error: "disabled" }, 403);
    try {
      const actor = await deps.user(req);
      if (!actor) return reply({ error: "unauthorized" }, 401);
      const raw = await req.text();
      if (raw.length > 4000) return reply({ error: "invalid_request" }, 400);
      let body: Record<string, unknown>;
      try {
        body = JSON.parse(raw) ?? {};
      } catch {
        return reply({ error: "invalid_request" }, 400);
      }
      const org = id(body.organization_id);
      // The connected mailbox belongs to one organization.
      if (org !== deps.readEnv("ROMAX_GMAIL_ORGANIZATION_ID")) return reply({ error: "forbidden" }, 403);
      const db = deps.service();
      unwrap(await db.rpc("romax_ai_shadow_actor", { p_org: org, p_actor: actor }));
      return reply(await run(db, org, actor, body));
    } catch (error) {
      if (error instanceof ServiceError) return reply({ error: error.code }, error.status);
      if (error instanceof PoolTooLarge) return reply({ error: "window_too_large" }, 400);
      if (error instanceof GmailError) return reply({ error: "gmail" }, 502);
      return reply({ error: "failed" }, 500);
    }
  };
}
