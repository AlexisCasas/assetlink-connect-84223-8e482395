import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { dateLabel } from './romaxRequestList';
import { intentLabels, reasonLabel } from './aiAlerts';

// ROMAX AI tables are not in the generated client types.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;
type Decision = { intent: string | null; reason: string; classifier_version: string; evidence: { excerpt?: string }[] | null; created_at: string };
type Action = 'confirm' | 'reclassify' | 'discard';
type Correction = { id: string; action: Action; corrected_intent: string; reason: string; created_at: string };
const actions: Record<Action, string> = { confirm: 'Confirmar como correcta', reclassify: 'Corregir clasificación', discard: 'Descartar solicitud' };
const intents: Record<Action, string[]> = {
  confirm: ['quote_request'],
  reclassify: ['quote_request', 'follow_up', 'adjustment', 'quoted', 'operational', 'award', 'other'],
  discard: ['follow_up', 'quoted', 'operational', 'award', 'promotion', 'spam', 'other'],
};
const outcomes: Record<string, string> = {
  corrected: 'Corrección registrada.', unchanged: 'Esta corrección ya estaba registrada.',
  status_locked: 'La solicitud ya está en análisis o cotizada: no se descarta desde aquí.',
};

/** Why the AI confirmed this request, and the audited way for a person to correct it. */
export default function AiConfirmation({ organizationId, opportunityId, onSaved }: { organizationId: string; opportunityId: string; onSaved: () => Promise<unknown> }) {
  const [decision, setDecision] = useState<Decision | null>(null);
  const [history, setHistory] = useState<Correction[] | null>(null);
  const [action, setAction] = useState<Action | null>(null);
  const [intent, setIntent] = useState('');
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      const [decided, corrected] = await Promise.all([
        db.from('romax_gmail_ai_decisions').select('intent,reason,classifier_version,evidence,created_at')
          .eq('organization_id', organizationId).eq('opportunity_id', opportunityId).eq('action', 'create').maybeSingle(),
        db.from('romax_gmail_ai_corrections').select('id,action,corrected_intent,reason,created_at')
          .eq('organization_id', organizationId).eq('opportunity_id', opportunityId).order('created_at', { ascending: true }),
      ]);
      setDecision(decided.error ? null : decided.data);
      // Without the GMAIL-V2-04 table the record is read only.
      setHistory(corrected.error ? null : corrected.data ?? []);
    } catch { setDecision(null); setHistory(null); }
  }, [organizationId, opportunityId]);
  useEffect(() => { void load(); }, [load]);
  const open = (next: Action) => { setAction(next); setIntent(intents[next].length === 1 ? intents[next][0] : ''); setReason(''); setMessage(''); };
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!action || busy) return;
    if (!intent || reason.trim().length < 3) { setMessage('Elige la clasificación y escribe el motivo (mínimo 3 caracteres).'); return; }
    setBusy(true); setMessage('');
    try {
      const { data, error } = await db.rpc('romax_commercial_confirmation_correct', {
        p_org: organizationId, p_opportunity: opportunityId, p_action: action, p_intent: intent, p_reason: reason.trim(),
      });
      if (error || !outcomes[data?.outcome]) throw new Error('unexpected');
      setMessage(outcomes[data.outcome]); setAction(null);
      await load(); await onSaved();
    } catch { setMessage('No se pudo guardar la corrección. Vuelve a intentarlo.'); }
    finally { setBusy(false); }
  };
  if (!decision) return null;
  return <section className="space-y-2 rounded-md border p-3 text-sm" aria-label="Confirmación automática">
    <p className="font-medium">Confirmada por IA · {dateLabel(decision.created_at)}</p>
    <p className="text-xs text-muted-foreground">
      {intentLabels[decision.intent ?? ''] ?? 'Sin clasificar'} · {reasonLabel(decision.reason)} · Modelo y reglas: {decision.classifier_version}
    </p>
    {(decision.evidence ?? []).map((e, i) => e.excerpt && <p key={i} className="border-l-2 pl-3 text-muted-foreground">«{e.excerpt}»</p>)}
    {history?.map((h) => <p key={h.id} className="text-xs">{dateLabel(h.created_at)} · {actions[h.action]} · {intentLabels[h.corrected_intent] ?? h.corrected_intent} · {h.reason}</p>)}
    {history && !action && <div className="flex flex-wrap gap-2">{(Object.keys(actions) as Action[]).map((a) =>
      <Button key={a} size="sm" variant="outline" onClick={() => open(a)}>{actions[a]}</Button>)}</div>}
    {action && <form className="space-y-2" onSubmit={submit}>
      <p className="font-medium">{actions[action]}</p>
      <label className="grid gap-1 text-xs">Clasificación correcta
        <select className="h-10 rounded-md border bg-background px-2 text-sm" value={intent} onChange={(e) => setIntent(e.target.value)}>
          <option value="">Elegir…</option>{intents[action].map((v) => <option key={v} value={v}>{intentLabels[v]}</option>)}
        </select>
      </label>
      <label className="grid gap-1 text-xs">Motivo<Textarea rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      <div className="flex gap-2"><Button type="submit" size="sm" disabled={busy}>{busy ? 'Guardando…' : 'Guardar'}</Button>
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setAction(null)}>Cancelar</Button></div>
    </form>}
    {message && <p role="status" className="text-xs">{message}</p>}
  </section>;
}
