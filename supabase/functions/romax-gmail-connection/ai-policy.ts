// GMAIL-IA-01A: pure decision policy. No provider, network or writes.
export const CONTRACT_VERSION = "1" as const;
export const INTENTS = ["quote_request", "follow_up", "adjustment", "quoted", "operational", "award", "promotion", "spam", "other", "ambiguous"] as const;
export type Intent = typeof INTENTS[number];
export type Evidence = { messageId: string; excerpt: string };
export type Classification = { version: "1"; intent: Intent; evidence: Evidence[]; reason: string };
export type Decision = { action: "create" | "link" | "alert" | "exclude" | "retry" | "noop"; reason: string };
// Context must be constructed from authenticated server-side records, never from model output.
export type Context = {
  messages: ReadonlyArray<{ id: string; text: string }>;
  complete: boolean;
  confirmedSpam: boolean;
  confirmedMarketing: boolean;
  alreadyProcessed: boolean;
  duplicate: boolean;
  match: "none" | "unique" | "conflict";
  verifiedCommercialEvidence: boolean;
  verifiedNonCommercialEvidence: boolean;
  autoEnabled: boolean;
  providerFailed: boolean;
};
function object(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function bounded(v: unknown, max: number): v is string {
  return typeof v === "string" && v.trim().length > 0 && v.length <= max;
}
function exactKeys(v: Record<string, unknown>, keys: string[]): boolean {
  return Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v, k));
}
export function parseClassification(raw: unknown): Classification | null {
  if (!object(raw) || !exactKeys(raw, ["version", "intent", "evidence", "reason"]) ||
      raw.version !== CONTRACT_VERSION || !INTENTS.includes(raw.intent as Intent) ||
      !bounded(raw.reason, 600) || !Array.isArray(raw.evidence) ||
      raw.evidence.length === 0 || raw.evidence.length > 5) return null;
  const evidence: Evidence[] = [];
  for (const item of raw.evidence) {
    if (!object(item) || !exactKeys(item, ["messageId", "excerpt"]) ||
        !bounded(item.messageId, 200) || !bounded(item.excerpt, 500)) return null;
    evidence.push({ messageId: item.messageId, excerpt: item.excerpt });
  }
  return { version: CONTRACT_VERSION, intent: raw.intent as Intent, reason: raw.reason, evidence };
}
export function decide(raw: unknown, ctx: Context): Decision {
  if (ctx.alreadyProcessed) return { action: "noop", reason: "already_processed" };
  if (ctx.confirmedSpam) return { action: "exclude", reason: "confirmed_spam" };
  if (ctx.providerFailed) return { action: "retry", reason: "provider_failure" };
  const result = parseClassification(raw);
  if (!result) return { action: "retry", reason: "invalid_contract" };
  if (!ctx.complete || !result.evidence.every(e => ctx.messages.some(m =>
    m.id === e.messageId && m.text.includes(e.excerpt)))) {
    return { action: "alert", reason: "unverified_or_incomplete_evidence" };
  }
  if (ctx.match === "conflict") return { action: "alert", reason: "conflicting_match" };
  if (result.intent === "ambiguous") return { action: "alert", reason: "ambiguous" };
  if (result.intent === "spam" || result.intent === "promotion" || result.intent === "other" ||
      result.intent === "operational" || result.intent === "quoted") {
    if (ctx.verifiedCommercialEvidence || (result.intent === "quoted" && ctx.match !== "unique"))
      return { action: "alert", reason: "commercial_conflict_or_unmatched_quote" };
    if (ctx.verifiedNonCommercialEvidence && (result.intent !== "promotion" || ctx.confirmedMarketing))
      return { action: "exclude", reason: "verified_noncommercial" };
    return { action: "alert", reason: "unverified_exclusion" };
  }
  if (!ctx.verifiedCommercialEvidence || ctx.verifiedNonCommercialEvidence || ctx.confirmedMarketing)
    return { action: "alert", reason: "commercial_evidence_not_clear" };
  if (!ctx.autoEnabled) return { action: "alert", reason: "automation_disabled" };
  if (ctx.match === "unique") return { action: "link", reason: "verified_existing_opportunity" };
  if (ctx.duplicate) return { action: "alert", reason: "duplicate_without_unique_match" };
  if (result.intent === "quote_request") return { action: "create", reason: "verified_new_request" };
  return { action: "alert", reason: "unmatched_commercial_event" };
}
