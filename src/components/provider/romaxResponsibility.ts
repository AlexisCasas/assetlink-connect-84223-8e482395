// ROMAX-RESP-01A: commercial responsible and reason of an expired request that was not quoted.
import { collectPages, type Opportunity } from './romaxRequestList.ts';
import { deadlineStatus, type Snapshot } from './romaxEnrichment.ts';
import type { WriteResult } from './priorityData';

export type Candidate = { member_id: string; name: string };
export type Assignment = { opportunity_id: string; revision: number; member_id: string | null; member_name: string | null; note: string; actor_name: string; created_at: string };
export type NotQuoted = { opportunity_id: string; revision: number; action: 'recorded' | 'cleared'; reason: string; deadline_date: string | null; actor_name: string; created_at: string };
/** null means "could not be read": never the same as "there is nothing". */
export type Responsibility = { candidates: Candidate[] | null; assignments: Map<string, Assignment> | null; notQuoted: Map<string, NotQuoted> | null };

export const assignmentColumns = 'opportunity_id,revision,member_id,member_name,note,actor_name,created_at';
export const notQuotedColumns = 'opportunity_id,revision,action,reason,deadline_date,actor_name,created_at';

// ROMAX tables are not in the generated client types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

async function optional<T>(read: () => Promise<T>): Promise<T | null> {
  try { return await read(); } catch { return null; }
}

export async function loadResponsibility(db: Db, org: string, signal: AbortSignal): Promise<Responsibility> {
  const current = <T extends { opportunity_id: string }>(table: string, columns: string) => optional(async () => {
    const rows = await collectPages<T & { id: string }>((from, to) => db.from(table).select('id:opportunity_id,' + columns, { count: 'exact' })
      .eq('organization_id', org).order('opportunity_id').range(from, to).abortSignal(signal), signal);
    return new Map(rows.map((r) => [r.opportunity_id, r as T]));
  });
  const [candidates, assignments, notQuoted] = await Promise.all([
    optional(async () => {
      const r = await db.rpc('romax_responsible_candidates', { p_org: org });
      if (r.error) throw new Error(r.error.message);
      return (r.data ?? []) as Candidate[];
    }),
    current<Assignment>('romax_responsible_current', assignmentColumns),
    current<NotQuoted>('romax_not_quoted_current', notQuotedColumns),
  ]);
  return { candidates, assignments, notQuoted };
}

/** The reviewed deadline passed and no quote was sent. A discarded request can still be explained in its detail. */
export function expiredUnquoted(o: Opportunity, s: Snapshot | undefined, now: Date): boolean {
  return o.status !== 'quoted' && deadlineStatus({ ...o, status: 'new' }, s, now) === 'overdue';
}

/** Follow-up owed: a discarded request can be explained, but it is never listed or flagged as pending (approved by ROMAX). */
export function inUnquotedQueue(o: Opportunity, s: Snapshot | undefined, now: Date): boolean {
  return o.status !== 'discarded' && expiredUnquoted(o, s, now);
}

/** A reason recorded for an earlier deadline does not explain the current one. */
export function hasReason(record: NotQuoted | undefined, s: Snapshot | undefined): boolean {
  return record?.action === 'recorded' && record.deadline_date === s?.deadline_date;
}

export type ResponsibleFilter = 'all' | 'none' | (string & {});
export type ReasonFilter = 'all' | 'missing' | 'recorded';

export function matchesResponsibility(
  o: Opportunity, s: Snapshot | undefined, data: Responsibility, filter: { responsible: ResponsibleFilter; reason: ReasonFilter }, now: Date,
): boolean {
  if (filter.responsible !== 'all' && data.assignments) {
    const member = data.assignments.get(o.id)?.member_id ?? null;
    if (filter.responsible === 'none' ? member !== null : member !== filter.responsible) return false;
  }
  if (filter.reason !== 'all' && data.notQuoted) {
    if (!inUnquotedQueue(o, s, now)) return false;
    if (hasReason(data.notQuoted.get(o.id), s) !== (filter.reason === 'recorded')) return false;
  }
  return true;
}

function result(r: { data: { outcome?: string } | null; error: { code?: string } | null }): WriteResult {
  if (r.error) {
    return { ok: false, message: r.error.code === '40001' ? 'Otra persona registró un cambio. Actualiza antes de volver a guardar.'
      : r.error.code === '42501' ? 'No tienes permiso para este cambio.' : 'No se pudo guardar. Comprueba los datos y vuelve a intentarlo.' };
  }
  const outcome = r.data?.outcome;
  return outcome === 'saved' || outcome === 'unchanged' || outcome === 'status_locked' ? { ok: true, outcome } : { ok: false, message: 'Respuesta no reconocida.' };
}

export async function assignResponsible(db: Db, i: { organizationId: string; opportunityId: string; expected: number; requestId: string; member: string | null; note: string }): Promise<WriteResult> {
  return result(await db.rpc('romax_responsible_assign', {
    p_org: i.organizationId, p_opportunity: i.opportunityId, p_expected: i.expected, p_request: i.requestId, p_member: i.member, p_note: i.note,
  }));
}

export async function recordNotQuoted(db: Db, i: { organizationId: string; opportunityId: string; expected: number; requestId: string; action: 'recorded' | 'cleared'; reason: string }): Promise<WriteResult> {
  return result(await db.rpc('romax_not_quoted_record', {
    p_org: i.organizationId, p_opportunity: i.opportunityId, p_expected: i.expected, p_request: i.requestId, p_action: i.action, p_reason: i.reason,
  }));
}
