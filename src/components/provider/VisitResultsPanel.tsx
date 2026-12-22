// VISIT-02: a person types what the technical visit found. Nothing is read from a file and no price is set.
import { useEffect, useRef, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { dateLabel } from './romaxRequestList';
import { dateText, emptyVisitForm, emptyVisitItem, validateVisitResult, VISIT_ITEM_TYPES, visitItemLabels, type VisitItemType, type VisitResult, type VisitResultForm } from './romaxVisitResults';
import { loadVisitResults, recordVisitResult } from './visitResultsData';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;
const sel = 'h-10 w-full min-w-0 rounded-md border bg-background px-2 text-sm';
const limaToday = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Lima' });

export default function VisitResultsPanel({ organizationId, opportunityId }: { organizationId: string; opportunityId: string }) {
  const [form, setForm] = useState<VisitResultForm>(emptyVisitForm), [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  const [history, setHistory] = useState<VisitResult[] | null>(null), [historyError, setHistoryError] = useState(false), [reload, setReload] = useState(0);
  const request = useRef<{ key: string; id: string } | null>(null), guard = useRef(false), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => {
    const controller = new AbortController();
    setHistoryError(false);
    void (async () => {
      try { const rows = await loadVisitResults(db, organizationId, opportunityId, controller.signal); if (!controller.signal.aborted) setHistory(rows); }
      catch { if (!controller.signal.aborted) setHistoryError(true); }
    })();
    return () => controller.abort();
  }, [organizationId, opportunityId, reload]);

  const patch = (p: Partial<VisitResultForm>) => setForm((f) => ({ ...f, ...p }));
  const patchItem = (n: number, p: Partial<VisitResultForm['items'][number]>) => setForm((f) => ({ ...f, items: f.items.map((x, i) => i === n ? { ...x, ...p } : x) }));
  const save = async () => {
    if (guard.current || !history) return;
    const v = validateVisitResult(form, limaToday());
    if (v.ok === false) { setErrors(v.errors); return; }
    setErrors([]);
    const expected = history[0]?.revision ?? 0;
    guard.current = true; setBusy(true); setMessage('');
    const key = JSON.stringify([expected, v.value]);
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
    try {
      const r = await recordVisitResult(db, { organizationId, opportunityId, expected, requestId: request.current.id, form: v.value });
      if (!alive.current) return;
      if (r.ok === false) { setMessage(r.message); return; }
      request.current = null; setForm(emptyVisitForm()); setMessage('Resultados guardados. Para usarlos, agrégalos al borrador desde el análisis.'); setReload((n) => n + 1);
    } catch { if (alive.current) setMessage('Resultado incierto. Reintenta sin cambiar el formulario para no duplicar el registro.'); }
    finally { guard.current = false; if (alive.current) setBusy(false); }
  };

  return <section className="space-y-3 border-t pt-4 text-sm">
    <h3 className="font-medium">Resultados de la visita</h3>
    <p className="text-muted-foreground">Escribe lo que encontró la visita. Lo que no se pudo medir déjalo en «Pendiente de obtener»: el sistema no completa datos ni asigna precios.</p>
    <fieldset disabled={busy || !history} className="space-y-2">
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="grid gap-1">Fecha de la visita<Input type="date" value={form.visitedOn} max={limaToday()} onChange={(e) => patch({ visitedOn: e.target.value })} /></label>
        <label className="grid gap-1">Quién hizo la visita<Input value={form.technician} maxLength={200} onChange={(e) => patch({ technician: e.target.value })} /></label>
      </div>
      <label className="grid gap-1">Resumen de lo encontrado<Textarea value={form.summary} maxLength={2000} onChange={(e) => patch({ summary: e.target.value })} /></label>
      <label className="grid gap-1">Condiciones del lugar (acceso, seguridad; una por línea)<Textarea value={form.conditions} maxLength={2000} onChange={(e) => patch({ conditions: e.target.value })} /></label>
      <label className="grid gap-1">Pendiente de obtener (una por línea)<Textarea value={form.missing} maxLength={2000} onChange={(e) => patch({ missing: e.target.value })} /></label>
      <div className="space-y-2">
        <p className="font-medium">Partidas observadas (materiales, mano de obra, equipos, servicios)</p>
        {form.items.map((it, n) => <div key={n} className="grid gap-2 rounded border p-2 sm:grid-cols-6">
          <label className="grid gap-1 sm:col-span-1">Tipo<select className={sel} value={it.item_type} onChange={(e) => patchItem(n, { item_type: e.target.value as VisitItemType })}>{VISIT_ITEM_TYPES.map((t) => <option key={t} value={t}>{visitItemLabels[t]}</option>)}</select></label>
          <label className="grid gap-1 sm:col-span-2">Descripción<Input value={it.description} maxLength={300} onChange={(e) => patchItem(n, { description: e.target.value })} /></label>
          <label className="grid gap-1">Cantidad<Input inputMode="decimal" value={it.quantity} onChange={(e) => patchItem(n, { quantity: e.target.value })} /></label>
          <label className="grid gap-1">Unidad<Input value={it.unit_code} maxLength={20} onChange={(e) => patchItem(n, { unit_code: e.target.value })} /></label>
          <div className="flex items-end"><Button type="button" size="sm" variant="ghost" aria-label={'Quitar partida ' + (n + 1)} onClick={() => setForm((f) => ({ ...f, items: f.items.filter((_, i) => i !== n) }))}><Trash2 className="h-4 w-4" /></Button></div>
          <label className="grid gap-1 sm:col-span-6">Nota (opcional)<Input value={it.note} maxLength={500} onChange={(e) => patchItem(n, { note: e.target.value })} /></label>
        </div>)}
        <Button type="button" size="sm" variant="outline" onClick={() => setForm((f) => ({ ...f, items: [...f.items, emptyVisitItem()] }))}><Plus className="mr-1 h-4 w-4" />Agregar partida</Button>
      </div>
      {errors.length > 0 && <ul role="alert" className="list-disc pl-5">{errors.map((e) => <li key={e}>{e}</li>)}</ul>}
      <Button size="sm" onClick={() => void save()}>Guardar resultados</Button>
    </fieldset>
    {message && <p role="status">{message}</p>}
    <div className="space-y-2">
      <h4 className="font-medium">Resultados registrados</h4>
      {historyError ? <p role="alert">Resultados no disponibles en este ambiente.</p> : !history ? <p role="status">Cargando…</p>
        : !history.length ? <p className="text-muted-foreground">Todavía no hay resultados.</p>
        : <ul className="space-y-2">{history.map((h) => <li key={h.revision} className="rounded border p-2">
          <p className="break-words">Visita del {dateText(h.visited_on)} · {h.technician}: {h.summary}</p>
          <p className="text-xs text-muted-foreground">{h.items.length} partida(s) · registrado por {h.actor_name} · {dateLabel(h.created_at)} (revisión {h.revision})</p></li>)}</ul>}
    </div>
  </section>;
}
