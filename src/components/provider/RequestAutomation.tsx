import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { supabase } from '@/integrations/supabase/client';
import { alertLabels, parseAutomation, type AutomationStatus } from './romaxAutomation';
import type { Attachment } from './romaxRequestList';

type Rpc = { rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> };
const call = async (name: string, args: Record<string, unknown>) => {
  const { data, error } = await (supabase as unknown as Rpc).rpc(name, args);
  if (error) throw new Error('unavailable');
  return data;
};

/** Null while it is not installed, not allowed or not answering: the screen then stays as before. */
export function useAutomation(organizationId: string, opportunityId: string, allowed: boolean) {
  const [status, setStatus] = useState<AutomationStatus | null>(null);
  const [tick, setTick] = useState(0);
  const refresh = useCallback(() => setTick((n) => n + 1), []);
  useEffect(() => { setStatus(null); }, [organizationId, opportunityId]);
  useEffect(() => {
    if (!allowed) return;
    let active = true;
    const load = () => call('romax_automation_status', { p_org: organizationId, p_op: opportunityId })
      .then((v) => { if (active) setStatus(parseAutomation(v)); })
      .catch(() => { if (active) setStatus(null); });
    void load();
    const timer = window.setInterval(() => void load(), 30000);
    return () => { active = false; window.clearInterval(timer); };
  }, [organizationId, opportunityId, allowed, tick]);
  return { status, refresh };
}

type Props = { organizationId: string; opportunityId: string; attachments: Attachment[]; status: AutomationStatus; onChanged: () => void };

export default function RequestAutomation({ organizationId, opportunityId, attachments, status, onChanged }: Props) {
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(''), [confirming, setConfirming] = useState<string | null>(null);
  const guard = useRef(false);
  if (!status.available) return null;
  const run = async (name: string, args: Record<string, unknown>, done: string) => {
    if (guard.current) return;
    guard.current = true; setBusy(true); setMessage('');
    try { await call(name, args); setMessage(done); setConfirming(null); }
    catch { setMessage('No se pudo completar. Comprueba tus permisos y vuelve a intentarlo.'); }
    finally { guard.current = false; setBusy(false); onChanged(); }
  };
  const toggle = (enabled: boolean) => run('romax_automation_set', { p_org: organizationId, p_enabled: enabled },
    enabled ? 'Lectura automática encendida para tu organización.' : 'Lectura automática apagada. No se toman trabajos nuevos.');
  const names = new Map(attachments.map((a) => [a.id, a.filename]));
  // Only the owner receives a hash, and only for a kept file that predates the activation.
  const approvable = status.enabled ? status.documents.filter((d) => d.state === 'not_admitted' && d.sha256 && names.has(d.attachment_id)) : [];
  return <div className="space-y-2 rounded border p-3 text-sm">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="font-medium">Lectura automática: {status.enabled ? 'encendida' : 'apagada'}</p>
      {status.owner && <Button size="sm" variant={status.enabled ? 'outline' : 'default'} disabled={busy} onClick={() => void toggle(!status.enabled)}>{status.enabled ? 'Apagar' : 'Encender'}</Button>}
    </div>
    <p className="text-xs text-muted-foreground">Escanea y lee los adjuntos recibidos desde que se enciende. No aprueba, guarda ni envía cotizaciones.</p>
    {status.alerts.map((a) => <p key={a} role="alert" className="rounded bg-amber-500/10 p-2">{alertLabels[a]}</p>)}
    {status.owner && approvable.map((d) => <div key={d.attachment_id} className="flex flex-wrap items-center gap-2">
      <span className="break-all">{names.get(d.attachment_id)} · huella {d.sha256!.slice(0, 12)}</span>
      {confirming === d.attachment_id
        ? <><Button size="sm" disabled={busy} onClick={() => void run('romax_automation_admit', { p_org: organizationId, p_op: opportunityId, p_doc: d.attachment_id, p_hash: d.sha256 }, 'Archivo aprobado. Queda en cola.')}>Confirmar lectura de este archivo</Button><Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirming(null)}>Cancelar</Button></>
        : <Button size="sm" variant="outline" disabled={busy} onClick={() => setConfirming(d.attachment_id)}>Leer este archivo</Button>}
    </div>)}
    <p role="status">{message}</p>
  </div>;
}
