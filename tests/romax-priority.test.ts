// PRI-01A.2. Synthetic data only. "3 calendar days" is a fixture value, NOT a rule approved by ROMAX.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeLevel, contextFor, daysUntil, evaluate, matchesPriority, parsePriorityConfig, sortByPriority, warningsFor, type Adjustment, type Evaluation, type PriorityConfig, type Readjustment } from '../src/components/provider/romaxPriority.ts';
import { initialSnapshot, type Snapshot } from '../src/components/provider/romaxEnrichment.ts';
import { paginate, type Opportunity } from '../src/components/provider/romaxRequestList.ts';

const config: PriorityConfig = { version: 'fixture-1', attentionDays: 3, dayKind: 'calendar', deadlineMeaning: 'quote_submission', order: ['attention', 'overdue', 'missing', 'scheduled'], tieBreak: 'oldest' };
const row = (n: number, patch: Partial<Opportunity> = {}): Opportunity => ({ id: 'id-' + String(n).padStart(3, '0'), status: 'new', classification: 'quote_request', classification_confidence: null, classification_reason: null, commercial_client_id: null, commercial_site_id: null, commercial_contact_id: null, match_status: 'unmatched', subject: 'Solicitud ' + n, sender_email: 'a@example.test', received_at: '2027-01-04T15:00:00Z', snippet: null, source_system: 'gmail', created_at: '2027-01-04T15:01:00Z', updated_at: '2027-01-04T15:01:00Z', ...patch });
const snap = (date: string | null, patch: Partial<Snapshot> = {}): Snapshot => ({ ...initialSnapshot(row(1)), deadline_date: date, ...patch });
// Monday 2027-01-11, 10:00 in Lima.
const now = new Date('2027-01-11T15:00:00Z');
const level = (s?: Snapshot, o = row(1), c = config, at = now) => computeLevel(o, s, c, at).level;

test('configuration is all or nothing', () => {
  const good = JSON.stringify(config);
  assert.deepEqual(parsePriorityConfig(good), config);
  for (const bad of [undefined, '', '{', 'null', '[]', JSON.stringify({ ...config, attentionDays: undefined }),
    JSON.stringify({ ...config, attentionDays: -1 }), JSON.stringify({ ...config, attentionDays: '3' }),
    JSON.stringify({ ...config, order: ['attention', 'overdue', 'missing'] }), JSON.stringify({ ...config, order: ['attention', 'attention', 'missing', 'scheduled'] }),
    JSON.stringify({ ...config, dayKind: 'hours' }), JSON.stringify({ ...config, deadlineMeaning: '' }), JSON.stringify({ ...config, extra: 1 }), JSON.stringify({ ...config, attentionDays: null }), JSON.stringify({ ...config, dayKind: null })]) {
    assert.equal(parsePriorityConfig(bad), null, String(bad));
  }
});

test('missing, overdue, limit and later deadlines', () => {
  assert.equal(level(undefined), 'missing');
  assert.equal(level(snap(null)), 'missing');
  assert.equal(level(snap('2027-01-10')), 'overdue');
  assert.equal(level(snap('2027-01-11')), 'attention');
  assert.equal(level(snap('2027-01-14')), 'attention');
  assert.equal(level(snap('2027-01-15')), 'scheduled');
  assert.match(computeLevel(row(1), snap('2027-01-12', { deadline_time: '17:00' }), config, now).reason, /envío de la cotización: 12\/01\/2027 17:00 \(falta 1 día\)/);
  for (const status of ['quoted', 'discarded']) assert.equal(level(snap('2027-01-10'), row(1, { status })), 'closed');
});

test('the Lima day and the time of day decide, not UTC', () => {
  // 04:59Z on the 12th is still the 11th in Lima.
  assert.equal(level(snap('2027-01-11'), row(1), config, new Date('2027-01-12T04:59:00Z')), 'attention');
  assert.equal(level(snap('2027-01-11'), row(1), config, new Date('2027-01-12T05:00:00Z')), 'overdue');
  assert.equal(level(snap('2027-01-11', { deadline_time: '09:59' })), 'overdue');
  assert.equal(level(snap('2027-01-11', { deadline_time: '10:01' })), 'attention');
  // Month and year boundaries.
  assert.equal(daysUntil('2026-12-30', '2027-01-02', 'calendar'), 3);
});

