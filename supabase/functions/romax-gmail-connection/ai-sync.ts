// GMAIL-IA-01E-FIX: moves new messages into the persistent queue, one page at a time.
// The cursor only advances inside the same transaction that enqueues the page.
import { GmailError, type GmailReader, type MessageRef } from "./ai-gmail.ts";

export type Cursor = {
  version: number; mailbox_email: string; history_id: string; page_token: string | null;
  resync_after: string | null; resync_history_id: string | null; synced_at: string;
};
export type Next = {
  history_id: string; page_token?: string | null; resync_after?: string | null;
  resync_history_id?: string | null; gap?: boolean;
};
export type CursorStore = {
  read(): Promise<Cursor | null>;
  /** False when another run advanced the cursor first. */
  ingest(expected: number | null, messages: MessageRef[], next: Next): Promise<{ applied: boolean; enqueued: number }>;
};
export type SyncResult = {
  enqueued: number; pages: number; bootstrapped: boolean; resynced: boolean; gap: boolean; complete: boolean;
};

const DAY = 86400000;
const MAX_RESYNC_DAYS = 7;

export async function syncMailbox(
  gmail: GmailReader, store: CursorStore, mailbox: string, currentHistoryId: string,
  options: { maxPages: number; now?: () => number },
): Promise<SyncResult> {
  const now = options.now ?? Date.now;
  const result: SyncResult = { enqueued: 0, pages: 0, bootstrapped: false, resynced: false, gap: false, complete: false };
  while (result.pages < options.maxPages) {
    const cursor = await store.read();
    result.pages++;
    // First run: start from now. Historical mail is never imported in bulk.
    if (!cursor || cursor.mailbox_email !== mailbox) {
      const saved = await store.ingest(cursor?.version ?? null, [], { history_id: currentHistoryId });
      result.bootstrapped = saved.applied;
      result.complete = saved.applied;
      return result;
    }
    let messages: MessageRef[], next: Next;
    try {
      if (cursor.resync_after) {
        const page = await gmail.messagesAfter(new Date(cursor.resync_after), cursor.page_token);
        messages = page.messages;
        next = page.next
          ? { history_id: cursor.history_id, page_token: page.next, resync_after: cursor.resync_after, resync_history_id: cursor.resync_history_id }
          : { history_id: cursor.resync_history_id! };
      } else {
        const page = await gmail.history(cursor.history_id, cursor.page_token);
        messages = page.messages;
        next = page.next ? { history_id: cursor.history_id, page_token: page.next } : { history_id: page.historyId };
      }
    } catch (error) {
      if (!(error instanceof GmailError)) throw error;
      if (error.status === 404 && !cursor.resync_after) {
        // Gmail dropped the history: recover by date, bounded, and record any uncovered gap.
        const wanted = Date.parse(cursor.synced_at) - 3600000;
        const oldest = now() - MAX_RESYNC_DAYS * DAY;
        result.resynced = true;
        result.gap = wanted < oldest;
        messages = [];
        next = {
          history_id: cursor.history_id, resync_after: new Date(Math.max(wanted, oldest)).toISOString(),
          resync_history_id: currentHistoryId, gap: result.gap,
        };
      } else if (error.status === 400 && cursor.page_token) {
        // Expired page token: restart the same range. Enqueue is idempotent.
        messages = [];
        next = { history_id: cursor.history_id, resync_after: cursor.resync_after, resync_history_id: cursor.resync_history_id };
      } else throw error;
    }
    const saved = await store.ingest(cursor.version, messages, next);
    if (!saved.applied) return result;
    result.enqueued += saved.enqueued;
    if (!next.page_token && !next.resync_after) {
      result.complete = true;
      return result;
    }
  }
  return result;
}
