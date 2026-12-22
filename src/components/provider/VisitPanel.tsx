// VISIT-01: suggestion about a technical visit, its evidence, the person's decision and the history.
// Saving here changes nothing else: it does not block a quotation, change a status or schedule a visit.
import { useEffect, useRef, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { collectPages, dateLabel, type Opportunity } from './romaxRequestList';
import { agreesWith, confirmValue, DECISIONS, decisionLabels, suggestionLabels, type VisitDecision, type VisitDecisionValue, type VisitSuggestion } from './romaxVisit';
import { decideVisit, visitColumns } from './visitData';
import VisitResultsPanel from './VisitResultsPanel';

// VISIT-02 needs its own migration; off until it is applied.
const resultsEnabled = import.meta.env.VITE_ROMAX_VISIT_RESULTS_ENABLED === 'true';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;
const sourceLabels = { subject: 'Asunto', snippet: 'Extracto del correo', review: 'Revisión humana' } as const;
type Props = {
  organizationId: string; opportunity: Opportunity; suggestion: VisitSuggestion;
  /** undefined: unreadable or not installed, so deciding is not offered. null: nobody decided yet. */
  decision?: VisitDecision | null; onSaved: () => Promise<unknown>;
};

export default function VisitPanel({ organizationId, opportunity: o, suggestion, decision, onSaved }: Props) {
  const [choice, setChoice] = useState<VisitDecisionValue | ''>(''), [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  const [history, setHistory] = useState<VisitDecision[] | null>(null), [historyError, setHistoryError] = useState(false);
  const request = useRef<{ key: string; id: string } | null>(null), guard = useRef(false), alive = useRef(true);
  const unavailable = decision === undefined, revision = decision?.revision;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  useEffect(() => {
    if (unavailable) return;
    const controller = new AbortController();
    setHistory(null); setHistoryError(false);
    void (async () => {
      try {
        const rows = await collectPages<VisitDecision & { id: string }>(async (from, to) => {
          const r = await db.from('romax_visit_decisions').select(visitColumns, { count: 'exact' }).eq('organization_id', organizationId)
            .eq('opportunity_id', o.id).order('revision', { ascending: false }).range(from, to).abortSignal(controller.signal);
          return { ...r, data: r.data?.map((x: { revision: number }) => ({ ...x, id: String(x.revision) })) ?? null };
        }, controller.signal);
        if (!controller.signal.aborted) setHistory(rows);
      } catch { if (!controller.signal.aborted) setHistoryError(true); }
    })();
    return () => controller.abort();
  }, [organizationId, o.id, revision, unavailable]);

  const save = async (value: VisitDecisionValue) => {
    if (guard.current) return;
    const text = reason.trim();
    const expected = decision?.revision ?? 0;
    guard.current = true; setBusy(true); setMessage('');
    // The same values keep the same request id, so a retry after a lost answer is not a second record.
    const key = JSON.stringify([expected, value, text, suggestion.value]);
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
    try {
      const r = await decideVisit(db, { organizationId, opportunityId: o.id, expected, requestId: request.current.id, decision: value, suggestion, reason: text });
      if (!alive.current) return;
      if (r.ok === false) { setMessage(r.message); return; }
      request.current = null; setChoice(''); setReason(''); setMessage('Decisión guardada.'); await onSaved();
    } catch { if (alive.current) setMessage('Resultado incierto. Reintenta sin cambiar el formulario para no duplicar el registro.'); }
    finally { guard.current = false; if (alive.current) setBusy(false); }
  };

  const confirm = confirmValue(suggestion.value);
  const target = choice || confirm;
  const corrects = !agreesWith(suggestion.value, target);
  const tooShort = corrects && reason.trim().length < 3;
  const tone = suggestion.value === 'required' ? 'default' : suggestion.value === 'probably_not' ? 'secondary' : 'outline';
  return <div className="space-y-4">
    <section className="space-y-2 rounded-md border p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2"><h3 className="font-medium">Sugerencia del sistema</h3><Badge variant={tone}>{suggestionLabels[suggestion.value]}</Badge></div>
      <p className="break-words">{suggestion.reason}</p>
      {suggestion.evidence.length > 0 && <ul className="space-y-1">{suggestion.evidence.map((e, n) =>
        <li key={n} className="break-words rounded bg-muted/50 p-2"><span className="text-xs text-muted-foreground">{sourceLabels[e.source]}: </span>«{e.excerpt}»</li>)}</ul>}
      {suggestion.missing.map((m) => <p key={m.code} role="status" className="break-words font-medium">Atención: {m.text}</p>)}
      <p className="text-muted-foreground">Es solo una sugerencia por reglas sobre el texto guardado del correo. No bloquea la cotización ni programa ninguna visita.</p>
    </section>

    <section className="space-y-2 text-sm">
      <h3 className="font-medium">Decisión de una persona</h3>
      {decision === undefined ? <p role="status" className="text-muted-foreground">El registro de decisiones no está disponible en este ambiente.</p>
        : <>
          {decision ? <p className="break-words">{decisionLabels[decision.decision]} · {decision.agreed ? 'confirmó la sugerencia' : 'corrigió la sugerencia'} · {decision.actor_name} · {dateLabel(decision.created_at)}{decision.reason && <>: {decision.reason}</>}</p>
            : <p className="text-muted-foreground">Todavía nadie decidió. Mientras tanto, la sugerencia no tiene efecto sobre la solicitud.</p>}
          <fieldset disabled={busy} className="space-y-2">
            <legend className="font-medium">{decision ? 'Cambiar la decisión' : 'Decidir'}</legend>
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Decisión sobre la visita técnica">
              {DECISIONS.map((d) => <Button key={d} type="button" size="sm" role="radio" aria-checked={target === d} variant={target === d ? 'default' : 'outline'} onClick={() => setChoice(d)}>{decisionLabels[d]}</Button>)}
            </div>
            <label className="grid gap-1">{corrects ? 'Motivo de la corrección (obligatorio)' : 'Comentario (opcional)'}<Textarea value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} /></label>
            <Button size="sm" disabled={tooShort} onClick={() => void save(target)}>{corrects ? 'Guardar corrección' : 'Confirmar'}</Button>
          </fieldset>
        </>}
      {message && <p role="status">{message}</p>}
    </section>

    {resultsEnabled && (decision?.decision === 'required'
      ? <VisitResultsPanel organizationId={organizationId} opportunityId={o.id} />
      : decision !== undefined && <p className="text-sm text-muted-foreground">Los resultados de la visita se registran cuando una persona decide que la solicitud requiere visita. Si no la requiere, el análisis continúa con la información disponible.</p>)}

    {decision !== undefined && <section className="space-y-2">
      <h3 className="font-medium">Historial de decisiones</h3>
      {historyError ? <p role="alert" className="text-sm">Historial no disponible.</p> : !history ? <p role="status" className="text-sm">Cargando historial…</p>
        : !history.length ? <p className="text-sm text-muted-foreground">Sin decisiones.</p>
        : <ul className="space-y-2 text-sm">{history.map((h) => <li key={h.revision} className="rounded border p-2">
          <p>{decisionLabels[h.decision]} · {h.agreed ? 'confirmó la sugerencia' : 'corrigió la sugerencia'} (sugerencia: {suggestionLabels[h.suggested]})</p>
          {h.reason && <p className="break-words">{h.reason}</p>}
          <p className="text-xs text-muted-foreground">{h.actor_name} · {dateLabel(h.created_at)}</p></li>)}</ul>}
    </section>}
  </div>;
}