test('business days skip weekends and never invent holidays', () => {
  // Friday 15 to Monday 18 is one business day.
  assert.equal(daysUntil('2027-01-15', '2027-01-18', 'business'), 1);
  assert.equal(daysUntil('2027-01-15', '2027-01-16', 'business'), 0);
  const business: PriorityConfig = { ...config, dayKind: 'business', attentionDays: 1 };
  const friday = new Date('2027-01-15T15:00:00Z');
  assert.equal(level(snap('2027-01-18'), row(1), business, friday), 'attention');
  assert.equal(level(snap('2027-01-19'), row(1), business, friday), 'scheduled');
});

test('contradictions are announced and never move the request', () => {
  const event = (decision: 'pending' | 'accepted' | 'rejected', date: string | null, ambiguous = false) => ({ key: 'k', raw: 'plazo', date, time: null, kind: 'extension', ambiguous, decision });
  const codes = (s: Snapshot, signals?: { adjustment: string | null; followUp: string | null }, reviewed = '2027-01-08T00:00:00Z') => warningsFor(row(1), s, reviewed, signals).map((w) => w.code);
  assert.deepEqual(codes(snap('2027-01-20', { deadline_observations: [event('pending', '2027-01-25')] })), ['pending_deadline']);
  assert.deepEqual(codes(snap('2027-01-20', { deadline_observations: [event('pending', null, true)] })), ['pending_deadline']);
  // A later decision on the same observation settles it.
  assert.deepEqual(codes(snap('2027-01-20', { deadline_observations: [event('pending', '2027-01-25'), event('rejected', '2027-01-25')] })), []);
  assert.deepEqual(codes(snap('2027-01-01')), ['before_receipt']);
  assert.deepEqual(codes(snap('2027-01-20'), { adjustment: '2027-01-06T00:00:00Z', followUp: '2027-01-07T00:00:00Z' }), ['adjustment']);
  assert.deepEqual(codes(snap('2027-01-20'), { adjustment: null, followUp: '2027-01-09T00:00:00Z' }), ['follow_up']);
  const discount = evaluate({ opportunity: row(1), snapshot: snap('2027-01-29'), signals: { adjustment: '2027-01-10T00:00:00Z', followUp: null }, signalsReady: true, config, now });
  assert.equal(discount.level, 'scheduled');
});

const adjustment = (patch: Partial<Adjustment> = {}): Adjustment => ({ opportunity_id: 'id-001', revision: 1, level: 'attention', reason: 'Visita coordinada', computed_level: 'scheduled', computed_reason: '', config_version: 'fixture-1', context: contextFor(row(1), snap('2027-01-29'), undefined, true), actor_name: 'Persona ficticia', created_at: '2027-01-11T12:00:00Z', ...patch });
const adjusted = (s: Snapshot, a = adjustment(), o = row(1), at = now) => evaluate({ opportunity: o, snapshot: s, adjustment: a, signalsReady: true, config, now: at });

test('a manual level is kept when data or time change, and asks for a review', () => {
  const same = adjusted(snap('2027-01-29'));
  assert.deepEqual([same.level, same.manual, same.review, same.computed.level], ['attention', true, false, 'scheduled']);
  const moved = adjusted(snap('2027-01-05'));
  assert.deepEqual([moved.level, moved.review, moved.computed.level], ['attention', true, 'overdue']);
  // Only the passing of time.
  assert.equal(adjusted(snap('2027-01-29'), adjustment(), row(1), new Date('2027-01-28T15:00:00Z')).review, true);
  assert.equal(adjusted(snap('2027-01-29'), adjustment(), row(1, { commercial_client_id: 'c' })).review, true);
  // Back to the calculation, and closed requests leave the queue.
  assert.deepEqual([adjusted(snap('2027-01-29'), adjustment({ level: null })).level, adjusted(snap('2027-01-29'), adjustment({ level: null })).manual], ['scheduled', false]);
  assert.equal(adjusted(snap('2027-01-29'), adjustment(), row(1, { status: 'quoted' })).level, 'closed');
  // Messages that could not be read are not a change.
  const unread = evaluate({ opportunity: row(1), snapshot: snap('2027-01-29'), adjustment: adjustment({ context: { ...adjustment().context, signal: '2027-01-02' } }), signalsReady: false, config, now });
  assert.equal(unread.review, false);
});

