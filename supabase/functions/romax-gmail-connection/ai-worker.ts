// GMAIL-IA-01E-FIX: operational worker. One invocation = synchronize, then process due jobs.
// Server to server only, disabled unless ROMAX_GMAIL_AI_WORKER_ENABLED=true.
// GMAIL-IA-04: synchronization and classification are separate switches (both off by default),
// one run at a time, and every run is recorded with counters and short codes only.
// Responses and errors carry counters, never message content, identifiers or credentials.
import { createServiceClient } from "../_shared/adminAuth.ts";
import { authorizeWorker } from "./ai-worker-auth.ts";
import { GmailError, type GmailReader } from "./ai-gmail.ts";
import { openMailbox, ServiceError } from "./ai-mailbox.ts";
import { type CursorStore, syncMailbox, type SyncResult } from "./ai-sync.ts";
import { type Deps, type Job, processJob } from "./ai-engine.ts";

export type Db = ReturnType<typeof createServiceClient>;
export type Classifier = {
  version: string;
  /** Largest amount of thread text this classifier accepts. */
  maxInputChars: number;
  classify(job: Job, messages: { id: string; text: string }[], targetId: string): Promise<unknown>;
};
export type WorkerDeps = {
  readEnv(name: string): string | undefined;
  request: typeof fetch;
  service(): Db;
  /** Null while no AI provider is configured: mail is queued but nothing is decided. */
  classifier(db: Db, organizationId: string): Classifier | null;
};

const MAX_PAGES = 5;
// Runs are 30 minutes apart, so one run takes as much of the backlog as its time budget allows.
const MAX_JOBS = 40;
// A job lease lasts two minutes; stop taking work well before the function is cut off.
const TIME_BUDGET_MS = 60000;

function cursorStore(db: Db, organizationId: string, mailbox: string, connectedAt: string): CursorStore {
  return {
    async read() {
      const { data, error } = await db.from("romax_gmail_ai_cursors")
        .select("version,mailbox_email,history_id,page_token,resync_after,resync_history_id,synced_at")
        .eq("organization_id", organizationId).maybeSingle();
      if (error) throw new ServiceError(503, "database");
      return data;
    },
    async ingest(expected, messages, next) {
      const { data, error } = await db.rpc("romax_gmail_ai_ingest", {
        p_org: organizationId, p_mailbox: mailbox, p_connected_at: connectedAt,
        p_expected: expected, p_messages: messages, p_next: next,
      });
      if (error || !data) throw new ServiceError(503, "database");
      return data as { applied: boolean; enqueued: number };
    },
  };
}

function engineDeps(db: Db, gmail: GmailReader, classifier: Classifier, job: Job): Deps {
  const unwrap = <T>({ data, error }: { data: T; error: unknown }): T => {
    if (error) throw new Error("database");
    return data;
  };
  return {
    classifierVersion: classifier.version,
    loadThread: () => gmail.thread(job.threadId, job.messageId, classifier.maxInputChars),
    classify: (messages, targetId) => classifier.classify(job, messages, targetId),
    async match(_job, references) {
      const data = unwrap(await db.rpc("romax_gmail_ai_match", { p_org: job.organizationId, p_thread: job.threadId, p_refs: references }));
      return (data as { status: "none" | "unique" | "conflict" }).status;
    },
    async senderFeedback(_job, sender) {
      const { data, error } = await db.rpc("romax_gmail_ai_sender_feedback", { p_org: job.organizationId, p_sender: sender });
      if (error) throw new Error("sender feedback failed");
      return data === "commercial" || data === "noncommercial" ? data : "none";
    },
    async autoEnabled(organizationId) {
      const data = unwrap(await db.from("romax_gmail_ai_settings").select("auto_actions_enabled").eq("organization_id", organizationId).maybeSingle());
      return (data as { auto_actions_enabled?: boolean } | null)?.auto_actions_enabled === true;
    },
    async release(_job, delaySeconds) {
      unwrap(await db.rpc("romax_gmail_ai_release", {
        p_org: job.organizationId, p_job: job.id, p_token: job.leaseToken, p_delay: delaySeconds,
      }));
    },
    async apply(_job, payload) {
      return unwrap(await db.rpc("romax_gmail_ai_apply", {
        p_org: job.organizationId, p_job: job.id, p_token: job.leaseToken, p_decision: payload,
      })) as Awaited<ReturnType<Deps["apply"]>>;
    },
  };
}

