import { decide, parseClassification, type Context, type Intent } from "./ai-policy.ts";
const base: Context = {
  messages: [{ id: "m1", text: "Please quote the repair." }],
  complete: true, confirmedSpam: false, confirmedMarketing: false,
  alreadyProcessed: false, duplicate: false, match: "none",
  verifiedCommercialEvidence: true, verifiedNonCommercialEvidence: false,
  autoEnabled: true, providerFailed: false,
};
const result = (intent: Intent = "quote_request") => ({
  version: "1", intent, reason: "Synthetic fixture",
  evidence: [{ messageId: "m1", excerpt: "quote the repair" }],
});
function expect(actual: unknown, expected: unknown) {
  if (actual !== expected) throw new Error(`Expected ${expected}; got ${actual}`);
}
const cases: Array<[string, Intent, Partial<Context>, string]> = [
  ["clear request", "quote_request", {}, "create"],
  ["matched request", "quote_request", { match: "unique" }, "link"],
  ["matched follow-up", "follow_up", { match: "unique" }, "link"],
  ["unmatched follow-up", "follow_up", {}, "alert"],
  ["unmatched adjustment", "adjustment", {}, "alert"],
  ["matched award", "award", { match: "unique" }, "link"],
  ["unmatched award", "award", {}, "alert"],
  ["ambiguous", "ambiguous", {}, "alert"],
  ["confirmed spam", "quote_request", { confirmedSpam: true }, "exclude"],
  ["unverified spam", "spam", {}, "alert"],
  ["verified marketing", "promotion", { verifiedCommercialEvidence: false, verifiedNonCommercialEvidence: true, confirmedMarketing: true }, "exclude"],
  ["commercial promotion conflict", "promotion", { confirmedMarketing: true }, "alert"],
  // gmail-ia-05: the server corroboration decides; the Gmail label alone never sets it.
  ["corroborated supplier offer", "promotion", { verifiedCommercialEvidence: false, verifiedNonCommercialEvidence: true }, "exclude"],
  ["unverified promotion", "promotion", { verifiedCommercialEvidence: false }, "alert"],
  ["verified operational", "operational", { verifiedCommercialEvidence: false, verifiedNonCommercialEvidence: true }, "exclude"],
  ["unmatched quote", "quoted", { verifiedCommercialEvidence: false, verifiedNonCommercialEvidence: true }, "alert"],
  ["conflicting match", "quote_request", { match: "conflict" }, "alert"],
  ["duplicate", "quote_request", { duplicate: true }, "alert"],
  ["already processed", "quote_request", { alreadyProcessed: true }, "noop"],
  ["disabled automation", "quote_request", { autoEnabled: false }, "alert"],
  ["provider failure", "quote_request", { providerFailed: true }, "retry"],
  ["truncated conversation", "quote_request", { complete: false }, "alert"],
  ["missing commercial verification", "quote_request", { verifiedCommercialEvidence: false }, "alert"],
  ["conflicting evidence", "quote_request", { verifiedNonCommercialEvidence: true }, "alert"],
];
for (const [name, intent, patch, action] of cases) {
  Deno.test(name, () => expect(decide(result(intent), { ...base, ...patch }).action, action));
}
Deno.test("reject fabricated evidence", () => expect(decide({ ...result(), evidence: [{ messageId: "m2", excerpt: "made up" }] }, base).action, "alert"));
Deno.test("reject extra action injected into response", () => expect(parseClassification({ ...result(), action: "create" }), null));
Deno.test("reject unknown version", () => expect(decide({ ...result(), version: "2" }, base).action, "retry"));
Deno.test("reject invalid intent", () => expect(parseClassification({ ...result(), intent: "execute" }), null));
Deno.test("reject empty evidence", () => expect(parseClassification({ ...result(), evidence: [] }), null));
Deno.test("reject non-object", () => expect(decide(null, base).action, "retry"));
