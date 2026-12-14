import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Textarea } from '@/components/ui/textarea';
import { dateLabel, type Opportunity } from './romaxRequestList';
import ConversationHistory from './ConversationHistory';
import { loadConversations } from './conversation';
import {
  defaultIntent, draftProblem, intentLabels, intentsFor, isLikelyIrrelevant, lastActivity, outcomeMessages, reasonLabel,
  type Action, type AiAlert, type Draft, type Exclusion,
} from './aiAlerts';

// ROMAX AI tables are not in the generated client types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;
const PAGE = 100;
const selectClass = 'h-10 w-full min-w-0 rounded-md border bg-background px-2 text-sm';
const actionLabels: Record<Action, string> = { create: 'Crear oportunidad', link: 'Vincular a una existente', dismiss: 'Descartar' };

type Props = {
  organizationId: string;
  opportunities: Opportunity[];
  onResolved: () => Promise<unknown>;
  onOpenOpportunity: (id: string) => void;
};

function AlertCard({ alert, opportunities, busy, onSubmit }: {
  alert: AiAlert; opportunities: Opportunity[]; busy: boolean; onSubmit: (alert: AiAlert, draft: Draft) => void;
}) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [problem, setProblem] = useState('');
  const candidates = alert.candidate_opportunity_ids ?? [];
  const open = (action: Action) => {
    setProblem('');
    setDraft({ action, intent: defaultIntent(action, alert.intent), reason: '', opportunity: action === 'link' ? candidates[0] ?? '' : '' });
  };
  const change = (patch: Partial<Draft>) => { setProblem(''); setDraft((d) => (d ? { ...d, ...patch } : d)); };
  const linkable = opportunities.filter((o) => o.status !== 'discarded')
    .sort((a, b) => Number(candidates.includes(b.id)) - Number(candidates.includes(a.id)));
  const id = `alert-${alert.id}`;
  const messages = alert.messages ?? [];
  const latest = messages.length > 1 ? messages[messages.length - 1] : null;
  return <Card data-testid="ai-alert"><CardContent className="space-y-2 p-3 text-sm">
    <p className="break-words font-medium">{alert.subject || 'Sin asunto disponible'}</p>
    <p className="break-words text-xs text-muted-foreground">
      {alert.sender_email || 'Remitente no disponible'} · {dateLabel(alert.received_at ?? alert.created_at)}
    </p>
    <div className="flex flex-wrap gap-2">
      <Badge variant="secondary">Propuesta: {intentLabels[alert.intent ?? ''] ?? 'Sin clasificar'}</Badge>
      <Badge variant="outline">{reasonLabel(alert.reason)}</Badge>
      {candidates.length > 0 && <Badge variant="outline">Posibles coincidencias: {candidates.length}</Badge>}
    </div>
    {(alert.evidence ?? []).some((e) => e.excerpt) && <ul className="space-y-1 border-l-2 pl-3 text-muted-foreground">
      {(alert.evidence ?? []).map((e, i) => e.excerpt && <li key={i} className="break-words">«{e.excerpt}»</li>)}
    </ul>}
    {latest && <div className="rounded-md bg-muted/50 p-2" data-testid="latest-message">
      <p className="text-xs text-muted-foreground">Último mensaje · {dateLabel(latest.received_at)} · {latest.sender_email || 'Remitente no disponible'}</p>
      <p className="break-words">{latest.snippet || latest.subject || 'Sin extracto'}</p>
    </div>}
    {latest && <details><summary className="cursor-pointer text-xs">Ver conversación ({messages.length} mensajes)</summary><div className="mt-1"><ConversationHistory messages={messages} /></div></details>}
    {alert.snippet && <details><summary className="cursor-pointer text-xs">Ver extracto del mensaje</summary><p className="mt-1 break-words">{alert.snippet}</p></details>}
    {!draft ? <div className="flex flex-wrap gap-2">
      {(Object.keys(actionLabels) as Action[]).map((action) =>
        <Button key={action} size="sm" variant={action === 'create' ? 'default' : 'outline'} disabled={busy} onClick={() => open(action)}>{actionLabels[action]}</Button>)}
    </div> : <form className="space-y-2 rounded-md border p-3" onSubmit={(event) => {
      event.preventDefault();
      const found = draftProblem(draft);
      if (found) setProblem(found); else onSubmit(alert, draft);
    }}>
      <p className="font-medium">{actionLabels[draft.action]}</p>
      <label className="grid gap-1 text-xs" htmlFor={`${id}-intent`}>Clasificación correcta
        <select id={`${id}-intent`} className={selectClass} value={draft.intent} onChange={(e) => change({ intent: e.target.value })}>
          <option value="">Elegir…</option>
          {intentsFor(draft.action).map((value) => <option key={value} value={value}>{intentLabels[value]}</option>)}
        </select>
      </label>
      {draft.action === 'link' && <label className="grid gap-1 text-xs" htmlFor={`${id}-opportunity`}>Oportunidad
        <select id={`${id}-opportunity`} className={selectClass} value={draft.opportunity} onChange={(e) => change({ opportunity: e.target.value })}>
          <option value="">Elegir…</option>
          {linkable.map((o) => <option key={o.id} value={o.id}>
            {candidates.includes(o.id) ? '★ ' : ''}{o.subject || 'Sin asunto'} · {o.sender_email || 'sin remitente'} · {dateLabel(o.received_at)}
          </option>)}
        </select>
      </label>}
      <label className="grid gap-1 text-xs" htmlFor={`${id}-reason`}>Motivo
        <Textarea id={`${id}-reason`} rows={2} maxLength={500} value={draft.reason} onChange={(e) => change({ reason: e.target.value })} />
      </label>
      {draft.action === 'dismiss' && <p className="text-xs text-muted-foreground">Sale de esta bandeja. El correo no se toca en Gmail.</p>}
      {problem && <p role="alert" className="text-xs text-destructive">{problem}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={busy}>{busy ? 'Guardando…' : 'Confirmar'}</Button>
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setDraft(null)}>Cancelar</Button>
      </div>
    </form>}
  </CardContent></Card>;
}

