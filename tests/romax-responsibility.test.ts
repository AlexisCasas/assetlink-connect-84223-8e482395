// ROMAX-RESP-01A. Synthetic data only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { expiredUnquoted, hasReason, matchesResponsibility, type Responsibility } from '../src/components/provider/romaxResponsibility.ts';

const row = (patch: object = {}) => ({ id: 'a', status: 'new', ...patch }) as never;
const snap = (date: string | null, time: string | null = null) => ({ deadline_date: date, deadline_time: time }) as never;
// 2027-01-11 23:30 in Lima is already the 12th in UTC.
const now = new Date('2027-01-12T04:30:00Z');

test('expiry follows the Lima day and hour, and quoted requests are left out', () => {
  assert.equal(expiredUnquoted(row(), snap('2027-01-11'), now), false);
  assert.equal(expiredUnquoted(row(), snap('2027-01-10'), now), true);
  assert.equal(expiredUnquoted(row(), snap('2027-01-11', '23:00'), now), true);
  assert.equal(expiredUnquoted(row(), snap(null), now), false);
  assert.equal(expiredUnquoted(row({ status: 'quoted' }), snap('2027-01-10'), now), false);
  assert.equal(expiredUnquoted(row({ status: 'discarded' }), snap('2027-01-10'), now), true);
});

test('a reason belongs to the deadline it was recorded for', () => {
  const record = { action: 'recorded', deadline_date: '2027-01-10' } as never;
  assert.equal(hasReason(record, snap('2027-01-10')), true);
  assert.equal(hasReason(record, snap('2027-01-20')), false);
  assert.equal(hasReason({ action: 'cleared', deadline_date: null } as never, snap('2027-01-10')), false);
});

test('filters by responsible and by missing reason, and ignores what could not be read', () => {
  const data: Responsibility = { candidates: [], assignments: new Map([['a', { member_id: 'm1' } as never]]), notQuoted: new Map() };
  const match = (responsible: string, reason: 'all' | 'missing' | 'recorded', d = data) => matchesResponsibility(row(), snap('2027-01-10'), d, { responsible, reason }, now);
  assert.deepEqual([match('m1', 'all'), match('m2', 'all'), match('none', 'all'), match('all', 'missing'), match('all', 'recorded')], [true, false, false, true, false]);
  assert.equal(match('none', 'recorded', { candidates: null, assignments: null, notQuoted: null }), true);
});

test('discarded requests never enter the unquoted filters; quoted ones neither; open states do', () => {
  const past = snap('2027-01-10'), record = { action: 'recorded', deadline_date: '2027-01-10' } as never;
  const listed = (status: string, reason: 'missing' | 'recorded', explained: boolean) => matchesResponsibility(
    row({ status }), past, { candidates: [], assignments: new Map(), notQuoted: new Map(explained ? [['a', record]] : []) }, { responsible: 'all', reason }, now);
  for (const status of ['new', 'reviewing', 'ready_for_analysis', 'in_analysis']) {
    assert.deepEqual([listed(status, 'missing', false), listed(status, 'recorded', true), listed(status, 'missing', true), listed(status, 'recorded', false)], [true, true, false, false], status);
  }
  for (const status of ['discarded', 'quoted']) {
    for (const explained of [false, true]) assert.deepEqual([listed(status, 'missing', explained), listed(status, 'recorded', explained)], [false, false], status);
  }
});
