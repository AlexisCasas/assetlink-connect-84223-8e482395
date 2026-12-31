// GMAIL-IA-01C: commercial action engine. Not imported by index.ts; no provider or network access.
// Builds the server-side context, asks the IA-01A policy, and hands ONE decision to the
// transactional RPC romax_gmail_ai_apply, which re-checks it and can only make it more conservative.
// ACT-03a: the classifier only ever receives masked text; server signals use the original.
import { type Classification, type Context, decide, parseClassification } from "./ai-policy.ts";
import type { SenderAuth } from "./ai-sender-auth.ts";
import { maskMessages } from "../romax-gmail-ai-shadow/mask.ts";

export type SourceMessage = {
  id: string; from: string; subject: string; body: string; receivedAt: string;
  labels: string[]; listUnsubscribe: boolean;
  /** Absent means it was never verified, which counts as not authenticated. */
  senderAuth?: SenderAuth;
  /** Gmail's MIME tree, kept in memory only for the rule-based classifier. */
  payload?: unknown;
  /** Attached documents. Their content is never read. */
  documents?: number;
};
export type Job = {
  id: string; organizationId: string; messageId: string; threadId: string; leaseToken: string;
  /** Times this job has been claimed, this one included. */
  attempts?: number;
};
export type ErrorCode = "provider" | "timeout" | "invalid_response" | "internal";
export type Payload =
  | { action: "retry"; error_code: ErrorCode }
  /** The mailbox no longer has the message: closed with no mail data at all. */
  | {
    action: "exclude"; reason: "message_not_found"; intent: null; classifier_version: string;
    evidence: []; references: []; policy_version: string;
  }
  | {
    action: "create" | "link" | "alert" | "exclude"; reason: string; intent: string | null;
    classifier_version: string; evidence: { messageId: string; excerpt: string }[]; references: string[];
    policy_version: string;
    source: {
      subject: string; sender: string; own_sent: boolean; sender_authenticated: boolean; received_at: string; snippet: string;
      has_documents: boolean;
    };
  };
/** The classifier cannot be used at all right now (budget, credentials, rate limit). Not the message's fault. */
export class ClassifierPause extends Error {
  constructor(readonly reason: string, readonly delaySeconds: number) {
    super("AI classifier paused: " + reason);
    this.name = "ClassifierPause";
  }
}
/** What people already decided about this exact sender, inside this organization only. */
export type SenderFeedback = "commercial" | "noncommercial" | "none";
export type ApplyResult = { outcome: "applied" | "retry" | "noop" | "lease_lost"; action?: string; reason?: string };
/** What the model receives: masked text plus two server-derived facts about each message. */
export type ThreadText = { id: string; text: string; direction: "received" | "sent"; automatic: boolean };
export type Deps = {
  classifierVersion: string;
  loadThread(job: Job): Promise<{ messages: SourceMessage[]; complete: boolean }>;
  /** Untrusted output. The classifier receives text only: no tools, no database, no credentials. */
  classify(messages: ThreadText[], targetId: string): Promise<unknown>;
  match(job: Job, references: string[]): Promise<"none" | "unique" | "conflict">;
  autoEnabled(organizationId: string): Promise<boolean>;
  /** Absent means nobody's decisions are consulted. */
  senderFeedback?(job: Job, sender: string): Promise<SenderFeedback>;
  apply(job: Job, payload: Payload): Promise<ApplyResult>;
  /** Returns the job to the queue without consuming an attempt. */
  release?(job: Job, delaySeconds: number): Promise<void>;
};

/** Version of the server rules that turn a classification into an action. */
export const POLICY_VERSION = "gmail-v2-p1";
const INTERNAL_DOMAIN = "romaxfm.com";
const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
export function senderAddress(from: string): string {
  return (from.match(/<([^<>]+)>\s*$/)?.[1] ?? from).trim().toLowerCase();
}
export const isInternal = (from: string) => senderAddress(from).endsWith("@" + INTERNAL_DOMAIN);

