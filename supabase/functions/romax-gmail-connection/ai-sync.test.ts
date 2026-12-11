// Synthetic data only. No network.
import { createGmailReader, GmailError } from "./ai-gmail.ts";
import { type Cursor, type Next, syncMailbox } from "./ai-sync.ts";

function equal(actual: unknown, expected: unknown, label: string) {
  const a = JSON.stringify(actual), e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${label}: expected ${e}, got ${a}`);
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const b64 = (s: string) => btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const NOW = Date.parse("2026-01-20T00:00:00Z");

function memoryStore(initial: Cursor | null) {
  let cursor = initial;
  const saved: { messages: string[]; next: Next }[] = [];
  return {
    saved,
    current: () => cursor,
    read: () => Promise.resolve(cursor ? { ...cursor } : null),
    ingest(expected: number | null, messages: { message_id: string }[], next: Next) {
      if ((cursor?.version ?? null) !== expected) return Promise.resolve({ applied: false, enqueued: 0 });
      saved.push({ messages: messages.map((m) => m.message_id), next });
      cursor = {
        version: (cursor?.version ?? 0) + 1, mailbox_email: "box@example.test", history_id: next.history_id,
        page_token: next.page_token ?? null, resync_after: next.resync_after ?? null,
        resync_history_id: next.resync_history_id ?? null,
        synced_at: cursor?.synced_at ?? new Date(NOW).toISOString(),
      };
      return Promise.resolve({ applied: true, enqueued: messages.length });
    },
  };
}
const cursor = (patch: Partial<Cursor> = {}): Cursor => ({
  version: 1, mailbox_email: "box@example.test", history_id: "100", page_token: null,
  resync_after: null, resync_history_id: null, synced_at: new Date(NOW - 3600000).toISOString(), ...patch,
});
const reader = (route: (url: URL) => Response) =>
  createGmailReader(((input: URL) => Promise.resolve(route(new URL(input)))) as unknown as typeof fetch, "synthetic");
const run = (gmail: ReturnType<typeof reader>, store: ReturnType<typeof memoryStore>, maxPages = 5) =>
  syncMailbox(gmail, store, "box@example.test", "500", { maxPages, now: () => NOW });

Deno.test("first run starts from the present and imports nothing", async () => {
  const store = memoryStore(null);
  const result = await run(reader(() => json({}, 500)), store);
  equal([result.bootstrapped, result.enqueued, store.current()?.history_id], [true, 0, "500"], "bootstrap");
});

Deno.test("pages are saved one by one and an interruption resumes at the failed page", async () => {
  let fail = true;
  const gmail = reader((url) => {
    if (!url.searchParams.get("pageToken")) {
      return json({ historyId: "200", nextPageToken: "p2", history: [{ messagesAdded: [
        { message: { id: "a", threadId: "ta", labelIds: ["INBOX"] } },
        { message: { id: "d", threadId: "td", labelIds: ["DRAFT"] } },
      ] }] });
    }
    if (fail) return json({}, 503);
    return json({ historyId: "200", history: [{ messagesAdded: [{ message: { id: "b", threadId: "tb" } }] }] });
  });
  const store = memoryStore(cursor());
  let error: unknown;
  await run(gmail, store).catch((e) => error = e);
  equal(error instanceof GmailError, true, "surfaces the failure");
  equal([store.current()?.history_id, store.current()?.page_token], ["100", "p2"], "cursor stops at the failed page");
  fail = false;
  const result = await run(gmail, store);
  equal(result.complete, true, "completes");
  equal(store.saved.map((s) => s.messages), [["a"], ["b"]], "drafts skipped, nothing repeated or lost");
  equal([store.current()?.history_id, store.current()?.page_token], ["200", null], "advances at the end");
});

Deno.test("expired history recovers by date and then follows history again", async () => {
  const gmail = reader((url) =>
    url.pathname.endsWith("/history") ? json({}, 404) : json({ messages: [{ id: "r", threadId: "tr" }] })
  );
  const store = memoryStore(cursor());
  const result = await run(gmail, store);
  equal([result.resynced, result.gap, result.complete, result.enqueued], [true, false, true, 1], "resync");
  equal(store.current()?.history_id, "500", "resumes from the id captured before listing");
});

Deno.test("an outage longer than the recovery window is reported as a gap", async () => {
  const gmail = reader((url) => url.pathname.endsWith("/history") ? json({}, 404) : json({}));
  const store = memoryStore(cursor({ synced_at: new Date(NOW - 30 * 86400000).toISOString() }));
  const result = await run(gmail, store);
  equal(result.gap, true, "gap");
  equal(store.saved[0].next.resync_after, new Date(NOW - 7 * 86400000).toISOString(), "bounded window");
});

Deno.test("an expired page token restarts the range", async () => {
  const gmail = reader((url) => url.searchParams.get("pageToken") ? json({}, 400) : json({ historyId: "200" }));
  const store = memoryStore(cursor({ page_token: "old" }));
  equal((await run(gmail, store)).complete, true, "recovers");
});

Deno.test("a run that loses the cursor race stops", async () => {
  const store = memoryStore(cursor());
  store.ingest = () => Promise.resolve({ applied: false, enqueued: 0 });
  const result = await run(reader(() => json({ historyId: "200" })), store);
  equal([result.complete, result.pages], [false, 1], "stops");
});

Deno.test("thread loading is bounded, ordered and flags anything it cut", async () => {
  const message = (id: string, at: number, text: string) => ({
    id, threadId: "t", internalDate: String(at), labelIds: ["INBOX"],
    payload: { mimeType: "text/plain", headers: [{ name: "From", value: "a@corp.example" }, { name: "Subject", value: "S" }], body: { data: b64(text) } },
  });
  const gmail = reader(() => json({ id: "t", messages: [message("later", 3, "after"), message("first", 1, "x".repeat(50)), message("target", 2, "target text")] }));
  const whole = await gmail.thread("t", "target", 1000);
  equal(whole.messages.map((m) => m.id), ["first", "target"], "nothing after the target");
  equal(whole.complete, true, "complete");
  const cut = await gmail.thread("t", "target", 15);
  equal(cut.messages.find((m) => m.id === "target")?.body, "target text", "target keeps priority");
  equal(cut.complete, false, "truncation is declared");
  equal((await gmail.thread("t", "missing", 100)).messages, [], "deleted message");
});
