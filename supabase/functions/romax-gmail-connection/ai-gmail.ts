// GMAIL-IA-01E-FIX: read-only Gmail access for the worker. GET only, bounded responses,
// no attachments downloaded, links never followed, nothing logged.
import { extractMessageText } from "./preview.ts";
import type { SourceMessage } from "./ai-engine.ts";
import { verifySender } from "./ai-sender-auth.ts";

export class GmailError extends Error {
  constructor(readonly status: number) {
    super("Gmail request failed");
  }
}
export type MessageRef = { message_id: string; thread_id: string };
export type HistoryPage = { messages: MessageRef[]; next: string | null; historyId: string };

const ROOT = "https://gmail.googleapis.com/gmail/v1/users/me/";
const MAX_JSON_BYTES = 2 * 1024 * 1024;
const MAX_THREAD_MESSAGES = 12;
const SKIPPED_LABELS = ["DRAFT", "TRASH", "CHAT"];
const validId = (id: unknown): id is string => typeof id === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(id);
const validHistory = (id: unknown): id is string => typeof id === "string" && /^[0-9]{1,20}$/.test(id);
const nextToken = (v: unknown) => typeof v === "string" && v.length > 0 && v.length <= 4096 ? v : null;

type RawMessage = {
  id?: string; threadId?: string; internalDate?: string; labelIds?: string[];
  payload?: Parameters<typeof extractMessageText>[0] & { headers?: { name: string; value: string }[] };
};

type Part = { filename?: string; mimeType?: string; parts?: Part[] };
/** Files a person would have to open. Images (signatures, photos) are not counted; nothing is downloaded. */
export function countDocuments(payload: Part | undefined): number {
  if (!payload) return 0;
  const own = payload.filename && !/^image\//i.test(payload.mimeType ?? "") ? 1 : 0;
  return own + (payload.parts ?? []).reduce((n, p) => n + countDocuments(p), 0);
}