type Switches = { sync: boolean; classification: boolean };
async function readSwitches(db: Db, organizationId: string): Promise<Switches> {
  const { data, error } = await db.from("romax_gmail_ai_settings")
    .select("sync_enabled,classification_enabled").eq("organization_id", organizationId).maybeSingle();
  if (error) throw new ServiceError(503, "database");
  return { sync: data?.sync_enabled === true, classification: data?.classification_enabled === true };
}

export function createWorker(deps: WorkerDeps) {
  return async (req: Request): Promise<Response> => {
    const reply = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
    const auth = await authorizeWorker(req, deps.readEnv);
    if (!auth.ok) return reply({ error: "rejected" }, auth.status);
    const started = Date.now();
    const organizationId = auth.organizationId;
    let db: Db | null = null, run: string | null = null;
    let sync: SyncResult | null = null;
    const jobs: Record<string, number> = {};
    // Recording must never hide the outcome: an unclosed run expires on its own.
    const finish = async (status: "ok" | "partial" | "failed", code: string | null) => {
      if (!db || !run) return;
      try {
        await db.rpc("romax_gmail_ai_run_end", {
          p_org: organizationId, p_run: run, p_status: status, p_code: code,
          p_enqueued: sync?.enqueued ?? null, p_pages: sync?.pages ?? null,
          p_resynced: sync?.resynced ?? null, p_gap: sync?.gap ?? null, p_jobs: jobs,
        });
      } catch {
        console.warn("run could not be recorded");
      }
    };
    try {
      db = deps.service();
      const on = await readSwitches(db, organizationId);
      // Everything off: no Google, no provider, no writes.
      if (!on.sync && !on.classification) return reply({ skipped: "disabled" });
      const begun = await db.rpc("romax_gmail_ai_run_begin", { p_org: organizationId });
      if (begun.error) throw new ServiceError(503, "database");
      if (!begun.data) return reply({ skipped: "already_running" });
      run = begun.data as string;

      const { gmail, mailbox, historyId, connectedAt } = await openMailbox(deps, db, organizationId);
      if (on.sync) {
        sync = await syncMailbox(gmail, cursorStore(db, organizationId, mailbox, connectedAt), mailbox, historyId, { maxPages: MAX_PAGES });
      }
      let classifier: Classifier | null = null;
      let paused = false;
      if (on.classification) {
        classifier = deps.classifier(db, organizationId);
        // One claim at a time, so no job waits out its lease behind a slow one.
        for (let i = 0; classifier && i < MAX_JOBS && Date.now() - started < TIME_BUDGET_MS; i++) {
          const { data, error } = await db.rpc("romax_gmail_ai_claim", { p_org: organizationId, p_limit: 1 });
          if (error) throw new ServiceError(503, "database");
          const row = data?.[0];
          if (!row) break;
          const job: Job = { id: row.id, organizationId: row.organization_id, messageId: row.message_id, threadId: row.thread_id, leaseToken: row.lease_token, attempts: row.attempts };
          const { outcome } = await processJob(job, engineDeps(db, gmail, classifier, job));
          jobs[outcome] = (jobs[outcome] ?? 0) + 1;
          // The provider is unusable right now: leave the rest of the queue untouched.
          paused = outcome === "paused";
          if (paused) break;
        }
      }
      const state = !on.classification ? "off" : classifier ? "ready" : "not_configured";
      const code = state === "not_configured" ? "classifier_not_configured"
        : paused ? "classifier_paused"
        : jobs.deferred ? "job_deferred"
        : sync && !sync.complete ? "sync_incomplete" : null;
      await finish(code ? "partial" : "ok", code);
      return reply({ sync, classifier: state, jobs });
    } catch (error) {
      const code = error instanceof ServiceError ? error.code
        : error instanceof GmailError ? `gmail_${error.status}` : "worker_failed";
      await finish("failed", code);
      if (error instanceof ServiceError) return reply({ error: error.code }, error.status);
      return reply({ error: "worker_failed" }, 503);
    }
  };
}
