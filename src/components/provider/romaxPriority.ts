// PRI-01A.2: explainable priority levels. Pure rules, no persistence, no score and no AI call.
// The pending ROMAX decisions live in PriorityConfig: without a complete one nothing is calculated.
import { deadlineStatus, type Snapshot } from './romaxEnrichment.ts';
import { dateInLima, type Opportunity } from './romaxRequestList.ts';

export const LEVELS = ['attention', 'overdue', 'missing', 'scheduled'] as const;
export type Level = typeof LEVELS[number];
export type AnyLevel = Level | 'closed';
export const levelLabels: Record<AnyLevel, string> = {
  attention: 'Atender primero', overdue: 'Vencida por resolver', missing: 'Falta plazo', scheduled: 'En plazo', closed: 'Cerrada',
};

// Manual only, for requests without a deadline: it orders them among themselves and changes no level.
export const CRITICALITIES = ['critical', 'high', 'medium', 'low'] as const;
export type Criticality = typeof CRITICALITIES[number];
export const criticalityLabels: Record<Criticality, string> = { critical: 'Crítica', high: 'Alta', medium: 'Media', low: 'Baja' };

export type PriorityConfig = {
  version: string;
  /** null while ROMAX has not defined it: no request is "soon" only because of its date. Both or neither. */
  attentionDays: number | null;
  dayKind: 'calendar' | 'business' | null;
  /** null while it is not defined what the date commits to. */
  deadlineMeaning: 'quote_submission' | 'client_response' | 'other' | null;
  order: Level[];
  tieBreak: 'oldest' | 'newest';
};
export const deadlineMeaningLabels: Record<NonNullable<PriorityConfig['deadlineMeaning']>, string> = {
  quote_submission: 'envío de la cotización', client_response: 'respuesta al cliente', other: 'compromiso acordado',
};

/** Strict: a missing, partial or unknown value disables the calculation instead of guessing it. */
export function parsePriorityConfig(raw: unknown): PriorityConfig | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const c = JSON.parse(raw) as Record<string, unknown>;
    const keys = ['attentionDays', 'dayKind', 'deadlineMeaning', 'order', 'tieBreak', 'version'];
    if (!c || typeof c !== 'object' || Object.keys(c).sort().join() !== keys.join()) return null;
    const order = c.order as unknown[];
    if (typeof c.version !== 'string' || !/^[\w.-]{1,40}$/.test(c.version)) return null;
    const noDays = c.attentionDays === null && c.dayKind === null;
    if (!noDays && (!Number.isInteger(c.attentionDays) || (c.attentionDays as number) < 0 || (c.attentionDays as number) > 90)) return null;
    if (!noDays && c.dayKind !== 'calendar' && c.dayKind !== 'business') return null;
    if (c.deadlineMeaning !== null && !['quote_submission', 'client_response', 'other'].includes(c.deadlineMeaning as string)) return null;
    if (c.tieBreak !== 'oldest' && c.tieBreak !== 'newest') return null;
    if (!Array.isArray(order) || order.length !== LEVELS.length || !LEVELS.every((l) => order.includes(l))) return null;
    return c as unknown as PriorityConfig;
  } catch { return null; }
}

/** Days from `from` to `to` (YYYY-MM-DD, to >= from). Business days are Monday to Friday; holidays are not known. */
export function daysUntil(from: string, to: string, kind: NonNullable<PriorityConfig['dayKind']>): number {
  const start = Date.parse(from + 'T00:00:00Z'), end = Date.parse(to + 'T00:00:00Z');
  const total = Math.round((end - start) / 86400000);
  if (kind === 'calendar') return total;
  let count = 0;
  // Far deadlines are never "soon": no need to walk years of days.
  for (let i = 1; i <= Math.min(total, 400); i++) {
    const day = new Date(start + i * 86400000).getUTCDay();
    if (day !== 0 && day !== 6) count++;
  }
  return count;
}

const shortDate = (date: string, time: string | null) => date.slice(8, 10) + '/' + date.slice(5, 7) + '/' + date.slice(0, 4) + (time ? ' ' + time : '');

