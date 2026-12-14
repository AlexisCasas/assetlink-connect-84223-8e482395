import { auditBucket, auditSince } from './history-audit.ts';
import type { Candidate } from './preview.ts';

const equal = (got: unknown, wanted: unknown, label: string) => {
  if (got !== wanted) throw new Error(`${label}: ${String(got)}`);
};
const now = Date.parse('2026-12-14T18:00:00Z');
const c = (category: string, subject = 'Cotización de techo', sender = 'Compras <compras@cliente.example>') =>
  ({ category, subject, sender }) as unknown as Candidate;

Deno.test('the audit window starts at Lima midnight and is bounded', () => {
  equal(auditSince('2026-12-05', now), Date.parse('2026-12-05T05:00:00Z'), 'since');
  equal(auditSince('2026-12-15', now), null, 'future');
  equal(auditSince('2026-10-01', now), null, 'too old');
  equal(auditSince('2026-02-30', now), null, 'impossible date');
  equal(auditSince('05/12/2026', now), null, 'format');
  equal(auditSince(undefined, now), null, 'missing');
});

Deno.test('what is already recorded wins over the rules', () => {
  equal(auditBucket(c('quote_request'), 'confirmed_manual', []), 'existing_request', 'existing');
  equal(auditBucket(c('quote_request'), 'linked', []), 'existing_request', 'linked');
  equal(auditBucket(c('quote_request'), 'review', []), 'already_classified', 'alert');
  equal(auditBucket(c('other'), 'excluded', []), 'already_classified', 'excluded');
  equal(auditBucket(c('quote_request'), 'pending', []), 'pending_classification', 'queued');
});

Deno.test('unrecorded mail is sorted for a person', () => {
  const known = [{ subject: 'RE: Cotización de techo', sender_email: 'compras@cliente.example' }];
  equal(auditBucket(c('quote_request'), 'not_analyzed', []), 'clear_request', 'clear');
  equal(auditBucket(c('quote_request'), 'not_analyzed', known), 'possible_duplicate', 'duplicate');
  equal(auditBucket(c('review'), 'not_analyzed', []), 'ambiguous', 'ambiguous');
  equal(auditBucket(c('follow_up'), 'not_analyzed', known), 'follow_up', 'follow-up');
  equal(auditBucket(c('adjustment'), 'not_analyzed', []), 'follow_up', 'adjustment');
  equal(auditBucket(c('operational'), 'not_analyzed', []), 'answered_or_operational', 'operational');
  equal(auditBucket(c('quoted'), 'not_analyzed', known), 'answered_or_operational', 'quoted');
  equal(auditBucket(c('other'), 'not_analyzed', []), 'not_commercial', 'other');
});