/** Drops quoted history from replies; forwards keep it because the request usually lives there. */
export function currentText(m: Pick<SourceMessage, "subject" | "body">): string {
  if (/^\s*(rv|fw|fwd|reenv)\s*:/i.test(m.subject)) return m.body;
  const cut = m.body.search(/^(>|-{3,}\s*(original|mensaje original)|(de|from)\s*:\s.+@|(el|on)\s.+(escribi[oó]|wrote)\s*:)/im);
  return cut < 0 ? m.body : m.body.slice(0, cut);
}

export function extractReferences(text: string): string[] {
  const found = text.toUpperCase().match(/\b(?:SC[-\s]?\d{4,12}(?:-\d{4})?|RMX[-\s]?\d{4}[-\s]?\d{3,12})(?![-\d])/g) ?? [];
  const canonical = found.map((r) => r.replace(/\s+/g, "-").replace(/^(SC|RMX)-*/, "$1-").replace(/^RMX-(\d{4})-?(\d+)$/, "RMX-$1-$2"));
  return [...new Set(canonical)].slice(0, 10);
}

// Independent server evidence that someone is asking ROMAX for something commercial.
// Deliberately narrow: what it misses becomes a human alert, never a discard on its own.
const REQUEST_CUE = new RegExp([
  "\\b(solicit(o|amos|a cotiz|ud de)|requer(imos|imiento)|necesit(o|amos))",
  "\\b(cotic|cotizar(nos|me)?\\b|cotizacion (de|para|del))",
  "\\b(envi(ar|en|e)(nos|me)?|remit(ir|an|a)(nos|me)?|alcanz(ar|en)(nos|me)?)\\b.{0,60}\\b(cotizacion|propuesta|presupuesto)",
  "\\binvit(acion|amos|a)\\b.{0,40}\\b(cotizar|participar|licitar|propuesta|concurso)",
  "\\b(rfq|licitacion|request for quot)",
  "\\b(pueden|podrian|podria)\\b.{0,60}\\b(cotiz|costo|precio|presupuest|visita)",
  "\\b(cuanto (costaria|cuesta|saldria))",
  "\\b(reajust|mejora de precio|ampli(a|o|acion).{0,30}plazo|prorroga|seguimiento|recordatorio|adjudica|orden de compra)",
  // gmail-ia-05
  "\\b(estamos|nos encontramos|venimos) cotizando",
  // A subject or line that opens with "Cotizacion - ...", "Cotizacion: ..." or "Cotizacion N° ...".
  "(^|\\n)\\s*((re|rv|fw|fwd|reenv)\\s*:\\s*)*cotizacion\\s*([-–:|#]|n[°º.])",
  "\\bvisita tecnica",
  "\\b(requiere|requerimos|requerimiento|necesita|necesitamos|solicita|solicitamos)\\b.{0,60}\\bmantenimiento",
  "\\bmantenimiento (preventivo|correctivo)\\b.{0,60}\\b(requerid|solicitad|pendiente)",
].join("|"));
export const hasRequestCue = (text: string) => REQUEST_CUE.test(fold(text));

// Server evidence that a message is someone selling to ROMAX, or a machine talking.
// It never discards on its own: the model must also see no request, and a request cue wins.
const OFFER_CUE = new RegExp([
  "\\b(le|les|te) ofrecemos\\b",
  "\\bofrecemos (nuestr|a su empresa)",
  "\\bsomos (una empresa )?(proveedor|distribuidor|importador|fabricante)",
  "\\bnuestro catalogo\\b",
  "\\b(oferta especial|precios? de oferta|descuento exclusivo|aprovecha)",
].join("|"));
export const hasOfferCue = (text: string) => OFFER_CUE.test(fold(text));
export const isAutomaticSender = (from: string) =>
  /^(no[-_.]?reply|do[-_.]?not[-_.]?reply|notificacion(es)?|notification|mailer-daemon|postmaster|newsletter|boletin)[^@]*@/
    .test(senderAddress(from));

// "anexo" alone is left out: in Peru it is also a telephone extension in signatures.
const ATTACHMENT_CUE =
  /\badjunt|\b(se anexa|anexamos)\b|\b(ver|revisar|segun|en el) (el |la )?(pdf|documento|archivo|excel|plano)|\bterminos de referencia\b|\btdr\b|\bbases del\b/;
