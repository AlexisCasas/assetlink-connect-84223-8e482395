// GMAIL-IA-01E-FIX: operational worker. One invocation = synchronize, then process due jobs.
// Server to server only, disabled unless ROMAX_GMAIL_AI_WORKER_ENABLED=true.
// Responses and errors carry counters, never message content, identifiers or credentials.
import { createServiceClient } from "../_shared/adminAuth.ts";
import { exactScope, importKey, unseal } from "./crypto.ts";
import { authorizeWorker } from "./ai-worker-auth.ts";
import { createGmailReader, type GmailReader } from "./ai-gmail.ts";
import { type CursorStore, syncMailbox } from "./ai-sync.ts";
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
const MAX_JOBS = 10;
// A job lease lasts two minutes; stop taking work well before the function is cut off.
const TIME_BUDGET_MS = 60000;

class WorkerError extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(code);
  }
}

async function openMailbox(deps: WorkerDeps, db: Db, organizationId: string) {
  const mailbox = (deps.readEnv("ROMAX_GMAIL_EXPECTED_EMAIL") ?? "").trim().toLowerCase();
  const clientId = deps.readEnv("ROMAX_GMAIL_CLIENT_ID") ?? "";
  const clientSecret = deps.readEnv("ROMAX_GMAIL_CLIENT_SECRET") ?? "";
  const key = deps.readEnv("ROMAX_GMAIL_ENCRYPTION_KEY") ?? "";
  if (!mailbox || !clientId || !clientSecret || !key) throw new WorkerError(503, "not_configured");
  const { data: row, error } = await db.from("romax_gmail_connections")
    .select("status,mailbox_email,refresh_ciphertext,connected_at").eq("organization_id", organizationId).maybeSingle();
  if (error) throw new WorkerError(503, "database");
  if (!row || row.status !== "connected" || row.mailbox_email !== mailbox) throw new WorkerError(409, "not_connected");
  const refresh = await unseal(await importKey(key), row.refresh_ciphertext, organizationId + ":refresh");
  const response = await deps.request("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, grant_type: "refresh_token", refresh_token: refresh }),
    signal: AbortSignal.timeout(15000), redirect: "error",
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new WorkerError(409, "google_authorization");
  }
  const tokens = await response.json();
  if (typeof tokens.access_token !== "string" || (tokens.scope !== undefined && !exactScope(tokens.scope))) {
    throw new WorkerError(409, "google_authorization");
  }
  const gmail = createGmailReader(deps.request, tokens.access_token);
  const profile = await gmail.profile();
  if (profile.email !== mailbox) throw new WorkerError(403, "wrong_mailbox");
  return { gmail, mailbox, historyId: profile.historyId, connectedAt: row.connected_at as string };
}

function cursorStore(db: Db, organizationId: string, mailbox: string, connectedAt: string): CursorStore {
  return {
    async read() {
      const { data, error } = await db.from("romax_gmail_ai_cursors")
        .select("version,mailbox_email,history_id,page_token,resync_after,resync_history_id,synced_at")
        .eq("organization_id", organizationId).maybeSingle();
      if (error) throw new WorkerError(503, "database");
      return data;
    },
    async ingest(expected, messages, next) {
      const { data, error } = await db.rpc("romax_gmail_ai_ingest", {
        p_org: organizationId, p_mailbox: mailbox, p_connected_at: connectedAt,
        p_expected: expected, p_messages: messages, p_next: next,
      });
      if (error || !data) throw new WorkerError(503, "database");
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

export function createWorker(deps: WorkerDeps) {
  return async (req: Request): Promise<Response> => {
    const reply = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
    const auth = await authorizeWorker(req, deps.readEnv);
    if (!auth.ok) return reply({ error: "rejected" }, auth.status);
    const started = Date.now();
    try {
      const db = deps.service();
      const { gmail, mailbox, historyId, connectedAt } = await openMailbox(deps, db, auth.organizationId);
      const sync = await syncMailbox(gmail, cursorStore(db, auth.organizationId, mailbox, connectedAt), mailbox, historyId, { maxPages: MAX_PAGES });
      const classifier = deps.classifier(db, auth.organizationId);
      const jobs: Record<string, number> = {};
      if (!classifier) return reply({ sync, classifier: "not_configured", jobs });
      // One claim at a time, so no job waits out its lease behind a slow one.
      for (let i = 0; i < MAX_JOBS && Date.now() - started < TIME_BUDGET_MS; i++) {
        const { data, error } = await db.rpc("romax_gmail_ai_claim", { p_org: auth.organizationId, p_limit: 1 });
        if (error) throw new WorkerError(503, "database");
        const row = data?.[0];
        if (!row) break;
        const job: Job = { id: row.id, organizationId: row.organization_id, messageId: row.message_id, threadId: row.thread_id, leaseToken: row.lease_token };
        const { outcome } = await processJob(job, engineDeps(db, gmail, classifier, job));
        jobs[outcome] = (jobs[outcome] ?? 0) + 1;
        // The provider is unusable right now: leave the rest of the queue untouched.
        if (outcome === "paused") break;
      }
      return reply({ sync, classifier: "ready", jobs });
    } catch (error) {
      if (error instanceof WorkerError) return reply({ error: error.code }, error.status);
      return reply({ error: "worker_failed" }, 503);
    }
  };
}