/** Secondary history of what was left out, with a way back. Loaded only when opened. */
export function ExclusionHistory({ organizationId, onRecovered }: { organizationId: string; onRecovered: () => Promise<unknown> }) {
  const [rows, setRows] = useState<Exclusion[] | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  const saving = useRef(false);
  const request = useRef(0);
  const load = useCallback(async () => {
    const current = ++request.current;
    setError('');
    const { data, error: readError } = await db.from('romax_gmail_ai_exclusions')
      .select('id,reason,intent,created_at,subject,sender_email,received_at,snippet')
      .eq('organization_id', organizationId).is('recovered_at', null)
      .order('created_at', { ascending: false }).range(0, PAGE - 1);
    if (current !== request.current) return;
    if (readError) { setRows(null); setError('No se pudo cargar el historial de excluidos.'); } else setRows(data ?? []);
  }, [organizationId]);
  useEffect(() => { void load(); return () => { request.current += 1; }; }, [load]);
  const recover = async (id: string) => {
    if (saving.current) return;
    saving.current = true; setBusy(id); setNotice(''); setError('');
    try {
      const { data, error: writeError } = await db.rpc('romax_commercial_exclusion_recover', { p_org: organizationId, p_exclusion: id });
      if (writeError || !data?.outcome) throw writeError ?? new Error('unexpected');
      setNotice('Correo recuperado. Está en «Por evaluar».');
      await load();
      await onRecovered();
    } catch {
      setError('No se pudo recuperar el correo. Vuelve a intentarlo.');
    } finally {
      saving.current = false; setBusy('');
    }
  };
  return <div className="space-y-3">
    <p className="text-xs text-muted-foreground">Correos que quedaron fuera de la bandeja. Siguen intactos en Gmail.</p>
    {notice && <p role="status" className="text-sm">{notice}</p>}
    {error && <p role="alert" className="rounded-md border p-3 text-sm">{error}</p>}
    {!rows && !error && <p role="status" className="text-sm text-muted-foreground">Cargando…</p>}
    {rows?.length === 0 && <Card><CardContent className="p-6 text-center text-sm">No hay correos excluidos.</CardContent></Card>}
    {rows?.map((row) => <Card key={row.id} data-testid="ai-exclusion"><CardContent className="space-y-2 p-3 text-sm">
      <p className="break-words font-medium">{row.subject || 'Sin asunto disponible'}</p>
      <p className="break-words text-xs text-muted-foreground">{row.sender_email || 'Remitente no disponible'} · {dateLabel(row.received_at ?? row.created_at)}</p>
      <Badge variant="outline">{reasonLabel(row.reason)}</Badge>
      {row.snippet && <details><summary className="cursor-pointer text-xs">Ver extracto del mensaje</summary><p className="mt-1 break-words">{row.snippet}</p></details>}
      <div><Button size="sm" variant="outline" disabled={!!busy} onClick={() => void recover(row.id)}>{busy === row.id ? 'Recuperando…' : 'Recuperar'}</Button></div>
    </CardContent></Card>)}
  </div>;
}