export const mentionsAttachment = (text: string) => ATTACHMENT_CUE.test(fold(text));
export function isRecall(m: Pick<SourceMessage, "subject" | "body">): boolean {
  return /^\s*(recall|recuperar|recuperacion)\s*:/.test(fold(m.subject)) ||
    /(quiere|desea) recuperar el mensaje|would like to recall the message|message recall/.test(fold(m.subject + "\n" + m.body));
}

/** True when the new text states two or more different deadline dates. */
export function hasContradictoryDates(text: string): boolean {
  const dates = new Set<string>();
  for (const line of fold(text).split(/[\n.;](?!\d)/)) {
    if (!/plazo|fecha limite|vence|hasta el|entrega de (la )?(propuesta|cotizacion)/.test(line)) continue;
    // "del 10/12 al 15/12" describes a change, not a contradiction.
    if (/\b(del|desde)\b.+\b(al|hasta)\b/.test(line)) continue;
    for (const d of line.matchAll(/\b(\d{1,2})[/-](\d{1,2})(?:[/-]\d{2,4})?\b/g)) dates.add(`${+d[1]}/${+d[2]}`);
  }
  return dates.size > 1;
}

function errorCode(error: unknown, fallback: ErrorCode): ErrorCode {
  const name = error instanceof Error ? error.name : "";
  return name === "TimeoutError" || name === "AbortError" ? "timeout" : fallback;
}

