// Benchmark figures. Pure arithmetic over labels and predictions; no message content.
export type Label = { intent: string; should_create: boolean };
export type Row = {
  /** The latest label, and the last one given before the predictions were visible. */
  final: Label;
  blind: Label;
  prediction: {
    classifier_called: boolean; valid: boolean; intent: string | null; would_action: string | null;
    rules_category: string; sender_status: string; input_tokens: number; output_tokens: number; latency_ms: number;
  } | null;
};
export type Binary = {
  truePositives: number; falsePositives: number; falseNegatives: number; trueNegatives: number;
  precision: number | null; recall: number | null;
};

export const CRITERIA = { recall: 0.95, precision: 0.85, discardedRequests: 0, validResponses: 0.98, budgetUsd: 2 };
const REQUEST = "quote_request";

function binary(pairs: { actual: boolean; predicted: boolean }[]): Binary {
  const count = (actual: boolean, predicted: boolean) => pairs.filter((p) => p.actual === actual && p.predicted === predicted).length;
  const tp = count(true, true), fp = count(false, true), fn = count(true, false), tn = count(false, false);
  return {
    truePositives: tp, falsePositives: fp, falseNegatives: fn, trueNegatives: tn,
    precision: tp + fp ? tp / (tp + fp) : null,
    recall: tp + fn ? tp / (tp + fn) : null,
  };
}

export function computeMetrics(rows: Row[], spentUsd: number, kind: "pilot" | "evaluation") {
  const evaluable = rows.filter((r) => r.final.intent !== "not_evaluable");
  const done = evaluable.filter((r) => r.prediction !== null) as (Row & { prediction: NonNullable<Row["prediction"]> })[];
  const against = (label: "final" | "blind", predicted: (r: typeof done[number]) => boolean) =>
    binary(done.filter((r) => r[label].intent !== "not_evaluable").map((r) => ({ actual: r[label].intent === REQUEST, predicted: predicted(r) })));
  const ai = against("final", (r) => r.prediction.intent === REQUEST);
  const aiBlind = against("blind", (r) => r.prediction.intent === REQUEST);
  const rules = against("final", (r) => r.prediction.rules_category === REQUEST);

  const matrix = (predicted: (r: typeof done[number]) => string) => {
    const out: Record<string, Record<string, number>> = {};
    for (const r of done) {
      const row = out[r.final.intent] ??= {};
      row[predicted(r)] = (row[predicted(r)] ?? 0) + 1;
    }
    return out;
  };
  const called = done.filter((r) => r.prediction.classifier_called);
  const valid = called.filter((r) => r.prediction.valid).length;
  const validRate = called.length ? valid / called.length : null;
  const discarded = done.filter((r) => (r.final.intent === REQUEST || r.final.should_create) && r.prediction.would_action === "exclude").length;
  const sum = (pick: (p: NonNullable<Row["prediction"]>) => number) => done.reduce((n, r) => n + pick(r.prediction), 0);
  const pending = evaluable.length - done.length;

  const criteria = [
    { key: "recall", target: CRITERIA.recall, value: ai.recall, met: ai.recall !== null && ai.recall >= CRITERIA.recall },
    { key: "precision", target: CRITERIA.precision, value: ai.precision, met: ai.precision !== null && ai.precision >= CRITERIA.precision },
    { key: "discarded_requests", target: CRITERIA.discardedRequests, value: discarded, met: done.length > 0 && discarded === 0 },
    { key: "valid_responses", target: CRITERIA.validResponses, value: validRate, met: validRate !== null && validRate >= CRITERIA.validResponses },
    { key: "budget_usd", target: CRITERIA.budgetUsd, value: spentUsd, met: spentUsd <= CRITERIA.budgetUsd },
  ];
  return {
    total: rows.length,
    notEvaluable: rows.length - evaluable.length,
    pending,
    corrections: rows.filter((r) => r.final.intent !== r.blind.intent || r.final.should_create !== r.blind.should_create).length,
    ai, aiBlind, rules,
    confusion: matrix((r) => r.prediction.intent ?? (r.prediction.valid ? "sin_modelo" : "invalida")),
    rulesConfusion: matrix((r) => r.prediction.rules_category),
    discardedRequests: discarded,
    validResponses: { called: called.length, valid, rate: validRate },
    usage: {
      inputTokens: sum((p) => p.input_tokens),
      outputTokens: sum((p) => p.output_tokens),
      costUsd: spentUsd,
      averageLatencyMs: called.length ? Math.round(called.reduce((n, r) => n + r.prediction.latency_ms, 0) / called.length) : null,
    },
    senders: {
      authenticated: done.filter((r) => r.prediction.sender_status === "authenticated").length,
      failed: done.filter((r) => r.prediction.sender_status === "failed").length,
      unknown: done.filter((r) => r.prediction.sender_status === "unknown").length,
    },
    criteria,
    // A pilot is used to tune the prompt, and a partial run proves nothing.
    verdict: kind !== "evaluation" || pending > 0 ? "no_concluyente" as const : criteria.every((c) => c.met) ? "cumple" as const : "no_cumple" as const,
  };
}
export type Metrics = ReturnType<typeof computeMetrics>;