test('total stable order, applied before pagination', () => {
  const rows: Opportunity[] = [], evaluations = new Map<string, Evaluation>();
  const dates = ['2027-01-05', null, '2027-01-12', '2027-02-20', '2027-01-12'];
  for (let i = 0; i < 37; i++) {
    const o = row(i, { received_at: i % 7 === 0 ? null : '2027-01-0' + (1 + (i % 3)) + 'T15:00:00Z', status: i === 36 ? 'quoted' : 'new' });
    rows.push(o);
    evaluations.set(o.id, evaluate({ opportunity: o, snapshot: snap(dates[i % 5]), signalsReady: true, config, now }));
  }
  const ids = (list: Opportunity[]) => list.map((o) => o.id);
  const sorted = sortByPriority(rows, evaluations, config);
  assert.deepEqual(ids(sortByPriority([...rows].reverse(), evaluations, config)), ids(sorted));
  assert.deepEqual([...new Set(sorted.map((o) => evaluations.get(o.id)!.level))], ['attention', 'overdue', 'missing', 'scheduled', 'closed']);
  const pages = [1, 2, 3].flatMap((p) => ids(paginate(sorted, p, 15).rows));
  assert.deepEqual(pages, ids(sorted));
  assert.equal(new Set(pages).size, 37);
  // Same level and deadline: oldest first, unknown receipt last; the order of levels is configuration.
  const tied = [row(1, { received_at: null }), row(2, { received_at: '2027-01-05T00:00:00Z' }), row(3, { received_at: '2027-01-02T00:00:00Z' }), row(4, { received_at: '2027-01-02T00:00:00Z' })];
  const tiedEval = new Map(tied.map((o) => [o.id, evaluate({ opportunity: o, signalsReady: true, config, now })]));
  assert.deepEqual(ids(sortByPriority(tied, tiedEval, config)), ['id-003', 'id-004', 'id-002', 'id-001']);
  assert.deepEqual(ids(sortByPriority(tied, tiedEval, { ...config, tieBreak: 'newest' })), ['id-002', 'id-003', 'id-004', 'id-001']);
  const overdueFirst = sortByPriority(rows, evaluations, { ...config, order: ['overdue', 'attention', 'missing', 'scheduled'] });
  assert.equal(evaluations.get(overdueFirst[0].id)!.level, 'overdue');
  // Date without time goes after the same date with time.
  const sameDay = [row(1), row(2)];
  const sameDayEval = new Map([[sameDay[0].id, evaluate({ opportunity: sameDay[0], snapshot: snap('2027-01-12'), signalsReady: true, config, now })], [sameDay[1].id, evaluate({ opportunity: sameDay[1], snapshot: snap('2027-01-12', { deadline_time: '23:59' }), signalsReady: true, config, now })]]);
  assert.deepEqual(ids(sortByPriority(sameDay, sameDayEval, config)), ['id-002', 'id-001']);
});

test('criticality orders only requests without a deadline', () => {
  const rows = [row(1), row(2), row(3), row(4)];
  const rank = (criticality: 'critical' | 'low' | null) => adjustment({ level: null, criticality });
  const evals = new Map(rows.map((o, i) => [o.id, evaluate({ opportunity: o, snapshot: i === 3 ? snap('2027-02-20') : undefined, adjustment: [rank(null), rank('low'), rank('critical'), rank('critical')][i], signalsReady: true, config, now })]));
  assert.deepEqual(sortByPriority(rows, evals, config).map((o) => o.id), ['id-003', 'id-002', 'id-001', 'id-004']);
  assert.deepEqual([evals.get('id-003')!.level, evals.get('id-003')!.manual, evals.get('id-003')!.review], ['missing', false, false]);
  assert.equal(evals.get('id-004')!.criticality, null);
});

const confirmation = (patch: Partial<Readjustment> = {}): Readjustment => ({ opportunity_id: 'id-001', revision: 1, action: 'confirmed', reason: 'Correo ficticio del lunes', actor_name: 'Persona ficticia', created_at: '2027-01-11T12:00:00Z', ...patch });

