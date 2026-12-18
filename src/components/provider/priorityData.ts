// PRI-01A.2: reads and the two writes of the priority feature. Nothing here calls Gmail or an AI.
import { collectPages } from './romaxRequestList';
import type { Adjustment, Criticality, Level, Readjustment, Signals } from './romaxPriority';

export type SentEvent = {
  opportunity_id: string; revision: number; action: 'sent' | 'reopened'; sent_at: string | null;
  quote_version_id: string | null; note: string; previous_status: string; actor_name: string; created_at: string;
};
/** null means "could not be read": never the same as "there is nothing". */
export type PriorityData = {
  adjustments: Map<string, Adjustment> | null;
  sent: Map<string, SentEvent> | null;
  signals: Map<string, Signals> | null;
  readjustments: Map<string, Readjustment> | null;
};

export const adjustmentColumns = 'opportunity_id,revision,level,criticality,reason,computed_level,computed_reason,config_version,context,actor_name,created_at';
export const sentColumns = 'opportunity_id,revision,action,sent_at,quote_version_id,note,previous_status,actor_name,created_at';

export const readjustmentColumns = 'opportunity_id,revision,action,reason,actor_name,created_at';

type Row = { id: string };
// ROMAX tables are not in the generated client types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;

function readAll<T extends Row>(db: Db, org: string, table: string, columns: string, order: string, signal: AbortSignal, narrow?: (q: Db) => Db) {
  return collectPages<T>((from, to) => {
    let q = db.from(table).select(columns, { count: 'exact' }).eq('organization_id', org);
    if (narrow) q = narrow(q);
    return q.order(order).range(from, to).abortSignal(signal);
  }, signal);
}

async function optional<T>(read: () => Promise<T>): Promise<T | null> {
  try { return await read(); } catch { return null; }
}

/** Latest adjustment and reopening messages per request, from the conversations already tied to it. */
async function loadSignals(db: Db, org: string, own: { id: string; source_thread_id?: string | null }[], signal: AbortSignal) {
  type Linked = Row & { thread_id: string; opportunity_id?: string; alert_id?: string };
  type Message = Row & { thread_id: string; intent: string; received_at: string | null };
  const [messages, decisions, resolutions, alerts] = await Promise.all([
    readAll<Message>(db, org, 'romax_gmail_ai_messages', 'id,thread_id,intent,received_at', 'id', signal, (q) => q.in('intent', ['adjustment', 'follow_up']).eq('own_sent', false)),
    readAll<Linked>(db, org, 'romax_gmail_ai_decisions', 'id,thread_id,opportunity_id', 'id', signal, (q) => q.not('opportunity_id', 'is', null)),
    readAll<Linked>(db, org, 'romax_gmail_ai_alert_resolutions', 'id,alert_id,opportunity_id', 'id', signal, (q) => q.not('opportunity_id', 'is', null)),
    readAll<Linked>(db, org, 'romax_gmail_ai_alerts', 'id,thread_id', 'id', signal),
  ]);
  const threads = new Map<string, Set<string>>();
  const tie = (thread: string | null | undefined, opportunity: string | undefined) => {
    if (!thread || !opportunity) return;
    threads.set(thread, (threads.get(thread) ?? new Set()).add(opportunity));
  };
  for (const o of own) tie(o.source_thread_id, o.id);
  for (const d of decisions) tie(d.thread_id, d.opportunity_id);
  // Conversations a person linked by hand from an alert.
  const alertThread = new Map(alerts.map((a) => [a.id, a.thread_id]));
  for (const r of resolutions) tie(alertThread.get(r.alert_id!), r.opportunity_id);
  const result = new Map<string, Signals>();
  for (const m of messages) {
    if (!m.received_at) continue;
    for (const id of threads.get(m.thread_id) ?? []) {
      const s = result.get(id) ?? { adjustment: null, followUp: null };
      const key = m.intent === 'adjustment' ? 'adjustment' : 'followUp';
      if (!s[key] || Date.parse(m.received_at) > Date.parse(s[key]!)) s[key] = m.received_at;
      result.set(id, s);
    }
  }
  return result;
}

export async function loadPriority(db: Db, org: string, own: { id: string; source_thread_id?: string | null }[], signal: AbortSignal): Promise<PriorityData> {
  const current = <T extends { opportunity_id: string }>(table: string, columns: string) => optional(async () => {
    const rows = await readAll<T & Row>(db, org, table, 'id:opportunity_id,' + columns, 'opportunity_id', signal);
    return new Map(rows.map((r) => [r.opportunity_id, r as T]));
  });
  const [adjustments, sent, signals, readjustments] = await Promise.all([
    current<Adjustment>('romax_priority_current', adjustmentColumns),
    current<SentEvent>('romax_quote_sent_current', sentColumns),
    optional(() => loadSignals(db, org, own, signal)),
    current<Readjustment>('romax_readjustment_current', readjustmentColumns),
  ]);
  return { adjustments, sent, signals, readjustments };
}

export type AdjustInput = {
  organizationId: string; opportunityId: string; expected: number; requestId: string; level: Level | null; criticality: Criticality | null; reason: string;
  computedLevel: Level; computedReason: string; configVersion: string; context: object;
};
export type WriteResult = { ok: true; outcome: 'saved' | 'unchanged' | 'status_locked' } | { ok: false; message: string };

function result(r: { data: { outcome?: string } | null; error: { code?: string } | null }): WriteResult {
  if (r.error) {
    return { ok: false, message: r.error.code === '40001' ? 'Otra persona registró un cambio. Actualiza antes de volver a guardar.'
      : r.error.code === '42501' ? 'No tienes permiso para este cambio.' : 'No se pudo guardar. Comprueba los datos y vuelve a intentarlo.' };
  }
  const outcome = r.data?.outcome;
  return outcome === 'saved' || outcome === 'unchanged' || outcome === 'status_locked' ? { ok: true, outcome } : { ok: false, message: 'Respuesta no reconocida.' };
}

export async function adjustPriority(db: Db, i: AdjustInput): Promise<WriteResult> {
  return result(await db.rpc('romax_priority_adjust', {
    p_org: i.organizationId, p_opportunity: i.opportunityId, p_expected: i.expected, p_request: i.requestId, p_level: i.level,
    p_reason: i.reason, p_computed_level: i.computedLevel, p_computed_reason: i.computedReason.slice(0, 300),
    p_config_version: i.configVersion, p_context: i.context, p_criticality: i.criticality,
  }));
}

export async function recordSent(db: Db, i: { organizationId: string; opportunityId: string; expected: number; requestId: string; action: 'sent' | 'reopened'; sentAt: string | null; quoteVersion: string | null; note: string }): Promise<WriteResult> {
  return result(await db.rpc('romax_quote_sent_record', {
    p_org: i.organizationId, p_opportunity: i.opportunityId, p_expected: i.expected, p_request: i.requestId, p_action: i.action,
    p_sent_at: i.sentAt, p_quote_version: i.quoteVersion, p_note: i.note,
  }));
}

export async function recordReadjustment(db: Db, i: { organizationId: string; opportunityId: string; expected: number; requestId: string; action: 'confirmed' | 'reverted'; reason: string }): Promise<WriteResult> {
  return result(await db.rpc('romax_readjustment_record', {
    p_org: i.organizationId, p_opportunity: i.opportunityId, p_expected: i.expected, p_request: i.requestId, p_action: i.action, p_reason: i.reason,
  }));
}
