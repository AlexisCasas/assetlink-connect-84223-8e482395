// Automatic discovery and quarantine for the organizations whose owner turned automatic reading on.
// The database decides what is eligible; this only asks, downloads and reports. Responses and errors
// carry counters and short codes, never names, identifiers, content or credentials.
import { authorizeWorker } from "./ai-worker-auth.ts";
import { openMailbox, ServiceError } from "./ai-mailbox.ts";
import type { createServiceClient } from "../_shared/adminAuth.ts";
import { currentDownloadLocator, discoverAttachments, registryPayload, type RegistryRow } from "./attachments.ts";
import { type Claim, fetchQuarantineBytes, QUARANTINE_BUCKET, QuarantineError } from "./quarantine.ts";

type Db = ReturnType<typeof createServiceClient>;
export type AttachmentWorkerDeps = {
  readEnv(name: string): string | undefined;
  request: typeof fetch;
  service(): Db;
};

const NAMES = { enabled: "ROMAX_GMAIL_ATTACHMENT_AUTOMATION_ENABLED", secret: "ROMAX_GMAIL_ATTACHMENT_WORKER_SECRET" };
const REQUESTS_PER_RUN = 10;
const FILES_PER_REQUEST = 5;
// Leaves room to finish a started download before the function is cut off.
const TIME_BUDGET_MS = 60000;
const REGISTRY = "source_message_id,source_attachment_id,source_locator_kind,filename,mime_type,size_bytes,source_received_at,source_direction";

type Targets = { enabled: boolean; actor: string; since: string; opportunities: { id: string; thread: string }[] };
type Counters = { checked: number; registered: number; quarantined: number; failed: number };

export function createAttachmentWorker(deps: AttachmentWorkerDeps) {
  return async (req: Request): Promise<Response> => {
    const reply = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
    const auth = await authorizeWorker(req, deps.readEnv, NAMES);
    if (!auth.ok) return reply({ error: "rejected" }, auth.status);
    // The manual switches stay above the automation: turning either off stops it too.
    if (deps.readEnv("ROMAX_GMAIL_ATTACHMENT_DISCOVERY_ENABLED") !== "true" ||
      deps.readEnv("ROMAX_GMAIL_ATTACHMENT_QUARANTINE_ENABLED") !== "true") return reply({ skipped: "disabled" });
    const org = auth.organizationId;
    const started = Date.now();
    const counts: Counters = { checked: 0, registered: 0, quarantined: 0, failed: 0 };
    let db: Db | null = null;
    const beat = async () => {
      try {
        await db?.rpc("romax_automation_heartbeat", { p_service: "mail", p_detail: { failed: counts.failed } });
      } catch {
        console.warn("heartbeat could not be recorded");
      }
    };
    try {
      db = deps.service();
      const asked = await db.rpc("romax_automation_mail_targets", { p_org: org, p_limit: REQUESTS_PER_RUN });
      if (asked.error || !asked.data) throw new ServiceError(503, "database");
      const targets = asked.data as Targets;
      // Off for this organization: no Google, no writes.
      if (!targets.enabled) return reply({ skipped: "disabled" });
      const mail = await openMailbox(deps, db, org);
      for (const target of targets.opportunities) {
        if (Date.now() - started > TIME_BUDGET_MS) break;
        try {
          await handleRequest(deps, db, org, targets, mail, target, counts, started);
        } catch {
          counts.failed++;
        }
        counts.checked++;
      }
      await beat();
      return reply(counts);
    } catch (error) {
      counts.failed++;
      await beat();
      const code = error instanceof ServiceError ? error.code : "worker_failed";
      return reply({ error: code }, error instanceof ServiceError ? error.status : 503);
    }
  };
}

async function handleRequest(
  deps: AttachmentWorkerDeps, db: Db, org: string, targets: Targets,
  mail: { accessToken: string; mailbox: string; connectedAt: string },
  target: { id: string; thread: string }, counts: Counters, started: number,
) {
  const signal = AbortSignal.timeout(45000);
  const request: typeof fetch = (input, init) =>
    deps.request(input, { ...init, signal: init?.signal ? AbortSignal.any([signal, init.signal]) : signal });
  const found = await discoverAttachments(request, mail.accessToken, target.thread, mail.mailbox, signal);
  // Threads with nothing new since the owner turned it on are left exactly as they are.
  if (!found.items.some((x) => x.direction === "incoming" && Date.parse(x.received_at) >= Date.parse(targets.since))) return;
  const registry = async () => {
    const rows = await db.from("romax_opportunity_attachments").select(REGISTRY)
      .eq("organization_id", org).eq("opportunity_id", target.id).eq("source_system", "gmail").limit(501);
    if (rows.error || !Array.isArray(rows.data) || rows.data.length > 500) throw new Error("registry");
    return rows.data as unknown as RegistryRow[];
  };
  const registered = await db.rpc("romax_register_gmail_attachment_metadata", {
    p_org: org, p_opportunity: target.id, p_actor: targets.actor, p_connection_at: mail.connectedAt,
    p_thread: target.thread, p_items: registryPayload(found.items, await registry(), found.partial),
  });
  if (registered.error) throw new Error("registry");
  counts.registered += registered.data?.registered ?? 0;

  const tried = new Set<string>();
  const args = { p_org: org, p_opportunity: target.id, p_actor: targets.actor, p_connection_at: mail.connectedAt };
  // One file at a time, asking again before each one, so turning it off takes effect at once.
  while (tried.size < FILES_PER_REQUEST && Date.now() - started <= TIME_BUDGET_MS) {
    const candidates = await db.rpc("romax_automation_candidates", { p_org: org, p_op: target.id });
    if (candidates.error || !Array.isArray(candidates.data)) throw new Error("candidates");
    const id = (candidates.data as string[]).find((x) => !tried.has(x));
    if (!id) return;
    tried.add(id);
    const reserved = await db.rpc("romax_claim_attachment_downloads", { ...args, p_ids: [id] });
    if (reserved.error) throw new Error("claim");
    const claim = (reserved.data?.claims as Claim[] | undefined)?.[0];
    if (!claim) continue;
    if (claim.id !== id || claim.path !== "quarantine/" + org + "/" + target.id + "/" + id + "/" + claim.attempt) {
      throw new Error("claim");
    }
    let hash: string | null = null, failure: string | null = null, uploading = false;
    try {
      const locator = currentDownloadLocator(claim, found.items, await registry(), found.partial);
      if (!locator) throw new QuarantineError("source_changed");
      const binary = await fetchQuarantineBytes(request, mail.accessToken, { ...claim, locator }, signal);
      uploading = true;
      const stored = await db.storage.from(QUARANTINE_BUCKET).upload(
        claim.path, new Blob([binary.bytes], { type: "application/octet-stream" }),
        { contentType: "application/octet-stream", upsert: false },
      );
      if (stored.error) failure = "storage_uncertain";
      else hash = binary.hash;
    } catch (error) {
      failure = uploading ? "storage_uncertain" : error instanceof QuarantineError ? error.code : "remote_error";
    }
    const final = await db.rpc("romax_finish_attachment_download", {
      ...args, p_attachment: id, p_attempt: claim.attempt, p_hash: hash, p_size: hash ? claim.size : null, p_error: failure,
    });
    if (!final.error && final.data?.status === "quarantined") counts.quarantined++;
    else counts.failed++;
  }
}