export function createGmailReader(request: typeof fetch, accessToken: string) {
  async function get(path: string, query: Record<string, string | string[]>) {
    const url = new URL(ROOT + path);
    for (const [key, value] of Object.entries(query)) {
      for (const item of [value].flat()) url.searchParams.append(key, item);
    }
    const response = await request(url, {
      method: "GET", headers: { Authorization: "Bearer " + accessToken }, redirect: "error",
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new GmailError(response.status);
    }
    const reader = response.body?.getReader();
    if (!reader) throw new GmailError(502);
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_JSON_BYTES) {
        await reader.cancel();
        throw new GmailError(413);
      }
      chunks.push(value);
    }
    return JSON.parse(await new Blob(chunks as BlobPart[]).text());
  }

  const refs = (items: { id?: unknown; threadId?: unknown; labelIds?: string[] }[]): MessageRef[] => {
    const unique = new Map<string, MessageRef>();
    for (const m of items) {
      if (m.labelIds?.some((l) => SKIPPED_LABELS.includes(l))) continue;
      if (!validId(m.id) || !validId(m.threadId)) throw new GmailError(502);
      unique.set(m.id, { message_id: m.id, thread_id: m.threadId });
    }
    return [...unique.values()];
  };

  return {
    async profile(): Promise<{ email: string; historyId: string }> {
      const data = await get("profile", {});
      if (typeof data.emailAddress !== "string" || !validHistory(data.historyId)) throw new GmailError(502);
      return { email: data.emailAddress.trim().toLowerCase(), historyId: data.historyId };
    },
    /** Throws GmailError(404) when Gmail no longer keeps startHistoryId. */
    async history(startHistoryId: string, pageToken: string | null): Promise<HistoryPage> {
      const data = await get("history", {
        startHistoryId, historyTypes: "messageAdded", maxResults: "100",
        ...(pageToken ? { pageToken } : {}),
      });
      if (!validHistory(data.historyId)) throw new GmailError(502);
      const added = (data.history ?? []).flatMap((h: { messagesAdded?: { message: RawMessage }[] }) =>
        (h.messagesAdded ?? []).map((a) => a.message)
      );
      return { messages: refs(added), next: nextToken(data.nextPageToken), historyId: data.historyId };
    },
    async messagesAfter(after: Date, pageToken: string | null): Promise<{ messages: MessageRef[]; next: string | null }> {
      const data = await get("messages", {
        q: `after:${Math.floor(after.getTime() / 1000)} -in:drafts -in:trash`,
        includeSpamTrash: "false", maxResults: "100", ...(pageToken ? { pageToken } : {}),
      });
      return { messages: refs(data.messages ?? []), next: nextToken(data.nextPageToken) };
    },
    /** Conversation ids in a closed date range, for evaluation sampling. */
    async threadIds(after: Date, before: Date, pageToken: string | null): Promise<{ ids: string[]; next: string | null }> {
      const data = await get("threads", {
        q: `after:${Math.floor(after.getTime() / 1000)} before:${Math.floor(before.getTime() / 1000)} -in:drafts -in:trash -in:spam -in:chats`,
        maxResults: "500", ...(pageToken ? { pageToken } : {}),
      });
      const ids = (data.threads ?? []).map((t: { id?: unknown }) => t.id).filter(validId);
      return { ids, next: nextToken(data.nextPageToken) };
    },
    /** Every readable message of a conversation, oldest first, as ids and labels only. */
    async threadOutline(threadId: string): Promise<{ id: string; labels: string[]; receivedAt: number }[]> {
      if (!validId(threadId)) throw new GmailError(400);
      const data = await get("threads/" + encodeURIComponent(threadId), { format: "minimal" });
      if (data.id !== threadId || !Array.isArray(data.messages)) throw new GmailError(502);
      return (data.messages as RawMessage[])
        .filter((m) => validId(m.id) && !m.labelIds?.some((l) => SKIPPED_LABELS.includes(l)))
        .map((m) => ({ id: m.id!, labels: m.labelIds ?? [], receivedAt: Number(m.internalDate) }))
        .sort((a, b) => a.receivedAt - b.receivedAt);
    },
    /** The target message and what preceded it. `complete` is false whenever anything was cut. */
    async thread(threadId: string, targetId: string, maxChars: number): Promise<{ messages: SourceMessage[]; complete: boolean }> {
      if (!validId(threadId) || !validId(targetId)) throw new GmailError(400);
      const data = await get("threads/" + encodeURIComponent(threadId), { format: "full" });
      if (data.id !== threadId || !Array.isArray(data.messages)) throw new GmailError(502);
      const all = (data.messages as RawMessage[]).filter((m) => validId(m.id))
        .sort((a, b) => Number(a.internalDate) - Number(b.internalDate));
      const position = all.findIndex((m) => m.id === targetId);
      if (position < 0) return { messages: [], complete: false };
      const earlier = all.slice(0, position).filter((m) => !m.labelIds?.some((l) => SKIPPED_LABELS.includes(l)));
      let complete = earlier.length < MAX_THREAD_MESSAGES;
      // Newest first, so the character budget always covers the message being decided.
      const selected = [all[position], ...earlier.slice(-(MAX_THREAD_MESSAGES - 1)).reverse()];
      let remaining = maxChars;
      const messages: SourceMessage[] = [];
      for (const m of selected) {
        const header = (name: string) =>
          (m.payload?.headers?.find((h) => h.name.toLowerCase() === name)?.value ?? "")
            .replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, 500).trim();
        const { text, limited } = extractMessageText(m.payload);
        let body = text.slice(0, Math.max(0, remaining));
        remaining -= body.length;
        // A cut through an address or a number would leave a piece the masking cannot recognise.
        if (body.length < text.length) body = body.replace(/\S*$/, "");
        if (limited || body.length < text.length) complete = false;
        messages.unshift({
          id: m.id!, from: header("from"), subject: header("subject"), body,
          receivedAt: new Date(Number(m.internalDate)).toISOString(),
          labels: m.labelIds ?? [], listUnsubscribe: header("list-unsubscribe") !== "",
          // From the untouched headers: order and full length matter.
          senderAuth: verifySender(m.payload?.headers ?? [], m.labelIds ?? []), payload: m.payload,
          documents: countDocuments(m.payload as Part | undefined),
        });
      }
      return { messages, complete };
    },
  };
}
export type GmailReader = ReturnType<typeof createGmailReader>;
