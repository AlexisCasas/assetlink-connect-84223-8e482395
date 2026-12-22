// VISIT-01: reads of the visit decisions and the one write. Nothing here calls Gmail or an AI.
import { collectPages } from './romaxRequestList';
import type { VisitDecision, VisitDecisionValue, VisitSuggestion } from './romaxVisit';

// ROMAX tables are not in the generated client types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;
export const visitColumns = 'opportunity_id,revision,decision,suggested,rules_version,agreed,reason,actor_name,created_at';

/** null means "could not be read" (for example, the migration is not applied yet): never the same as "nobody decided". */
export async function loadVisit(db: Db, org: string, signal: AbortSignal): Promise<Map<string, VisitDecision> | null> {
  try {
    const rows = await collectPages<VisitDecision & { id: string }>((from, to) =>
      db.from('romax_visit_current').select('id:opportunity_id,' + visitColumns, { count: 'exact' }).eq('organization_id', org)
        .order('opportunity_id').range(from, to).abortSignal(signal), signal);
    return new Map(rows.map((r) => [r.opportunity_id, r as VisitDecision]));
  } catch { return null; }
}

export type VisitWriteResult = { ok: true; outcome: 'saved' | 'unchanged' } | { ok: false; message: string };
export type DecideInput = {
  organizationId: string; opportunityId: string; expected: number; requestId: string;
  decision: VisitDecisionValue; suggestion: VisitSuggestion; reason: string;
};

export async function decideVisit(db: Db, i: DecideInput): Promise<VisitWriteResult> {
  const r = await db.rpc('romax_visit_decide', {
    p_org: i.organizationId, p_opportunity: i.opportunityId, p_expected: i.expected, p_request: i.requestId,
    p_decision: i.decision, p_suggested: i.suggestion.value, p_rules_version: i.suggestion.rulesVersion,
    p_evidence: i.suggestion.evidence.map((e) => ({ source: e.source, excerpt: e.excerpt.slice(0, 240) })).slice(0, 3), p_reason: i.reason,
  });
  if (r.error) {
    return { ok: false, message: r.error.code === '40001' ? 'Otra persona registró una decisión. Actualiza antes de volver a guardar.'
      : r.error.code === '42501' ? 'No tienes permiso para este cambio.'
      : r.error.code === '22023' ? 'Falta el motivo de la corrección o los datos no son válidos.'
      : 'No se pudo guardar. Comprueba los datos y vuelve a intentarlo.' };
  }
  const outcome = r.data?.outcome;
  return outcome === 'saved' || outcome === 'unchanged' ? { ok: true, outcome } : { ok: false, message: 'Respuesta no reconocida.' };
}
