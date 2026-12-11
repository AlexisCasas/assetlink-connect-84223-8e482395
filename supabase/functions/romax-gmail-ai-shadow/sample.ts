// Reproducible evaluation sample: the same seed over the same mail gives the same items.
// One message per conversation; the database refuses a conversation or text already sampled,
// so the pilot and the evaluation never share one.
import type { GmailReader } from "../romax-gmail-connection/ai-gmail.ts";
import { currentText, hasRequestCue, senderAddress, type SourceMessage } from "../romax-gmail-connection/ai-engine.ts";
import { classifyThread, type Category } from "../romax-gmail-connection/preview.ts";

export type Stratum = "likely_request" | "commercial_other" | "non_commercial" | "hard";
export type Quotas = Record<Stratum, number>;
export const STRATA: Stratum[] = ["likely_request", "commercial_other", "non_commercial", "hard"];
export const QUOTAS: Record<"pilot" | "evaluation", Quotas> = {
  pilot: { likely_request: 10, commercial_other: 6, non_commercial: 10, hard: 4 },
  evaluation: { likely_request: 100, commercial_other: 60, non_commercial: 100, hard: 40 },
};
export type SampledItem = { message_id: string; thread_id: string; fingerprint: string; stratum: Stratum; received_at: string };

const MAX_POOL_PAGES = 20;
const MAX_CHARS = 24000;
export class PoolTooLarge extends Error {}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Pseudo-random order fixed by the seed, independent of the order Gmail returns. */
export async function orderPool(seed: string, ids: string[]): Promise<{ ordered: string[]; hash: string }> {
  const unique = [...new Set(ids)].sort();
  const keyed = await Promise.all(unique.map(async (id) => [await sha256Hex(seed + ":" + id), id] as const));
  keyed.sort((a, b) => (a[0] < b[0] ? -1 : 1));
  return { ordered: keyed.map(([, id]) => id), hash: await sha256Hex(unique.join("\n")) };
}

export async function loadPool(gmail: Pick<GmailReader, "threadIds">, from: Date, to: Date): Promise<string[]> {
  const ids: string[] = [];
  let page: string | null = null;
  for (let i = 0; i < MAX_POOL_PAGES; i++) {
    const result: { ids: string[]; next: string | null } = await gmail.threadIds(from, to, page);
    ids.push(...result.ids);
    page = result.next;
    if (!page) return ids;
  }
  throw new PoolTooLarge();
}

/** The rule-based classifier in production today, applied to one message and what preceded it. */
export function rulesCategory(threadId: string, messages: SourceMessage[], targetId: string): Category {
  const target = messages.find((m) => m.id === targetId);
  if (!target) return "other";
  const at = Date.parse(target.receivedAt);
  const candidate = classifyThread({
    id: threadId,
    messages: messages.map((m) => ({
      id: m.id, internalDate: String(Date.parse(m.receivedAt)), labelIds: m.labels, snippet: m.body.slice(0, 500),
      bodyText: m.body, payload: m.payload as { headers?: { name: string; value: string }[] },
    })),
  }, 0, at);
  return candidate?.category ?? "other";
}

/** Preselection only, to make sure rare cases appear. The truth is the human label. */
export function stratumOf(category: Category, target: SourceMessage): Stratum {
  const cue = hasRequestCue(`${target.subject}\n${currentText(target)}`);
  const bulk = target.listUnsubscribe || target.labels.includes("CATEGORY_PROMOTIONS");
  if ((bulk && cue) || category === "review") return "hard";
  if (category === "quote_request") return "likely_request";
  if (category !== "other") return "commercial_other";
  return cue ? "hard" : "non_commercial";
}

export function fingerprint(m: SourceMessage): Promise<string> {
  const flat = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
  const subject = flat(m.subject).replace(/^((re|rv|fw|fwd|reenv)\s*:\s*)+/, "");
  return sha256Hex([senderAddress(m.from), subject, flat(currentText(m)).slice(0, 500)].join("\n"));
}

export async function sampleBatch(input: {
  gmail: Pick<GmailReader, "threadOutline" | "thread">;
  ordered: string[]; seed: string; position: number; from: Date; to: Date;
  quotas: Quotas; have: Quotas; taken: Set<string>; maxThreads: number; deadline: number;
}): Promise<{ items: SampledItem[]; position: number; done: boolean }> {
  const have = { ...input.have };
  const full = () => STRATA.every((s) => have[s] >= (input.quotas[s] ?? 0));
  const items: SampledItem[] = [];
  const seen = new Set<string>();
  let position = input.position, read = 0;
  while (position < input.ordered.length && !full() && read < input.maxThreads && Date.now() < input.deadline) {
    const threadId = input.ordered[position++];
    if (input.taken.has(threadId)) continue;
    read++;
    // Only mail received in the window and not sent by the mailbox itself.
    const inbound = (await input.gmail.threadOutline(threadId)).filter((m) =>
      !m.labels.includes("SENT") && !m.labels.includes("SPAM") &&
      m.receivedAt >= input.from.getTime() && m.receivedAt < input.to.getTime()
    );
    if (!inbound.length) continue;
    // Any message of the conversation may be chosen, so follow-ups get sampled as well as first requests.
    const pick = inbound[parseInt((await sha256Hex(input.seed + ":pick:" + threadId)).slice(0, 8), 16) % inbound.length];
    const { messages } = await input.gmail.thread(threadId, pick.id, MAX_CHARS);
    const target = messages.find((m) => m.id === pick.id);
    if (!target) continue;
    const stratum = stratumOf(rulesCategory(threadId, messages, target.id), target);
    if (have[stratum] >= (input.quotas[stratum] ?? 0)) continue;
    const print = await fingerprint(target);
    if (seen.has(print)) continue;
    seen.add(print);
    have[stratum]++;
    items.push({ message_id: target.id, thread_id: threadId, fingerprint: print, stratum, received_at: target.receivedAt });
  }
  return { items, position, done: full() || position >= input.ordered.length };
}
