// Runs the real decision engine over one sampled message with every effect replaced:
// "apply" only keeps the decision in memory. Nothing here can reach an opportunity, an alert
// or the work queue, because no database client is ever passed in.
import { ClassifierPause, type Payload, processJob, type SourceMessage } from "../romax-gmail-connection/ai-engine.ts";
import type { Category } from "../romax-gmail-connection/preview.ts";
import { maskText, participants } from "./mask.ts";
import { rulesCategory } from "./sample.ts";

export { PROMPT_VERSION } from "../romax-gmail-connection/ai-provider.ts";

export type Thread = { messages: SourceMessage[]; complete: boolean };
export type ShadowClassifier = {
  version: string;
  maxInputChars: number;
  classify(job: { id: string }, messages: { id: string; text: string }[], targetId: string): Promise<unknown>;
};
export type Usage = { inputTokens: number; outputTokens: number; costUsd: number };
export type Prediction = {
  classifier_called: boolean; valid: boolean; error_code: string | null; intent: string | null;
  would_action: string | null; would_reason: string | null; rules_category: Category;
  sender_status: string; sender_reason: string;
  input_tokens: number; output_tokens: number; cost_usd: number; latency_ms: number;
};
export type Outcome =
  | { kind: "result"; prediction: Prediction; excerpt: string | null }
  | { kind: "paused"; reason: string }
  | { kind: "deferred" };

/** Names are learned from the whole conversation, so a signature in one message hides the greeting in another. */
export function maskThread(thread: Thread): Thread {
  const people = participants(thread.messages);
  return {
    complete: thread.complete,
    messages: thread.messages.map((m) => ({ ...m, subject: maskText(m.subject, people), body: maskText(m.body, people) })),
  };
}

export async function shadowClassify(input: {
  organizationId: string; itemId: string; threadId: string; messageId: string;
  thread: Thread; classifier: ShadowClassifier; usage: () => Usage; now?: () => number;
}): Promise<Outcome> {
  const now = input.now ?? Date.now;
  const target = input.thread.messages.find((m) => m.id === input.messageId);
  if (!target) return { kind: "deferred" };
  const masked = maskThread(input.thread);
  let called = false, latency = 0, paused = "";
  let decided: Payload | null = null;
  const job = { id: input.itemId, organizationId: input.organizationId, messageId: input.messageId, threadId: input.threadId, leaseToken: "shadow" };

  await processJob(job, {
    classifierVersion: input.classifier.version,
    loadThread: () => Promise.resolve(masked),
    async classify(messages, targetId) {
      called = true;
      const started = now();
      try {
        return await input.classifier.classify(job, messages, targetId);
      } catch (error) {
        if (error instanceof ClassifierPause) paused = error.reason;
        throw error;
      } finally {
        latency = now() - started;
      }
    },
    // Judged as if automation were on and no previous opportunity existed.
    match: () => Promise.resolve("none"),
    autoEnabled: () => Promise.resolve(true),
    release: () => Promise.resolve(),
    apply(_job, payload) {
      decided = payload;
      return Promise.resolve({ outcome: payload.action === "retry" ? "retry" : "applied" });
    },
  });

  if (paused) return { kind: "paused", reason: paused };
  const payload = decided as Payload | null;
  // Outages say nothing about the classifier: try again later.
  if (!payload || (payload.action === "retry" && payload.error_code !== "invalid_response")) return { kind: "deferred" };

  const usage = input.usage();
  const base = {
    classifier_called: called,
    rules_category: rulesCategory(input.threadId, input.thread.messages, input.messageId),
    sender_status: target.senderAuth?.status ?? "unknown",
    sender_reason: target.senderAuth?.reason ?? "missing_results",
    input_tokens: usage.inputTokens, output_tokens: usage.outputTokens,
    cost_usd: Number(usage.costUsd.toFixed(6)), latency_ms: Math.max(0, Math.round(latency)),
  };
  if (payload.action === "retry") {
    return { kind: "result", excerpt: null, prediction: { ...base, valid: false, error_code: "invalid_response", intent: null, would_action: null, would_reason: null } };
  }
  return {
    kind: "result",
    excerpt: payload.evidence[0] ? maskText(payload.evidence[0].excerpt).slice(0, 300) : null,
    prediction: { ...base, valid: true, error_code: null, intent: payload.intent, would_action: payload.action, would_reason: payload.reason },
  };
}
