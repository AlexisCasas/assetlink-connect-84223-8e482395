// ROMAX-RESP-01A: who is commercially responsible, and why an expired request was not quoted.
import { useEffect, useRef, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { collectPages, dateLabel, type Opportunity } from './romaxRequestList';
import type { Snapshot } from './romaxEnrichment';
import type { WriteResult } from './priorityData';
import {
  assignResponsible, assignmentColumns, expiredUnquoted, hasReason, notQuotedColumns, recordNotQuoted,
  type Assignment, type NotQuoted, type Responsibility,
} from './romaxResponsibility';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;
type Props = { organizationId: string; opportunity: Opportunity; snapshot: Snapshot | undefined; data: Responsibility; onSaved: () => Promise<unknown> };

export default function ResponsibilityPanel({ organizationId, opportunity: o, snapshot, data, onSaved }: Props) {
  const assignment = data.assignments?.get(o.id), record = data.notQuoted?.get(o.id);
  const [member, setMember] = useState(assignment?.member_id ?? ''), [note, setNote] = useState(''), [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  const [history, setHistory] = useState<{ assignments: Assignment[]; reasons: NotQuoted[] } | null>(null);
  const [failed, setFailed] = useState(false);
  // One key per decision, reused if the same save is retried.
  const attempt = useRef<{ fingerprint: string; id: string }>({ fingerprint: '', id: '' });

  useEffect(() => {
    const controller = new AbortController();
    setHistory(null); setFailed(false);
    const read = <T,>(table: string, columns: string) => collectPages<T & { id: string }>((from, to) => db.from(table)
      .select('id:revision,' + columns, { count: 'exact' }).eq('organization_id', organizationId).eq('opportunity_id', o.id)
      .order('revision', { ascending: false }).range(from, to).abortSignal(controller.signal), controller.signal);
    void (async () => {
      try {
        const [assignments, reasons] = await Promise.all([
          read<Assignment>('romax_responsible_events', assignmentColumns), read<NotQuoted>('romax_not_quoted_events', notQuotedColumns),
        ]);
        if (!controller.signal.aborted) setHistory({ assignments, reasons });
      } catch { if (!controller.signal.aborted) setFailed(true); }
    })();
    return () => controller.abort();
  }, [organizationId, o.id, assignment?.revision, record?.revision]);

  const run = async (fingerprint: string, write: (requestId: string) => Promise<WriteResult>, clear: () => void) => {
    if (attempt.current.fingerprint !== fingerprint) attempt.current = { fingerprint, id: crypto.randomUUID() };
    setBusy(true); setMessage('');
    try {
      const r = await write(attempt.current.id);
      if (r.ok === false) { setMessage(r.message); return; }
      attempt.current = { fingerprint: '', id: '' };
      if (r.outcome === 'status_locked') setMessage('El estado actual de la solicitud no permite este registro. Actualiza para revisarlo.');
      else { clear(); setMessage('Guardado.'); }
      await onSaved();
    } catch { setMessage('No se pudo guardar. Vuelve a intentarlo.'); }
    finally { setBusy(false); }
  };
  const assign = () => {
    const expected = assignment?.revision ?? 0;
    void run(JSON.stringify(['assign', expected, member, note.trim()]), (requestId) => assignResponsible(db, {
      organizationId, opportunityId: o.id, expected, requestId, member: member || null, note: note.trim(),
    }), () => setNote(''));
  };
  const explain = (action: 'recorded' | 'cleared') => {
    const expected = record?.revision ?? 0;
    void run(JSON.stringify(['reason', expected, action, reason.trim()]), (requestId) => recordNotQuoted(db, {
      organizationId, opportunityId: o.id, expected, requestId, action, reason: reason.trim(),
    }), () => setReason(''));
  };

  const current = assignment?.member_id ?? null;
  const stale = !!current && !!data.candidates && !data.candidates.some((c) => c.member_id === current);
  const expired = expiredUnquoted(o, snapshot, new Date());
  const explained = hasReason(record, snapshot);
  return <div className="space-y-4">
    <section className="space-y-2">
      <h3 className="font-medium">Responsable comercial</h3>
      <p className="text-sm text-muted-foreground">Quien da seguimiento a la cotización. No es el técnico de una visita.</p>
      {!data.assignments || !data.candidates ? <p role="status" className="text-sm text-muted-foreground">Asignación no disponible en este ambiente.</p>
        : <fieldset disabled={busy} className="space-y-2">
          <p className="break-words text-sm">{current ? `${assignment!.member_name} · asignado por ${assignment!.actor_name} el ${dateLabel(assignment!.created_at)}` : 'Sin responsable'}</p>
          {stale && <p role="alert" className="text-sm text-destructive">Esta persona ya no puede ser responsable. Asigna otra.</p>}
          <label className="grid gap-1 text-sm">Responsable
            <select className="h-10 w-full min-w-0 rounded-md border bg-background px-2 text-sm" value={member} onChange={(e) => setMember(e.target.value)}>
              <option value="">Sin responsable</option>
              {stale && <option value={current!} disabled>{assignment!.member_name} (inactivo)</option>}
              {data.candidates.map((c) => <option key={c.member_id} value={c.member_id}>{c.name}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-sm">Nota (opcional)<Textarea value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} /></label>
          <Button size="sm" disabled={member === (current ?? '')} onClick={assign}>Guardar responsable</Button>
        </fieldset>}
    </section>

    <section className="space-y-2">
      <h3 className="font-medium">Motivo de no cotizar</h3>
      {!data.notQuoted ? <p role="status" className="text-sm text-muted-foreground">Registro de motivos no disponible en este ambiente.</p>
        : <fieldset disabled={busy} className="space-y-2">
          {record?.action === 'recorded' && <p className="break-words text-sm">{explained ? 'Registrado' : 'Registrado para un plazo anterior'} por {record.actor_name} el {dateLabel(record.created_at)}: {record.reason}</p>}
          {!expired && record?.action !== 'recorded' ? <p className="text-sm text-muted-foreground">Solo se registra cuando el plazo revisado venció y la cotización no se envió.</p> : <>
            <label className="grid gap-1 text-sm">{expired ? 'Motivo' : 'Motivo para anular el registro'}<Textarea value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} /></label>
            <div className="flex flex-wrap gap-2">
              {expired && <Button size="sm" disabled={reason.trim().length < 3} onClick={() => explain('recorded')}>{explained ? 'Corregir motivo' : 'Registrar motivo'}</Button>}
              {record?.action === 'recorded' && <Button size="sm" variant="outline" disabled={reason.trim().length < 3} onClick={() => explain('cleared')}>Anular registro</Button>}
            </div>
            <p className="text-sm text-muted-foreground">Registrar el motivo no cambia el estado de la solicitud.</p>
          </>}
        </fieldset>}
    </section>
    {message && <p role="status" className="text-sm">{message}</p>}

    <section className="space-y-2">
      <h3 className="font-medium">Historial</h3>
      {failed ? <p role="alert" className="text-sm">No se pudo leer el historial.</p>
        : !history ? <p role="status" className="text-sm">Cargando historial…</p>
          : !history.assignments.length && !history.reasons.length ? <p className="text-sm text-muted-foreground">Sin registros todavía.</p>
            : <ul className="space-y-2 text-sm">
              {history.assignments.map((a) => <li key={'a' + a.revision} className="rounded border p-2"><p className="break-words">{a.member_name ? 'Responsable: ' + a.member_name : 'Quedó sin responsable'}{a.note && ' · ' + a.note}</p><p className="text-xs text-muted-foreground">{a.actor_name} · {dateLabel(a.created_at)}</p></li>)}
              {history.reasons.map((r) => <li key={'r' + r.revision} className="rounded border p-2"><p className="break-words">{r.action === 'recorded' ? 'No cotizada' : 'Motivo anulado'}: {r.reason}</p><p className="text-xs text-muted-foreground">{r.actor_name} · {dateLabel(r.created_at)}</p></li>)}
            </ul>}
    </section>
  </div>;
}