export type Computed = { level: AnyLevel; reason: string };
export function computeLevel(o: Opportunity, s: Snapshot | undefined, config: PriorityConfig, now: Date): Computed {
  // Closed, missing and overdue are the rules the inbox already applies to reviewed deadlines.
  const status = deadlineStatus(o, s, now);
  if (status === 'closed') return { level: 'closed', reason: o.status === 'quoted' ? 'Cotización enviada o marcada como cotizada' : 'Solicitud descartada' };
  if (status === 'none' || !s?.deadline_date) return { level: 'missing', reason: 'Sin plazo revisado: complétalo en Enriquecimiento o pregunta al cliente' };
  const what = config.deadlineMeaning ? 'Plazo de ' + deadlineMeaningLabels[config.deadlineMeaning] : 'Plazo';
  const when = shortDate(s.deadline_date, s.deadline_time);
  if (status === 'overdue') return { level: 'overdue', reason: what + ' vencido el ' + when };
  const today = dateInLima(now.toISOString())!;
  const days = daysUntil(today, s.deadline_date, config.dayKind ?? 'calendar');
  const unit = config.dayKind === 'business' ? (days === 1 ? 'día hábil' : 'días hábiles') : (days === 1 ? 'día' : 'días');
  const left = s.deadline_date === today ? ' · Vence hoy' : days === 0 ? ' (sin días hábiles restantes)' : ' (' + (days === 1 ? 'falta ' : 'faltan ') + days + ' ' + unit + ')';
  const text = what + ': ' + when + left;
  return { level: config.attentionDays !== null && days <= config.attentionDays ? 'attention' : 'scheduled', reason: text };
}

/** Latest message of each kind in the conversations of a request. Inferred by the mail classifier. */
export type Signals = { adjustment: string | null; followUp: string | null };
export type Warning = { code: 'pending_deadline' | 'before_receipt' | 'adjustment' | 'follow_up'; text: string };

export function warningsFor(o: Opportunity, s: Snapshot | undefined, reviewedAt: string | undefined, signals: Signals | undefined, decidedAt?: string): Warning[] {
  const out: Warning[] = [];
  const latest = new Map((s?.deadline_observations ?? []).map((e) => [e.key, e]));
  if ([...latest.values()].some((e) => e.decision === 'pending' && (e.ambiguous || e.date !== s?.deadline_date || e.time !== s?.deadline_time))) {
    out.push({ code: 'pending_deadline', text: 'Hay un plazo por revisar' });
  }
  const received = dateInLima(o.received_at);
  if (s?.deadline_date && received && s.deadline_date < received) out.push({ code: 'before_receipt', text: 'El plazo es anterior a la recepción: verificar' });
  // Only announced; a person confirms it. A message already covered by a decision does not ask again.
  if (signals?.adjustment && (!decidedAt || Date.parse(signals.adjustment) > Date.parse(decidedAt))) {
    out.push({ code: 'adjustment', text: 'Posible reajuste (detectado en el correo, sin confirmar)' });
  }
  if (signals?.followUp && (!reviewedAt || Date.parse(signals.followUp) > Date.parse(reviewedAt))) {
    out.push({ code: 'follow_up', text: 'Hay un seguimiento posterior a la revisión (detectado en el correo)' });
  }
  return out;
}

/** What a person saw when adjusting. A later difference asks for a review; it never replaces the decision. */
export type AdjustmentContext = { deadline: string | null; client: string | null; specialty: string | null; signal?: string | null };
export function contextFor(o: Opportunity, s: Snapshot | undefined, signals: Signals | undefined, signalsReady: boolean): AdjustmentContext {
  const last = [signals?.adjustment, signals?.followUp].filter((x): x is string => !!x).sort().pop() ?? null;
  return {
    deadline: s?.deadline_date ? s.deadline_date + (s.deadline_time ? 'T' + s.deadline_time : '') : null,
    client: o.commercial_client_id, specialty: s?.specialty ?? null,
    // Unknown is not the same as "no messages".
    ...(signalsReady ? { signal: last } : {}),
  };
}

export type Adjustment = {
  opportunity_id: string; revision: number; level: Level | null; criticality?: Criticality | null; reason: string; computed_level: Level;
  computed_reason: string; config_version: string; context: AdjustmentContext; actor_name: string; created_at: string;
};

/** Latest human decision about a readjustment. "answered" is written when a quote is sent afterwards. */
export type Readjustment = { opportunity_id: string; revision: number; action: 'confirmed' | 'reverted' | 'answered'; reason: string; actor_name: string; created_at: string };

export function needsReview(adjustment: Adjustment, computed: Computed, context: AdjustmentContext): boolean {
  if (!adjustment.level || computed.level === 'closed') return false;
  const before = adjustment.context ?? ({} as AdjustmentContext);
  return computed.level !== adjustment.computed_level || before.deadline !== context.deadline || before.client !== context.client
    || before.specialty !== context.specialty
    || (before.signal !== undefined && context.signal !== undefined && before.signal !== context.signal);
}

