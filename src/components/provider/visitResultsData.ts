// VISIT-02: reads of the visit results and the one write. Nothing here calls Gmail or an AI.
import { collectPages } from './romaxRequestList';
import type { VisitResult, VisitResultForm } from './romaxVisitResults';

// ROMAX tables are not in the generated client types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;
export const visitResultColumns = 'opportunity_id,revision,visited_on,technician,summary,conditions,missing,items,actor_name,created_at';

/** Newest first. Throws when it cannot read, so "nothing recorded" is never confused with "unreadable". */
export function loadVisitResults(db: Db, org: string, opportunityId: string, signal: AbortSignal) {
  return collectPages<VisitResult & { id: string }>(async (from, to) => {
    const r = await db.from('romax_visit_results').select(visitResultColumns, { count: 'exact' }).eq('organization_id', org)
      .eq('opportunity_id', opportunityId).order('revision', { ascending: false }).range(from, to).abortSignal(signal);
    return { ...r, data: r.data?.map((x: { revision: number }) => ({ ...x, id: String(x.revision) })) ?? null };
  }, signal);
}

export type VisitResultWrite = { ok: true; outcome: 'saved' | 'unchanged' } | { ok: false; message: string };
export async function recordVisitResult(db: Db, i: { organizationId: string; opportunityId: string; expected: number; requestId: string; form: VisitResultForm }): Promise<VisitResultWrite> {
  const f = i.form;
  const r = await db.rpc('romax_visit_result_record', {
    p_org: i.organizationId, p_opportunity: i.opportunityId, p_expected: i.expected, p_request: i.requestId, p_visited_on: f.visitedOn,
    p_technician: f.technician, p_summary: f.summary, p_conditions: f.conditions, p_missing: f.missing,
    p_items: f.items.map((x) => ({ item_type: x.item_type, description: x.description, quantity: x.quantity || null, unit_code: x.unit_code || null, note: x.note || null })),
  });
  if (r.error) {
    return { ok: false, message: r.error.code === '40001' ? 'Otra persona registró resultados. Actualiza antes de volver a guardar.'
      : r.error.code === '42501' ? 'No tienes permiso para este cambio.'
      : r.error.code === '22023' ? 'Los datos no son válidos. Revisa fecha, resumen y partidas.'
      : 'No se pudo guardar. Comprueba los datos y vuelve a intentarlo.' };
  }
  const outcome = r.data?.outcome;
  if (outcome === 'visit_not_required') return { ok: false, message: 'Una persona debe decidir primero que la solicitud requiere visita.' };
  return outcome === 'saved' || outcome === 'unchanged' ? { ok: true, outcome } : { ok: false, message: 'Respuesta no reconocida.' };
}