export async function processJob(job: Job, deps: Deps): Promise<ApplyResult | { outcome: "deferred" | "paused" }> {
  // A failed write rolled everything back. Try to record the retry; if that fails too,
  // the lease expires and the queue recovers the job. Nothing is lost either way.
  const apply = async (payload: Payload): Promise<ApplyResult | { outcome: "deferred" }> => {
    try {
      return await deps.apply(job, payload);
    } catch {
      try {
        return await deps.apply(job, { action: "retry", error_code: "internal" });
      } catch {
        return { outcome: "deferred" };
      }
    }
  };
  const retry = (error_code: ErrorCode) => apply({ action: "retry", error_code });
  // Mail deleted before it was read: one more look, then an audited close instead of five
  // failures and an alert asking a person to review a message that is not there.
  const gone = () =>
    (job.attempts ?? 0) < 2 ? retry("internal") : apply({
      action: "exclude", reason: "message_not_found", intent: null, classifier_version: deps.classifierVersion,
      evidence: [], references: [], policy_version: POLICY_VERSION,
    });

  let thread: Awaited<ReturnType<Deps["loadThread"]>>;
  try {
    thread = await deps.loadThread(job);
  } catch (e) {
    return (e as { status?: unknown } | null)?.status === 404 ? gone() : retry(errorCode(e, "internal"));
  }
  const target = thread.messages.find((m) => m.id === job.messageId);
  if (!target) return gone();

  const fresh = `${target.subject}\n${currentText(target)}`;
  const references = extractReferences(fresh);
  const source = {
    subject: (target.subject.trim() || "Sin asunto").slice(0, 500),
    sender: senderAddress(target.from).slice(0, 320),
    own_sent: target.labels.includes("SENT"),
    sender_authenticated: target.senderAuth?.status === "authenticated",
    received_at: target.receivedAt,
    snippet: currentText(target).replace(/\s+/g, " ").trim().slice(0, 500),
    has_documents: (target.documents ?? 0) > 0,
  };
  const send = (
    action: "create" | "link" | "alert" | "exclude", reason: string, result: Classification | null,
  ) => {
    // An unproven sender never causes a commercial effect: a person decides.
    const unproven = (action === "create" || action === "link") && !source.sender_authenticated;
    return apply({
      action: unproven ? "alert" : action, reason: unproven ? "unauthenticated_sender" : reason,
      intent: result?.intent ?? null, classifier_version: deps.classifierVersion,
      evidence: result?.evidence ?? [], references, source, policy_version: POLICY_VERSION,
    });
  };

  // Deterministic cases never reach the model.
  if (target.labels.includes("SPAM")) return send("exclude", "confirmed_spam", null);
  if (isRecall(target)) return send("alert", "recall_notice", null);

  // No fallback to the original: if masking fails nothing is sent, and after the last attempt a
  // person gets an alert. The error is not propagated because it could quote the mail.
  let texts: ThreadText[];
  // The target's own new words, masked like the payload: automatic creation must quote them.
  let ownWords = "";
  try {
    const masked = maskMessages(thread.messages);
    const own = masked.find((m) => m.id === target.id)!;
    ownWords = `${own.subject}\n${currentText(own)}`;
    texts = masked.map((m) => ({
      id: m.id,
      text: `${m.subject}\n${m.body}`,
      direction: m.labels.includes("SENT") || isInternal(m.from) ? "sent" : "received",
      automatic: m.listUnsubscribe || isAutomaticSender(m.from),
    }));
  } catch {
    return retry("internal");
  }
  let raw: unknown;
  try {
    raw = await deps.classify(texts, target.id);
  } catch (e) {
    if (e instanceof ClassifierPause && deps.release) {
      try {
        await deps.release(job, e.delaySeconds);
        return { outcome: "paused" };
      } catch {
        return { outcome: "deferred" };
      }
    }
    return retry(errorCode(e, "provider"));
  }
  const result = parseClassification(raw);
  if (!result) return retry("invalid_response");

  let match: "none" | "unique" | "conflict", autoEnabled: boolean, feedback: SenderFeedback;
  try {
    match = await deps.match(job, references);
    autoEnabled = await deps.autoEnabled(job.organizationId);
    feedback = await deps.senderFeedback?.(job, source.sender) ?? "none";
  } catch (e) {
    return retry(errorCode(e, "internal"));
  }

  const cue = hasRequestCue(fresh);
  // The Gmail promotions label alone is never enough to discard.
  const corroborated = target.listUnsubscribe || isAutomaticSender(target.from) || hasOfferCue(fresh) ||
    feedback === "noncommercial";
  const context: Context = {
    messages: texts,
    complete: thread.complete,
    confirmedSpam: false,
    confirmedMarketing: target.listUnsubscribe && target.labels.includes("CATEGORY_PROMOTIONS") && !cue,
    alreadyProcessed: false, // enforced by the queue and the unique decision row
    duplicate: false, // enforced inside the transaction
    match,
    verifiedCommercialEvidence: cue,
    // A sender people have treated as commercial is never excluded without a person.
    verifiedNonCommercialEvidence: !cue && feedback !== "commercial" && corroborated && !isInternal(target.from),
    autoEnabled,
    providerFailed: false,
  };
  const decision = decide(raw, context);
  if (decision.action === "retry") return retry("invalid_response");
  if (decision.action === "noop") return { outcome: "noop" };

  const verified = decision.reason !== "unverified_or_incomplete_evidence";
  if (verified && hasContradictoryDates(currentText(target))) return send("alert", "contradictory_dates", result);

  // ROMAX's own messages never open an opportunity.
  if (verified && isInternal(target.from)) {
    if (match === "unique") return send("link", "internal_message", result);
    return send("alert", match === "conflict" ? "conflicting_match" : "internal_sender", result);
  }
  // An attachment may supply scope and technical details, but never the request itself: with a
  // file attached the body has to ask by its own words. A subject line plus "see attached"
  // would otherwise let a file nobody has read decide what is being requested.
  const documents = target.documents ?? 0;
  if ((decision.action === "create" || decision.reason === "automation_disabled") &&
    documents > 0 && !hasRequestCue(currentText(target))) {
    return send("alert", "attachment_unread", result);
  }
  // Such a message is never discarded on its own either.
  if (decision.action === "exclude" && !target.listUnsubscribe && (documents > 0 || mentionsAttachment(fresh))) {
    return send("alert", "attachment_unread", result);
  }
  // A new request inside a conversation that already has one: a person decides, nothing is duplicated.
  if (decision.action === "link" && result.intent === "quote_request" && cue && thread.messages.length > 1) {
    return send("alert", "new_intent_in_thread", result);
  }
  // A request is never created from words the sender only quoted from earlier mail.
  if ((decision.action === "create" || decision.reason === "automation_disabled") &&
    !result.evidence.some((x) => x.messageId === target.id && ownWords.includes(x.excerpt))) {
    return send("alert", "evidence_from_quoted_text", result);
  }
  return send(decision.action, decision.reason, result);
}