export type Evaluation = {
  level: AnyLevel; computed: Computed; reason: string; manual: boolean; review: boolean;
  warnings: Warning[]; adjustment: Adjustment | undefined; context: AdjustmentContext; criticality: Criticality | null; readjustment: boolean;
};
export function evaluate(input: {
  opportunity: Opportunity; snapshot?: Snapshot; reviewedAt?: string; adjustment?: Adjustment;
  signals?: Signals; signalsReady: boolean; readjustment?: Readjustment; config: PriorityConfig; now: Date;
}): Evaluation {
  const { opportunity: o, snapshot: s, adjustment, signals } = input;
  // The calculated part depends only on the reviewed deadline; a confirmed readjustment is a human layer on top.
  const computed = computeLevel(o, s, input.config, input.now);
  const context = contextFor(o, s, signals, input.signalsReady);
  const closed = computed.level === 'closed';
  const r = input.readjustment;
  // Between two human decisions about the level, the latest one wins.
  const readjustment = !closed && r?.action === 'confirmed'
    && !(adjustment?.level && Date.parse(adjustment.created_at) > Date.parse(r.created_at));
  const manual = !closed && !readjustment && !!adjustment?.level;
  const warnings = warningsFor(o, s, input.reviewedAt, signals, r?.created_at);
  return {
    level: readjustment ? 'attention' : manual ? adjustment!.level! : computed.level,
    computed, manual, context, adjustment, readjustment,
    criticality: !closed && !context.deadline ? adjustment?.criticality ?? null : null,
    reason: readjustment ? 'Reajuste confirmado: ' + r!.reason : manual ? adjustment!.reason : computed.reason,
    review: !!adjustment && needsReview(adjustment, computed, context),
    // A readjustment usually arrives after the quote was sent: keep announcing it there.
    warnings: !closed ? warnings : o.status === 'quoted' ? warnings.filter((w) => w.code === 'adjustment') : [],
  };
}

/** Total and stable order: level, reviewed deadline, receipt, creation, id. */
export function sortByPriority(rows: Opportunity[], evaluations: Map<string, Evaluation>, config: PriorityConfig): Opportunity[] {
  const rank = (o: Opportunity) => {
    const level = evaluations.get(o.id)?.level;
    return !level || level === 'closed' ? config.order.length : config.order.indexOf(level);
  };
  const deadline = (o: Opportunity) => {
    const d = evaluations.get(o.id)?.context.deadline;
    // A date without time lasts the whole day; no date goes last.
    return !d ? '~' : d.includes('T') ? d : d + 'T24:00';
  };
  const criticality = (o: Opportunity) => {
    const c = evaluations.get(o.id)?.criticality;
    return c ? CRITICALITIES.indexOf(c) : CRITICALITIES.length;
  };
  const text = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  const time = (v: string | null) => (v ? Date.parse(v) : NaN);
  const receipt = (a: Opportunity, b: Opportunity) => {
    const x = time(a.received_at), y = time(b.received_at);
    if (Number.isNaN(x) || Number.isNaN(y)) return Number(Number.isNaN(x)) - Number(Number.isNaN(y));
    return config.tieBreak === 'oldest' ? x - y : y - x;
  };
  return [...rows].sort((a, b) => rank(a) - rank(b) || Number(!!evaluations.get(b.id)?.readjustment) - Number(!!evaluations.get(a.id)?.readjustment) || criticality(a) - criticality(b) || text(deadline(a), deadline(b)) || receipt(a, b)
    || text(a.created_at, b.created_at) || text(a.id, b.id));
}

export type PriorityFilter = 'all' | AnyLevel | 'manual' | 'review' | 'readjustment' | 'possible';
export function matchesPriority(e: Evaluation | undefined, filter: PriorityFilter): boolean {
  if (filter === 'all') return true;
  if (!e) return false;
  if (filter === 'manual') return e.manual;
  if (filter === 'review') return e.review;
  if (filter === 'readjustment') return e.readjustment;
  if (filter === 'possible') return e.warnings.some((w) => w.code === 'adjustment');
  // Raising the level of an overdue or undated request must not hide that fact.
  return e.level === filter || ((filter === 'overdue' || filter === 'missing') && e.computed.level === filter);
}