export default function AiAlertsPanel({ organizationId, opportunities, onResolved, onOpenOpportunity }: Props) {
  const [alerts, setAlerts] = useState<AiAlert[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState<{ text: string; opportunity: string | null } | null>(null);
  const [showIrrelevant, setShowIrrelevant] = useState(false);
  const [showExcluded, setShowExcluded] = useState(false);
  const [busy, setBusy] = useState('');
  const saving = useRef(false);
  const request = useRef(0);

  const load = useCallback(async () => {
    const current = ++request.current;
    setError('');
    try {
      const { data, error: readError, count } = await db.from('romax_gmail_ai_alerts')
        .select('id,thread_id,reason,evidence,candidate_opportunity_ids,created_at,subject,sender_email,received_at,snippet', { count: 'exact' })
        .eq('organization_id', organizationId).eq('status', 'pending')
        .order('created_at', { ascending: false }).range(0, PAGE - 1);
      if (readError) throw readError;
      const rows = (data ?? []) as Omit<AiAlert, 'intent'>[];
      const intents = new Map<string, string>();
      if (rows.length) {
        const { data: decisions, error: decisionError } = await db.from('romax_gmail_ai_decisions')
          .select('alert_id,intent,created_at').eq('organization_id', organizationId)
          .in('alert_id', rows.map((r) => r.id)).order('created_at', { ascending: true });
        if (decisionError) throw decisionError;
        // The first decision is the one that raised the alert.
        for (const d of decisions ?? []) if (d.intent && !intents.has(d.alert_id)) intents.set(d.alert_id, d.intent);
      }
      const conversations = await loadConversations(db, organizationId, rows.map((r) => r.thread_id as string).filter(Boolean));
      if (current !== request.current) return;
      setAlerts(rows.map((r) => ({ ...r, intent: intents.get(r.id) ?? null, messages: conversations.get(r.thread_id as string) ?? [] }))
        .sort((a, b) => lastActivity(b).localeCompare(lastActivity(a))));
      setTotal(count ?? rows.length);
    } catch {
      if (current === request.current) { setAlerts(null); setError('No se pudieron cargar los correos por evaluar.'); }
    }
  }, [organizationId]);
  useEffect(() => { void load(); return () => { request.current += 1; }; }, [load]);

  const resolve = async (alert: AiAlert, draft: Draft) => {
    if (saving.current) return;
    saving.current = true; setBusy(alert.id); setNotice(null); setError('');
    try {
      const { data, error: writeError } = await db.rpc('romax_commercial_alert_resolve', {
        p_org: organizationId, p_alert: alert.id, p_action: draft.action, p_intent: draft.intent,
        p_reason: draft.reason.trim(), p_opportunity: draft.action === 'link' ? draft.opportunity : null,
      });
      if (writeError || !outcomeMessages[data?.outcome]) throw writeError ?? new Error('unexpected');
      setNotice({ text: outcomeMessages[data.outcome], opportunity: data.opportunity_id ?? null });
      await load();
      await onResolved();
    } catch {
      setError('No se pudo guardar la decisión. Actualiza la lista y vuelve a intentarlo.');
    } finally {
      saving.current = false; setBusy('');
    }
  };

  const irrelevant = alerts?.filter(isLikelyIrrelevant) ?? [];
  const relevant = alerts?.filter((a) => !isLikelyIrrelevant(a)) ?? [];
  const visible = showIrrelevant ? irrelevant : relevant;
  return <div className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm text-muted-foreground">Correos que necesitan la decisión de una persona.</p>
      <Button variant="outline" size="sm" disabled={!!busy} onClick={() => void load()}><RefreshCw className="mr-2 h-4 w-4" />Actualizar</Button>
    </div>
    {notice && <p role="status" className="flex flex-wrap items-center gap-2 text-sm">{notice.text}
      {notice.opportunity && <Button variant="link" size="sm" className="h-auto p-0" onClick={() => onOpenOpportunity(notice.opportunity as string)}>Ver oportunidad</Button>}
    </p>}
    {error && <p role="alert" className="rounded-md border p-3 text-sm">{error}</p>}
    {!alerts && !error && <p role="status" className="text-sm text-muted-foreground">Cargando…</p>}
    {alerts && <>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant={showIrrelevant || showExcluded ? 'outline' : 'secondary'} aria-pressed={!showIrrelevant && !showExcluded} onClick={() => { setShowIrrelevant(false); setShowExcluded(false); }}>Por evaluar ({relevant.length})</Button>
        <Button size="sm" variant={showIrrelevant && !showExcluded ? 'secondary' : 'outline'} aria-pressed={showIrrelevant && !showExcluded} onClick={() => { setShowIrrelevant(true); setShowExcluded(false); }}>Probablemente irrelevantes ({irrelevant.length})</Button>
        <Button size="sm" variant={showExcluded ? 'secondary' : 'outline'} aria-pressed={showExcluded} onClick={() => setShowExcluded(true)}>Excluidos</Button>
      </div>
      {!showExcluded && total > alerts.length && <p className="text-xs text-muted-foreground">Se muestran las {alerts.length} más recientes de {total}.</p>}
      {showExcluded ? <ExclusionHistory organizationId={organizationId} onRecovered={load} /> : visible.length === 0 ? <Card><CardContent className="p-6 text-center text-sm">No hay correos en esta lista.</CardContent></Card>
        : visible.map((alert) => <AlertCard key={alert.id} alert={alert} opportunities={opportunities} busy={busy === alert.id} onSubmit={(a, d) => void resolve(a, d)} />)}
    </>}
  </div>;
}
