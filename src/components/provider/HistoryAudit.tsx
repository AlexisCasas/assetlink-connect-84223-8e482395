import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

// ACT-04B: owner-only, read-only. Nothing here imports, classifies with AI or moves the sync cursor.
export type AuditItem = { thread_id: string; subject: string; sender: string; received_at: string; bucket: string; reason: string };
export type AuditPage = { items: AuditItem[]; scanned: number; next_cursor: string | null };
export const auditLabels: Record<string, string> = {
  clear_request: 'Solicitudes claras sin registrar',
  ambiguous: 'Ambiguas sin registrar',
  follow_up: 'Seguimientos sin registrar',
  possible_duplicate: 'Posibles duplicados de una solicitud existente',
  answered_or_operational: 'Cotizadas o en coordinación, sin registrar',
  pending_classification: 'Pendientes de clasificación',
  already_classified: 'Ya clasificadas',
  existing_request: 'Solicitudes existentes',
  not_commercial: 'Sin indicio comercial',
};
const MAX_PAGES = 60;
const lima = (value: string) => new Date(value).toLocaleString('es-PE', { timeZone: 'America/Lima', day: '2-digit', month: '2-digit', year: 'numeric', hour: 'numeric', minute: '2-digit' });

export default function HistoryAudit({ load }: { load: (since: string, cursor: string | null) => Promise<AuditPage> }) {
  const [since, setSince] = useState('2026-12-05');
  const [items, setItems] = useState<AuditItem[]>([]);
  const [state, setState] = useState<'idle' | 'running' | 'done' | 'partial' | 'error'>('idle');
  const running = useRef(false);
  const run = async () => {
    if (running.current) return;
    running.current = true; setState('running'); setItems([]);
    try {
      const all = new Map<string, AuditItem>();
      let cursor: string | null = null;
      for (let page = 0; page < MAX_PAGES; page++) {
        const result: AuditPage = await load(since, cursor);
        for (const item of result.items) all.set(item.thread_id, item);
        setItems([...all.values()]);
        cursor = result.next_cursor;
        if (!cursor) break;
      }
      setState(cursor ? 'partial' : 'done');
    } catch { setState('error'); }
    finally { running.current = false; }
  };
  return <section className="space-y-2" aria-label="Auditoría histórica">
    <p className="text-xs text-muted-foreground">Solo lectura: no crea solicitudes, no usa IA y no cambia la sincronización. La categoría es una primera lectura por reglas.</p>
    <div className="flex flex-wrap items-center gap-2">
      <label className="text-xs" htmlFor="history-since">Desde</label>
      <Input id="history-since" type="date" className="w-44" value={since} onChange={(e) => setSince(e.target.value)} />
      <Button variant="outline" disabled={state === 'running' || !since} onClick={() => void run()}>{state === 'running' ? 'Revisando…' : 'Auditar'}</Button>
    </div>
    {state !== 'idle' && <p role="status" className="text-sm">{items.length} conversaciones revisadas
      {state === 'partial' && ' · resultado parcial: acorta el rango'}{state === 'error' && ' · se interrumpió: resultado incompleto'}{state === 'done' && ' · revisión completa'}</p>}
    {Object.entries(auditLabels).map(([bucket, label]) => {
      const rows = items.filter((i) => i.bucket === bucket);
      return rows.length ? <details key={bucket} className="rounded-md border p-2 text-xs">
        <summary className="cursor-pointer font-medium">{label}: {rows.length}</summary>
        <ul className="mt-2 space-y-1">{rows.map((i) => <li key={i.thread_id}><span className="text-muted-foreground">{lima(i.received_at)} · {i.sender}</span><br />{i.subject}</li>)}</ul>
      </details> : null;
    })}
  </section>;
}
