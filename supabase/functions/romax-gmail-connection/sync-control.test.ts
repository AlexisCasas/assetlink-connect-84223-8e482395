import { intervalMinutes, nextRun, syncNow, syncStatus } from './sync-control.ts';

const equal = (got: unknown, wanted: unknown, label: string) => {
  if (JSON.stringify(got) !== JSON.stringify(wanted)) throw new Error(`${label}: ${JSON.stringify(got)}`);
};
const env = (values: Record<string, string>) => (name: string) => values[name] ?? '';
const configured = env({ SUPABASE_URL: 'https://synthetic.example/', ROMAX_GMAIL_AI_WORKER_SECRET: 's'.repeat(32) });

Deno.test('the schedule drives the next run', () => {
  equal(intervalMinutes('*/30 * * * *'), 30, 'thirty');
  equal(intervalMinutes('*/5 * * * *'), 5, 'five');
  equal(intervalMinutes('0 3 * * *'), null, 'other');
  equal(nextRun(30, Date.parse('2026-12-14T17:29:59Z')), '2026-12-14T17:30:00.000Z', 'half');
  equal(nextRun(30, Date.parse('2026-12-14T17:30:10Z')), '2026-12-14T18:00:00.000Z', 'hour');
  equal(nextRun(null, 0), null, 'unknown');
});

Deno.test('manual synchronization calls the worker once with its secret and no Origin', async () => {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const answer = (body: unknown) => ((url: string, init: RequestInit) => {
    calls.push({ url, headers: init.headers as Record<string, string> });
    return Promise.resolve(new Response(JSON.stringify(body)));
  }) as unknown as typeof fetch;
  equal(await syncNow(answer({ sync: { enqueued: 3 }, jobs: { applied: 2, retry: 1 } }), configured),
    { result: 'done', enqueued: 3, processed: 3 }, 'done');
  equal(calls[0].url, 'https://synthetic.example/functions/v1/romax-gmail-ai-worker', 'url');
  equal(Object.keys(calls[0].headers).includes('Origin'), false, 'origin');
  equal(await syncNow(answer({ skipped: 'already_running' }), configured), { result: 'already_running' }, 'running');
  equal(await syncNow(answer({ skipped: 'disabled' }), configured), { result: 'disabled' }, 'disabled');
  equal(await syncNow(answer({}), env({})), { result: 'unavailable' }, 'unconfigured');
  equal(calls.length, 3, 'no call without configuration');
});

Deno.test('late and running are reported from the recorded runs', async () => {
  const now = Date.parse('2026-12-14T18:00:00Z');
  const fake = (last: unknown, ok: string | null, schedule: string | null) => {
    let runs = 0;
    return {
      rpc: () => Promise.resolve({ data: schedule, error: schedule === null ? { message: 'missing' } : null }),
      from: (table: string) => {
        const result = table === 'romax_gmail_ai_settings' ? { data: { sync_enabled: true }, error: null }
          : table === 'romax_gmail_ai_queue' ? { count: 2, error: null }
          : { data: runs++ === 0 ? [last] : ok ? [{ finished_at: ok }] : [], error: null };
        const chain: unknown = new Proxy({}, { get: (_t, k) => k === 'then' ? (f: (v: unknown) => void) => f(result) : k === 'maybeSingle' ? () => Promise.resolve(result) : () => chain });
        return chain;
      },
    } as never;
  };
  const late = await syncStatus(fake({ status: 'failed', code: 'google_authorization' }, '2026-12-14T16:00:00Z', '*/30 * * * *'), 'o', now);
  equal([late.delayed, late.running, late.pending, late.next_run_at], [true, false, 2, '2026-12-14T18:30:00.000Z'], 'late');
  const busy = await syncStatus(fake({ status: 'running', lease_until: '2026-12-14T18:03:00Z' }, '2026-12-14T17:30:00Z', '*/30 * * * *'), 'o', now);
  equal([busy.delayed, busy.running], [false, true], 'running');
  const unknown = await syncStatus(fake({ status: 'ok' }, '2026-12-14T17:59:00Z', null), 'o', now);
  equal([unknown.interval_minutes, unknown.next_run_at, unknown.delayed], [null, null, false], 'unknown schedule');
});

Deno.test('automatic creation is reported only while classification is on', async () => {
  const settings = (data: unknown) => ({
    rpc: () => Promise.resolve({ data: null, error: null }),
    from: (table: string) => {
      const result = table === 'romax_gmail_ai_settings' ? { data, error: null } : { data: [], count: 0, error: null };
      const chain: unknown = new Proxy({}, { get: (_t, k) => k === 'then' ? (f: (v: unknown) => void) => f(result) : k === 'maybeSingle' ? () => Promise.resolve(result) : () => chain });
      return chain;
    },
  }) as never;
  const flag = async (data: unknown) => (await syncStatus(settings(data), 'o', 0)).auto_actions;
  equal(await flag({ classification_enabled: true, auto_actions_enabled: true }), true, 'on');
  equal(await flag({ classification_enabled: true, auto_actions_enabled: false }), false, 'off');
  equal(await flag({ classification_enabled: false, auto_actions_enabled: true }), false, 'classification off');
  equal(await flag(null), false, 'no settings');
});
