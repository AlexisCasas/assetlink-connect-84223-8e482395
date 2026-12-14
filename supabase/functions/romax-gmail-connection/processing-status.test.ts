import { processingStatus, type ThreadRecords } from './processing-status.ts';

const empty: ThreadRecords = { queue: [], alerts: [], exclusions: [], opportunities: [], links: [] };
const expect = (records: Partial<ThreadRecords>, wanted: string) => {
  const got = processingStatus('t', { ...empty, ...records });
  if (got !== wanted) throw new Error(`expected ${wanted}, got ${got}`);
};

Deno.test('one readable state per conversation', () => {
  expect({}, 'not_analyzed');
  expect({ queue: [{ thread_id: 't', state: 'pending' }] }, 'pending');
  expect({ queue: [{ thread_id: 't', state: 'retry', available_at: 'infinity' }] }, 'review');
  expect({ queue: [{ thread_id: 't', state: 'dead' }], alerts: [{ thread_id: 't', status: 'pending' }] }, 'error');
  expect({ alerts: [{ thread_id: 't', status: 'pending' }], opportunities: [{ source_thread_id: 't' }] }, 'review');
  expect({ opportunities: [{ source_thread_id: 't', classification_reason: 'gmail_ai:verified_new_request' }] }, 'confirmed_ai');
  expect({ opportunities: [{ source_thread_id: 't', classification_reason: 'human_alert_resolution' }] }, 'confirmed_manual');
  expect({ links: [{ thread_id: 't', action: 'link' }] }, 'linked');
  expect({ exclusions: [{ thread_id: 't', recovered_at: null }] }, 'excluded');
  expect({ exclusions: [{ thread_id: 't', recovered_at: '2026-01-01' }], alerts: [{ thread_id: 't', status: 'dismissed' }] }, 'dismissed');
  expect({ queue: [{ thread_id: 'other', state: 'dead' }] }, 'not_analyzed');
});
