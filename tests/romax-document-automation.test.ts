import assert from 'node:assert/strict';
import test from 'node:test';
import { automationLabel, parseAutomation } from '../src/components/provider/romaxAutomation.ts';

const id = 'a0700000-0000-4000-8000-000000000010';
const answer = (changes: Record<string, unknown> = {}, state = 'read') => ({
  available: true, enabled: true, owner: true, since: '2027-01-01T00:00:00Z', alerts: ['worker_down'],
  documents: [{ attachment_id: id, state, sha256: null }], ...changes,
});

test('a valid answer is accepted and unknown alerts are left out', () => {
  const s = parseAutomation(answer({ alerts: ['worker_down', 'something_new'] }));
  assert.deepEqual(s.alerts, ['worker_down']);
  assert.equal(automationLabel(s, id), 'Escaneado y leído · revisa las propuestas');
});

test('malformed answers are refused', () => {
  for (const bad of [null, answer({ enabled: 'yes' }), answer({}, 'invented'),
    answer({ documents: [{ attachment_id: id, state: 'read', sha256: 'abc' }] })]) {
    assert.throws(() => parseAutomation(bad));
  }
});

test('while off, a file never scanned keeps its stored label', () => {
  assert.equal(automationLabel(parseAutomation(answer({ enabled: false }, 'not_admitted')), id), null);
  assert.equal(automationLabel(parseAutomation(answer({ enabled: false }, 'infected')), id), 'Detenido · el antivirus lo bloqueó');
  assert.equal(automationLabel(null, id), null);
});
