// GMAIL-V2-01: one readable state per conversation, derived from the records that already exist.
// Pure: no database, no new stored states.
export type ProcessingStatus =
  | 'error' | 'review' | 'confirmed_ai' | 'confirmed_manual' | 'linked' | 'pending' | 'excluded' | 'dismissed' | 'not_analyzed';

export type ThreadRecords = {
  queue: { thread_id: string; state: string; available_at?: string | null }[];
  alerts: { thread_id: string; status: string }[];
  exclusions: { thread_id: string; recovered_at: string | null }[];
  opportunities: { source_thread_id: string; classification_reason?: string | null }[];
  links: { thread_id: string; action: string }[];
};

export const AI_REASON_PREFIX = 'gmail_ai:';

export function processingStatus(threadId: string, r: ThreadRecords): ProcessingStatus {
  const queue = r.queue.filter((x) => x.thread_id === threadId);
  const alerts = r.alerts.filter((x) => x.thread_id === threadId);
  if (queue.some((x) => x.state === 'dead')) return 'error';
  if (alerts.some((x) => x.status === 'pending')) return 'review';
  // A held message waits for a person: the queue never claims it again on its own.
  if (queue.some((x) => (x.state === 'pending' || x.state === 'retry') && x.available_at === 'infinity')) return 'review';
  const own = r.opportunities.find((x) => x.source_thread_id === threadId);
  if (own) return own.classification_reason?.startsWith(AI_REASON_PREFIX) ? 'confirmed_ai' : 'confirmed_manual';
  if (r.links.some((x) => x.thread_id === threadId && x.action === 'link') || alerts.some((x) => x.status === 'linked')) return 'linked';
  if (queue.some((x) => x.state !== 'done')) return 'pending';
  if (alerts.some((x) => x.status === 'confirmed')) return 'confirmed_manual';
  if (r.exclusions.some((x) => x.thread_id === threadId && !x.recovered_at)) return 'excluded';
  if (alerts.some((x) => x.status === 'dismissed')) return 'dismissed';
  return 'not_analyzed';
}
