// PRI-01A.2: reason of the level, manual adjustment, "quote sent" confirmation and their history.
import { useEffect, useRef, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { collectPages, dateLabel, type Opportunity } from './romaxRequestList';
import { CRITICALITIES, criticalityLabels, LEVELS, levelLabels, type Adjustment, type Criticality, type Evaluation, type Level, type PriorityConfig, type Readjustment } from './romaxPriority';
import { adjustPriority, adjustmentColumns, readjustmentColumns, recordReadjustment, recordSent, sentColumns, type SentEvent, type WriteResult } from './priorityData';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;
const sel = 'h-10 w-full min-w-0 rounded-md border bg-background px-2 text-sm';
type Version = { id: string; version_number: number };
type Props = {
  organizationId: string; opportunity: Opportunity; config: PriorityConfig | null; evaluation?: Evaluation;
  /** undefined: unreadable or not installed, so writing is not offered. null: nothing recorded yet. */
  adjustment?: Adjustment | null; sent?: SentEvent | null; readjustment?: Readjustment | null; onSaved: () => Promise<unknown>;
};

export default function PriorityPanel({ organizationId, opportunity: o, config, evaluation, adjustment, sent, readjustment, onSaved }: Props) {
  const [level, setLevel] = useState<Level | ''>(''), [reason, setReason] = useState('');
  const [criticality, setCriticality] = useState<Criticality | ''>('');
  const [sentAt, setSentAt] = useState(''), [version, setVersion] = useState(''), [note, setNote] = useState('');
  const [readjustReason, setReadjustReason] = useState('');
  const [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  const [history, setHistory] = useState<{ adjustments: Adjustment[]; sent: SentEvent[]; readjustments: Readjustment[] } | null>(null), [historyError, setHistoryError] = useState(false);
  const [versions, setVersions] = useState<Version[]>([]);
  // The same values keep the same request id, so a retry after a lost answer is not a second record.
  const request = useRef<{ key: string; id: string } | null>(null), guard = useRef(false), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  useEffect(() => {
    const controller = new AbortController();
    setHistory(null); setHistoryError(false);
    const read = <T,>(table: string, columns: string) => collectPages<T & { id: string }>(async (from, to) => {
      const r = await db.from(table).select(columns, { count: 'exact' }).eq('organization_id', organizationId).eq('opportunity_id', o.id)
        .order('revision', { ascending: false }).range(from, to).abortSignal(controller.signal);
      return { ...r, data: r.data?.map((x: { revision: number }) => ({ ...x, id: String(x.revision) })) ?? null };
    }, controller.signal);
    void (async () => {
      try {
        const [adjustments, events, readjustments] = await Promise.all([
          read<Adjustment>('romax_priority_adjustments', adjustmentColumns), read<SentEvent>('romax_quote_sent_events', sentColumns),
          read<Readjustment>('romax_readjustment_events', readjustmentColumns),
        ]);
        if (!controller.signal.aborted) setHistory({ adjustments, sent: events, readjustments });
      } catch { if (!controller.signal.aborted) setHistoryError(true); }
    })();
    return () => controller.abort();
  }, [organizationId, o.id, adjustment?.revision, sent?.revision, readjustment?.revision]);

  useEffect(() => {
    let current = true;
    void (async () => {
      try {
        const { data } = await db.from('romax_opportunity_quote_versions').select('id,version_number').eq('organization_id', organizationId)
          .eq('opportunity_id', o.id).eq('quote_status', 'approved').eq('is_simulation', false).order('version_number', { ascending: false });
        if (current) setVersions(data ?? []);
      } catch { if (current) setVersions([]); }
    })();
    return () => { current = false; };
  }, [organizationId, o.id]);

  const run = async (key: string, write: (requestId: string) => Promise<WriteResult>, clear: () => void) => {
    if (guard.current) return;
    guard.current = true; setBusy(true); setMessage('');
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
    try {
      const r = await write(request.current.id);
      if (!alive.current) return;
      if (r.ok === false) { setMessage(r.message); return; }
      if (r.outcome === 'status_locked') { setMessage('El estado de la solicitud no permite este cambio. Actualiza la lista.'); return; }
      request.current = null; clear(); setMessage('Registro guardado.'); await onSaved();
    } catch { if (alive.current) setMessage('Resultado incierto. Reintenta sin cambiar el formulario para no duplicar el registro.'); }
    finally { guard.current = false; if (alive.current) setBusy(false); }
  };

  // Each record is the whole decision: what is not changed now is carried over.
  const adjust = (next: Level | null, nextCriticality: Criticality | null) => {
    if (!config || !evaluation || evaluation.computed.level === 'closed') return;
    const expected = adjustment?.revision ?? 0;
    void run(JSON.stringify(['adjust', expected, next, nextCriticality, reason.trim()]), (requestId) => adjustPriority(db, {
      organizationId, opportunityId: o.id, expected, requestId, level: next, criticality: nextCriticality, reason: reason.trim(),
      computedLevel: evaluation.computed.level as Level, computedReason: evaluation.computed.reason,
      configVersion: config.version, context: evaluation.context,
    }), () => { setReason(''); setLevel(''); setCriticality(''); });
  };
  const record = (action: 'sent' | 'reopened') => {
    const expected = sent?.revision ?? 0;
    // The field is Lima time; Lima has no daylight saving.
    const at = action === 'sent' ? sentAt + ':00-05:00' : null;
    void run(JSON.stringify([action, expected, at, version, note.trim()]), (requestId) => recordSent(db, {
      organizationId, opportunityId: o.id, expected, requestId, action, sentAt: at,
      quoteVersion: action === 'sent' ? version || null : null, note: note.trim(),
    }), () => { setSentAt(''); setVersion(''); setNote(''); });
  };

  const readjust = (action: 'confirmed' | 'reverted') => {
    const expected = readjustment?.revision ?? 0;
    void run(JSON.stringify(['readjust', expected, action, readjustReason.trim()]), (requestId) => recordReadjustment(db, {
      organizationId, opportunityId: o.id, expected, requestId, action, reason: readjustReason.trim(),
    }), () => setReadjustReason(''));
  };

  const open = !['quoted', 'discarded'].includes(o.status);
  const shortReason = reason.trim().length < 3, shortNote = note.trim().length < 3;
  return <div className="space-y-4">
    {!config ? <p role="status" className="rounded-md border p-3 text-sm">Prioridad sin configurar: faltan las reglas aprobadas, así que no se calcula ningún nivel.</p>
      : !evaluation ? <p role="status" className="rounded-md border p-3 text-sm">Prioridad no disponible: no se pudo leer la información revisada.</p>
      : <section className="space-y-2 rounded-md border p-3 text-sm">
        <h3 className="font-medium">{levelLabels[evaluation.level]}{evaluation.manual && ' · Ajustada a mano'}{evaluation.readjustment && ' · Reajuste confirmado'}</h3>
        <p className="break-words">{evaluation.reason}</p>
        {evaluation.criticality && <p>Criticidad: {criticalityLabels[evaluation.criticality]}</p>}
        {(evaluation.manual || evaluation.readjustment) && <p className="text-muted-foreground">Cálculo actual: {levelLabels[evaluation.computed.level]} · {evaluation.computed.reason}</p>}
        {evaluation.review && <p role="alert" className="font-medium">Revisar el ajuste: los datos cambiaron desde que se registró.</p>}
        {evaluation.warnings.map((w) => <p key={w.code} className="break-words">Aviso: {w.text}</p>)}
      </section>}

    {config && evaluation && open && (adjustment === undefined
      ? <p role="status" className="text-sm text-muted-foreground">Ajuste manual no disponible en este ambiente.</p>
      : <fieldset disabled={busy} className="space-y-2">
        <legend className="font-medium">Ajustar prioridad</legend>
        <label className="grid gap-1 text-sm">Nivel<select className={sel} value={level} onChange={(e) => setLevel(e.target.value as Level | '')}><option value="">Seleccionar nivel</option>{LEVELS.map((l) => <option key={l} value={l}>{levelLabels[l]}</option>)}</select></label>
        {evaluation.computed.level === 'missing' && <label className="grid gap-1 text-sm">Criticidad (solo sin plazo)<select className={sel} value={criticality} onChange={(e) => setCriticality(e.target.value as Criticality | '')}><option value="">{adjustment?.criticality ? 'Mantener ' + criticalityLabels[adjustment.criticality] : 'Sin indicar'}</option>{CRITICALITIES.map((x) => <option key={x} value={x}>{criticalityLabels[x]}</option>)}</select></label>}
        <label className="grid gap-1 text-sm">Motivo del ajuste<Textarea value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} /></label>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={(!level && !criticality) || shortReason} onClick={() => adjust(level || (adjustment?.level ?? null), criticality || (adjustment?.criticality ?? null))}>Guardar ajuste</Button>
          {(adjustment?.level || adjustment?.criticality) && <Button size="sm" variant="outline" disabled={shortReason} onClick={() => adjust(null, null)}>Volver al cálculo</Button>}
        </div>
      </fieldset>)}

    <section className="space-y-2">
      <h3 className="font-medium">Reajuste de la cotización</h3>
      <p className="text-sm text-muted-foreground">Confirma solo un reajuste de la cotización. El correo no distingue un reajuste de un descuento o un cambio de alcance. Un descuento o un seguimiento no se confirman aquí.</p>
      {readjustment === undefined ? <p role="status" className="text-sm text-muted-foreground">Confirmación de reajuste no disponible en este ambiente.</p>
        : o.status === 'discarded' ? <p className="text-sm">Solicitud descartada.</p>
        : <fieldset disabled={busy} className="space-y-2">
          {readjustment?.action === 'confirmed' && <p className="break-words text-sm">Confirmado por {readjustment.actor_name} el {dateLabel(readjustment.created_at)}: {readjustment.reason}</p>}
          {o.status === 'quoted' && <p className="text-sm">Al confirmar, la solicitud se reabre y vuelve a la cola.</p>}
          <label className="grid gap-1 text-sm">Motivo o referencia del reajuste<Textarea value={readjustReason} maxLength={500} onChange={(e) => setReadjustReason(e.target.value)} /></label>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={readjustReason.trim().length < 3} onClick={() => readjust('confirmed')}>{readjustment?.action === 'confirmed' ? 'Corregir motivo' : 'Confirmar reajuste'}</Button>
            {readjustment?.action === 'confirmed' && <Button size="sm" variant="outline" disabled={readjustReason.trim().length < 3} onClick={() => readjust('reverted')}>Revertir confirmación</Button>}
          </div>
        </fieldset>}
    </section>

    <section className="space-y-2">
      <h3 className="font-medium">Cotización enviada</h3>
      <p className="text-sm text-muted-foreground">Confirma solo lo que ya salió hacia el cliente. Aprobar una cotización no la envía, y este registro no envía ningún correo.</p>
      {sent === undefined ? <p role="status" className="text-sm text-muted-foreground">Registro de envío no disponible en este ambiente.</p>
        : o.status === 'discarded' ? <p className="text-sm">Solicitud descartada.</p>
        : open ? <fieldset disabled={busy} className="space-y-2">
          <label className="grid gap-1 text-sm">Fecha y hora de envío (Lima)<Input type="datetime-local" value={sentAt} onChange={(e) => setSentAt(e.target.value)} /></label>
          <label className="grid gap-1 text-sm">Versión enviada<select className={sel} value={version} onChange={(e) => setVersion(e.target.value)}><option value="">Fuera del sistema (describir en la nota)</option>{versions.map((v) => <option key={v.id} value={v.id}>Versión {v.version_number} aprobada</option>)}</select></label>
          <label className="grid gap-1 text-sm">Nota del envío<Textarea value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></label>
          <Button size="sm" disabled={!sentAt || (!version && shortNote)} onClick={() => record('sent')}>Confirmar cotización enviada</Button>
        </fieldset>
        : sent?.action === 'sent' ? <fieldset disabled={busy} className="space-y-2">
          <p className="text-sm">Enviada el {dateLabel(sent.sent_at)} · registrada por {sent.actor_name}.</p>
          <label className="grid gap-1 text-sm">Motivo para reabrir (reajuste o error)<Textarea value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></label>
          <Button size="sm" variant="outline" disabled={shortNote} onClick={() => record('reopened')}>Reabrir solicitud</Button>
        </fieldset>
        : <p className="text-sm">Figura como cotizada sin registro de envío.</p>}
    </section>
    {message && <p role="status" className="text-sm">{message}</p>}

    <section className="space-y-2">
      <h3 className="font-medium">Historial de prioridad y envíos</h3>
      {historyError ? <p role="alert" className="text-sm">Historial no disponible.</p> : !history ? <p role="status" className="text-sm">Cargando historial…</p>
        : !history.adjustments.length && !history.sent.length && !history.readjustments.length ? <p className="text-sm text-muted-foreground">Sin registros.</p>
        : <ul className="space-y-2 text-sm">
          {history.sent.map((e) => <li key={'s' + e.revision} className="rounded border p-2"><p>{e.action === 'sent' ? 'Cotización enviada el ' + dateLabel(e.sent_at) : 'Solicitud reabierta'}</p>{e.note && <p className="break-words">{e.note}</p>}<p className="text-xs text-muted-foreground">{e.actor_name} · {dateLabel(e.created_at)}</p></li>)}
          {history.readjustments.map((r) => <li key={'r' + r.revision} className="rounded border p-2"><p>{r.action === 'confirmed' ? 'Reajuste confirmado' : r.action === 'reverted' ? 'Confirmación de reajuste revertida' : 'Reajuste atendido con el envío'}</p><p className="break-words">{r.reason}</p><p className="text-xs text-muted-foreground">{r.actor_name} · {dateLabel(r.created_at)}</p></li>)}
          {history.adjustments.map((a) => <li key={'a' + a.revision} className="rounded border p-2"><p>{a.level ? 'Ajuste a «' + levelLabels[a.level] + '»' : a.criticality ? 'Sin cambio de nivel' : 'Vuelta al cálculo'}{a.criticality && ' · criticidad ' + criticalityLabels[a.criticality]} · calculado: {levelLabels[a.computed_level]}</p><p className="break-words">{a.reason}</p><p className="text-xs text-muted-foreground">{a.actor_name} · {dateLabel(a.created_at)}</p></li>)}
        </ul>}
    </section>
  </div>;
}
