// ACT-04B: read-only review of mail received before the preview window. No AI call, no write,
// no cursor change. The category comes from the same fixed rules as the preview: it is a first
// reading for a person, not a decision.
import type { Candidate } from './preview.ts';
import type { ProcessingStatus } from './processing-status.ts';

export const MAX_AUDIT_DAYS = 45;
const DAY = 86400000;
export type AuditBucket =
  | 'existing_request' | 'already_classified' | 'pending_classification'
  | 'possible_duplicate' | 'clear_request' | 'follow_up' | 'ambiguous'
  | 'answered_or_operational' | 'not_commercial';

/** Start of the given Lima day, or null when the date is malformed, in the future or too old. */
export function auditSince(value: unknown, now: number): number | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const from = Date.parse(value + 'T00:00:00-05:00');
  if (!Number.isFinite(from) || new Date(from).toISOString().slice(0, 10) !== value) return null;
  return from <= now && now - from <= MAX_AUDIT_DAYS * DAY ? from : null;
}

const subjectKey = (value: string) => value.replace(/^\s*((re|rv|fw|fwd|reenv)\s*:\s*)+/i, '').trim().toLowerCase();
const addressOf = (value: string) => (/<([^<>]+)>\s*$/.exec(value)?.[1] ?? value).trim().toLowerCase();
export type KnownRequest = { subject: string | null; sender_email: string | null };

export function auditBucket(candidate: Candidate, processing: ProcessingStatus, known: KnownRequest[]): AuditBucket {
  if (processing === 'confirmed_ai' || processing === 'confirmed_manual' || processing === 'linked') return 'existing_request';
  if (processing === 'pending') return 'pending_classification';
  if (processing !== 'not_analyzed') return 'already_classified';
  if (candidate.category === 'follow_up' || candidate.category === 'adjustment') return 'follow_up';
  // Already quoted or being coordinated is still commercial mail that nobody recorded.
  if (candidate.category === 'quoted' || candidate.category === 'operational') return 'answered_or_operational';
  if (candidate.category !== 'quote_request' && candidate.category !== 'review') return 'not_commercial';
  const subject = subjectKey(candidate.subject), sender = addressOf(candidate.sender);
  if (known.some((k) => k.subject && subjectKey(k.subject) === subject && addressOf(k.sender_email ?? '') === sender)) {
    return 'possible_duplicate';
  }
  return candidate.category === 'quote_request' ? 'clear_request' : 'ambiguous';
}