test('a detected readjustment is only announced until a person confirms it', () => {
  const input = { opportunity: row(1), snapshot: snap('2027-01-29'), signals: { adjustment: '2027-01-10T00:00:00Z', followUp: null }, signalsReady: true, config, now };
  const possible = evaluate(input);
  assert.deepEqual([possible.level, possible.readjustment, possible.warnings[0].text], ['scheduled', false, 'Posible reajuste (detectado en el correo, sin confirmar)']);
  assert.ok(matchesPriority(possible, 'possible'));
  const confirmed = evaluate({ ...input, readjustment: confirmation() });
  assert.deepEqual([confirmed.level, confirmed.readjustment, confirmed.warnings.length, confirmed.computed.level], ['attention', true, 0, 'scheduled']);
  assert.match(confirmed.reason, /Reajuste confirmado: Correo ficticio/);
  // Reverted: back to the calculation, and the same message does not ask again. A later one does.
  const reverted = evaluate({ ...input, readjustment: confirmation({ action: 'reverted' }) });
  assert.deepEqual([reverted.level, reverted.warnings.length], ['scheduled', 0]);
  assert.equal(evaluate({ ...input, signals: { adjustment: '2027-01-12T00:00:00Z', followUp: null }, readjustment: confirmation({ action: 'reverted' }) }).warnings.length, 1);
  // A later manual level wins; sent requests keep announcing but are not raised.
  assert.equal(evaluate({ ...input, readjustment: confirmation(), adjustment: adjustment({ level: 'scheduled', created_at: '2027-01-11T13:00:00Z' }) }).level, 'scheduled');
  const sent = evaluate({ ...input, opportunity: row(1, { status: 'quoted' }) });
  assert.deepEqual([sent.level, sent.warnings.map((w) => w.code)], ['closed', ['adjustment']]);
  // Overdue and undated requests stay findable after being raised.
  assert.ok(matchesPriority(evaluate({ ...input, snapshot: snap('2027-01-05'), readjustment: confirmation() }), 'overdue'));
  assert.ok(matchesPriority(evaluate({ ...input, snapshot: undefined, readjustment: confirmation() }), 'missing'));
});

test('without a number of days nothing is "soon" by date, and the nearest deadline goes first', () => {
  const open: PriorityConfig = { ...config, attentionDays: null, dayKind: null, deadlineMeaning: null };
  assert.deepEqual(parsePriorityConfig(JSON.stringify(open)), open);
  const rows = [row(1), row(2), row(3)];
  const dates = ['2027-02-20', '2027-01-12', '2027-01-20'];
  const evals = new Map(rows.map((o, i) => [o.id, evaluate({ opportunity: o, snapshot: snap(dates[i]), signalsReady: true, config: open, now })]));
  assert.deepEqual([...evals.values()].map((e) => e.level), ['scheduled', 'scheduled', 'scheduled']);
  assert.match(evals.get('id-002')!.reason, /^Plazo: 12\/01\/2027 \(falta 1 día\)/);
  assert.deepEqual(sortByPriority(rows, evals, open).map((o) => o.id), ['id-002', 'id-003', 'id-001']);
  // A confirmed readjustment goes to the top, even without a date.
  evals.set('id-001', evaluate({ opportunity: rows[0], readjustment: confirmation(), signalsReady: true, config: open, now }));
  assert.equal(sortByPriority(rows, evals, open)[0].id, 'id-001');
});

test('filters, and old requests without any review', () => {
  const old = evaluate({ opportunity: row(1, { source_system: 'manual', received_at: null }), signalsReady: false, config, now });
  assert.deepEqual([old.level, old.warnings.length], ['missing', 0]);
  assert.ok(matchesPriority(old, 'all') && matchesPriority(old, 'missing') && !matchesPriority(old, 'manual'));
  assert.ok(!matchesPriority(undefined, 'missing') && matchesPriority(undefined, 'all'));
});

test('the reason says "Vence hoy" only on the day itself and shows DD/MM/AAAA', () => {
  const reason = (date: string, c = config, at = now) => computeLevel(row(1), snap(date), c, at).reason;
  assert.match(reason('2027-01-11'), /: 11\/01\/2027 · Vence hoy$/);
  // A weekend deadline seen on Friday has no business days left, but it is not due today.
  const business: PriorityConfig = { ...config, dayKind: 'business' };
  assert.match(reason('2027-01-16', business, new Date('2027-01-15T15:00:00Z')), /: 16\/01\/2027 \(sin días hábiles restantes\)$/);
});
