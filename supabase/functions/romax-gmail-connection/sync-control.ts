// GMAIL-V2-02: what a signed-in owner sees about synchronization, and the manual trigger.
// The manual run goes through the worker itself: same secret, same single-run lock, same limits.
import { WORKER_HEADER } from './ai-worker-auth.ts';

type Env = (name: string) => string;
type Db = ReturnType<typeof import('../_shared/adminAuth.ts').createServiceClient>;
export type SyncNow = { result: 'done' | 'already_running' | 'disabled' | 'unavailable' | 'failed'; enqueued?: number; processed?: number };

export async function syncNow(request: typeof fetch, readEnv: Env): Promise<SyncNow> {
  const url = readEnv('SUPABASE_URL'), secret = readEnv('ROMAX_GMAIL_AI_WORKER_SECRET');
  if (!url || !secret) return { result: 'unavailable' };
  try {
    const response = await request(url.replace(/\/$/, '') + '/functions/v1/romax-gmail-ai-worker', {
      method: 'POST', headers: { 'Content-Type': 'application/json', [WORKER_HEADER]: secret }, body: '{}',
      signal: AbortSignal.timeout(140000), redirect: 'error',
    });
    if (!response.ok) { await response.body?.cancel(); return { result: 'failed' }; }
    const data = await response.json();
    if (data?.skipped === 'already_running') return { result: 'already_running' };
    if (data?.skipped === 'disabled') return { result: 'disabled' };
    const jobs = Object.values((data?.jobs ?? {}) as Record<string, number>);
    return { result: 'done', enqueued: data?.sync?.enqueued ?? 0, processed: jobs.reduce((a, b) => a + b, 0) };
  } catch {
    // A run that outlives this request keeps going and is visible in the run history.
    return { result: 'failed' };
  }
}

/** Minutes between runs for the schedules this project installs; null for anything else. */
export function intervalMinutes(schedule: string | null | undefined): number | null {
  const match = /^\*\/([1-9]|[1-5][0-9]) \* \* \* \*$/.exec(schedule ?? '');
  return match ? Number(match[1]) : null;
}
export function nextRun(interval: number | null, now: number): string | null {
  if (!interval) return null;
  const date = new Date(now);
  date.setUTCSeconds(0, 0);
  const minute = date.getUTCMinutes();
  // "*/n" restarts at every hour.
  const next = Math.floor(minute / interval) * interval + interval;
  date.setUTCMinutes(next < 60 ? next : 60);
  return date.toISOString();
}

export async function syncStatus(db: Db, organization: string, now = Date.now()) {
  const [settings, runs, lastOk, waiting, schedule] = await Promise.all([
    db.from('romax_gmail_ai_settings').select('sync_enabled,classification_enabled,auto_actions_enabled').eq('organization_id', organization).maybeSingle(),
    db.from('romax_gmail_ai_runs').select('status,code,started_at,finished_at,enqueued,gap,jobs,lease_until')
      .eq('organization_id', organization).order('started_at', { ascending: false }).limit(1),
    db.from('romax_gmail_ai_runs').select('finished_at').eq('organization_id', organization).eq('status', 'ok')
      .order('started_at', { ascending: false }).limit(1),
    db.from('romax_gmail_ai_queue').select('id', { count: 'exact', head: true }).eq('organization_id', organization)
      .in('state', ['pending', 'retry', 'processing']).lte('available_at', new Date(now + 86400000).toISOString()),
    db.rpc('romax_gmail_sync_schedule'),
  ]);
  if (settings.error || runs.error || lastOk.error) throw new Error('database');
  const enabled = settings.data?.sync_enabled === true || settings.data?.classification_enabled === true;
  // Unknown while the schedule function is not installed: say so instead of guessing.
  const interval = schedule.error ? null : intervalMinutes(schedule.data as string | null);
  const last = runs.data?.[0] ?? null;
  const running = last?.status === 'running' && Date.parse(last.lease_until) > now;
  const lastSuccess: string | null = lastOk.data?.[0]?.finished_at ?? null;
  const late = enabled && !running && !!interval && (!lastSuccess || now - Date.parse(lastSuccess) > (2 * interval + 5) * 60000);
  return {
    enabled, running, interval_minutes: interval,
    // Effective only while classification is on: without it the worker never proposes anything.
    auto_actions: settings.data?.classification_enabled === true && settings.data?.auto_actions_enabled === true,
    last_success_at: lastSuccess,
    next_run_at: enabled ? nextRun(interval, now) : null,
    last_run: last ? { status: last.status, code: last.code, started_at: last.started_at, finished_at: last.finished_at,
      enqueued: last.enqueued, gap: last.gap === true } : null,
    pending: waiting.error ? null : waiting.count ?? 0,
    delayed: late,
  };
}
