import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  actionLabels, bulkReviewIds, privacyWarnings, criterionLabels, criterionText, errorText, intentLabels, intentName, kindLabels, pauseText, percent,
  statusLabels, suggestedCreate, usd, verdictLabels,
} from './shadowEvaluation';
import { useConfirmDialog } from './useConfirmDialog';

type Run = { id: string; kind: keyof typeof kindLabels; status: keyof typeof statusLabels; seed: string; window_start: string; window_end: string; total: number; labelled: number; classified: number };
type Overview = { runs: Run[]; budget: { limit_usd: number; spent_usd: number } };
type Item = { id: string; position: number; received_at?: string; label: { intent: string; should_create: boolean } | null };
type Mail = { complete: boolean; review_digest: string; messages: { is_target: boolean; own: boolean; sender_domain: string; received_at: string; subject: string; body: string }[] };
type Binary = { falsePositives: number; falseNegatives: number; precision: number | null; recall: number | null };
type Report = {
  model: string; prompt_version: string;
  metrics: {
    total: number; notEvaluable: number; pending: number; corrections: number; ai: Binary; aiBlind: Binary; rules: Binary;
    confusion: Record<string, Record<string, number>>;
    usage: { inputTokens: number; outputTokens: number; costUsd: number; averageLatencyMs: number | null };
    criteria: { key: string; target: number; value: number | null; met: boolean }[];
    verdict: keyof typeof verdictLabels;
  };
  disagreements: { item_id: string; position: number; human: string; ai: string | null; rules: string; would_action: string | null; sender_status: string; excerpt: string | null; note: string | null }[];
};

const selectClass = 'h-10 w-full rounded-md border bg-background px-3 text-sm';
const day = (value: string) => new Date(value).toLocaleDateString('es-PE', { timeZone: 'America/Lima' });

export default function ShadowEvaluationPanel({ organizationId }: { organizationId: string }) {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [runId, setRunId] = useState('');
  const [items, setItems] = useState<Item[]>([]);
  const [itemId, setItemId] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [filter, setFilter] = useState('pending');
  const [bulkIntent, setBulkIntent] = useState('');
  const [summaries, setSummaries] = useState<Record<string, Mail>>({});
  const [reviewed, setReviewed] = useState<string[]>([]);
  const [opened, setOpened] = useState<string[]>([]);
  const [exceptions, setExceptions] = useState<string[]>([]);
  const [expandAll, setExpandAll] = useState(false);
  const [privacyFilter, setPrivacyFilter] = useState('all');
  const [mail, setMail] = useState<Mail | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [intent, setIntent] = useState('');
  const [create, setCreate] = useState<boolean | null>(null);
  const [note, setNote] = useState('');
  const [kind, setKind] = useState<Run['kind']>('pilot');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState('');
  const { confirm, dialog } = useConfirmDialog();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const call = useCallback(async <T,>(action: string, extra: Record<string, unknown> = {}): Promise<T> => {
    const { data, error: failure } = await supabase.functions.invoke('romax-gmail-ai-shadow', { body: { organization_id: organizationId, action, ...extra } });
    if (failure) {
      let code = '';
      try { code = (await (failure as { context?: Response }).context?.json())?.error ?? ''; } catch { /* no readable body */ }
      throw new Error(code);
    }
    return data as T;
  }, [organizationId]);

  const work = useCallback(async (message: string, task: () => Promise<void>) => {
    setBusy(message); setError('');
    try { await task(); }
    catch (failure) { if (mounted.current) setError(errorText(failure instanceof Error ? failure.message : '')); }
    finally { if (mounted.current) setBusy(''); }
  }, []);

  const refresh = useCallback(async () => { const data = await call<Overview>('overview'); if (mounted.current) setOverview(data); }, [call]);
  useEffect(() => { void work('Cargando evaluaciones…', refresh); }, [work, refresh]);

  const run = overview?.runs.find((r) => r.id === runId);

  const showItem = async (id: string, current: Item[]) => {
    const data = await call<Mail>('item', { item_id: id });
    const saved = current.find((i) => i.id === id)?.label;
    setItemId(id); setMail(data); setIntent(saved?.intent ?? ''); setCreate(saved?.should_create ?? null); setNote('');
  };
  const closeItem = () => { setItemId(''); setMail(null); };
  const openRun = (selected: Run) => work('Abriendo evaluación…', async () => {
    setSelected([]); setSummaries({}); setReviewed([]); setOpened([]); setExceptions([]); setExpandAll(false); setPrivacyFilter('all'); setRunId(selected.id); setReport(null); closeItem(); setNotice(''); setItems([]);
    if (selected.status === 'review' || selected.status === 'closed') setReport(await call<Report>('report', { run_id: selected.id }));
    if (selected.status !== 'sampling') setItems((await call<{ items: Item[] }>('items', { run_id: selected.id })).items);
  });

  const createRun = () => work('Creando evaluación…', async () => {
    // Dates are whole days in Lima.
    const created = await call<{ run_id: string }>('create', { kind, from: `${from}T00:00:00-05:00`, to: `${to}T23:59:59-05:00` });
    await refresh();
    setSelected([]); setSummaries({}); setReviewed([]); setOpened([]); setExceptions([]); setExpandAll(false); setPrivacyFilter('all'); setRunId(created.run_id); setItems([]); setReport(null); closeItem();
  });

  const prepare = () => work('Seleccionando correos…', async () => {
    let done = false;
    while (!done && mounted.current) {
      const step = await call<{ total: number; done: boolean; reviewed: number; pool: number }>('sample', { run_id: runId });
      done = step.done;
      setBusy(`Seleccionando correos… ${step.total} elegidos, ${step.reviewed} de ${step.pool} conversaciones revisadas`);
      if (done && step.total === 0) setNotice('No se encontraron correos recibidos en ese rango.');
    }
    await refresh();
    setItems((await call<{ items: Item[] }>('items', { run_id: runId })).items);
  });

  const loadSummaries = () => work('Cargando correos para revisión…', async () => {
    for (const item of items) {
      if (!mounted.current) break;
      if (summaries[item.id]) continue;
      const data = await call<Mail>('item', { item_id: item.id });
      setSummaries((old) => ({ ...old, [item.id]: data }));
    }
  });
  const bulkLabel = () => work('Guardando etiquetas seleccionadas…', async () => {
    const eligible = items.filter((i) => selected.includes(i.id) && !i.label && reviewed.includes(i.id));
    if (!bulkIntent || !eligible.length) return;
    if (!await confirm('¿Guardar ' + eligible.length + ' etiquetas? Las etiquetas existentes se conservan.')) return;
    try {
      for (const item of eligible) {
        await call('label', { item_id: item.id, intent: bulkIntent, should_create: suggestedCreate(bulkIntent), note: '' });
        setSelected((old) => old.filter((id) => id !== item.id));
      }
    } finally {
      setItems((await call<{ items: Item[] }>('items', { run_id: runId })).items);
      await refresh();
    }
  });
  const classify = () => work('La IA está clasificando. Los resultados siguen ocultos…', async () => {
    if (items.length === 0 || items.some((i) => !reviewed.includes(i.id))) return;
    if (!await confirm('Confirmo que revisé el contenido enmascarado de toda la muestra. ¿Enviar a IA?')) return;
    try {
      for (const item of items) {
        if (!mounted.current) break;
        const digest = summaries[item.id]?.review_digest;
        if (!digest) throw new Error('privacy_review_required');
        const step = await call<{ classified: number; remaining: number; paused: string | null }>('classify', {
          run_id: runId, item_id: item.id, review_digest: digest,
        });
        setBusy(`La IA está clasificando. Faltan ${step.remaining}; los resultados siguen ocultos…`);
        if (step.paused) { setNotice(pauseText[step.paused] ?? 'La clasificación se detuvo.'); break; }
        if (step.remaining === 0) break;
      }
    } catch (failure) {
      if (failure instanceof Error && failure.message === 'privacy_content_changed') {
        setReviewed([]); setOpened([]); setExceptions([]); setExpandAll(false); setPrivacyFilter('all'); setSummaries({}); setSelected([]);
      }
      throw failure;
    } finally { await refresh(); }
    if (run && run.status !== 'labeling') setReport(await call<Report>('report', { run_id: runId }));
  });

  const label = () => work('Guardando etiqueta…', async () => {
    if (!intent || create === null) return;
    await call('label', { item_id: itemId, intent, should_create: create, note });
    const updated = items.map((i) => i.id === itemId ? { ...i, label: { intent, should_create: create } } : i);
    setItems(updated);
    await refresh();
    if (run?.status === 'review') { closeItem(); setReport(await call<Report>('report', { run_id: runId })); return; }
    const next = updated.find((i) => !i.label);
    if (next) await showItem(next.id, updated);
    else { closeItem(); setNotice('Terminaste de etiquetar. Ya puedes ver los resultados.'); }
  });

  const reveal = () => work('Preparando resultados…', async () => {
    if (!await confirm('Al ver los resultados termina el etiquetado a ciegas. ¿Continuar?')) return;
    await call('reveal', { run_id: runId });
    await refresh();
    setReport(await call<Report>('report', { run_id: runId }));
  });
  const close = () => work('Cerrando evaluación…', async () => {
    if (!await confirm('Una evaluación cerrada ya no admite correcciones. ¿Cerrarla?')) return;
    await call('close', { run_id: runId });
    closeItem();
    await refresh();
  });
  const promote = (id: string) => work('Guardando ejemplo…', async () => {
    const saved = await call<{ dataset_version: number }>('promote', { item_id: id });
    setNotice(`Corrección guardada como ejemplo validado (versión ${saved.dataset_version}).`);
  });

  const warningsFor = (id: string) => summaries[id] ? privacyWarnings(summaries[id]) : [];
  const visible = items.filter(i => (filter === 'all' || (filter === 'pending' ? !i.label : !!i.label))
    && (privacyFilter === 'all' || (privacyFilter === 'exceptions' ? exceptions.includes(i.id) || warningsFor(i.id).length > 0 : !reviewed.includes(i.id))));
  const eligibleReview = bulkReviewIds(visible.map(i => i.id).filter(id => !exceptions.includes(id)), opened, reviewed, summaries);
  const bulkPrivacy = async () => {
    if (!eligibleReview.length || !await confirm('Confirmo que leí el contenido enmascarado de los ' + eligibleReview.length + ' correos abiertos seleccionados, y no encontré datos personales residuales. Los correos con alertas o excepciones quedan fuera. ¿Confirmar revisión?')) return;
    setReviewed(old => [...new Set([...old, ...eligibleReview])]);
  };
  const nextUnlabelled = items.find((i) => !i.label);
  const position = items.find((i) => i.id === itemId)?.position;

  return <div className="min-w-0 space-y-4">
    {dialog}
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0">
        <h2 className="text-lg font-semibold">Evaluación de la IA (modo sombra)</h2>
        <p className="text-sm text-muted-foreground">Compara la clasificación de la IA con tu criterio. No crea ni modifica solicitudes, alertas ni la cola comercial.</p>
      </div>
      <Button variant="outline" size="sm" disabled={!!busy} onClick={() => void work('Actualizando…', refresh)}><RefreshCw className="mr-2 h-4 w-4" />Actualizar</Button>
    </div>
    {busy && <p role="status" className="text-sm text-muted-foreground">{busy}</p>}
    {error && <p role="alert" className="rounded-md border border-destructive p-3 text-sm">{error}</p>}
    {notice && <p role="status" className="rounded-md border p-3 text-sm">{notice}</p>}

    {overview && <>
      <p className="text-xs text-muted-foreground">Gasto de IA en evaluaciones: {usd(overview.budget.spent_usd)} de {usd(overview.budget.limit_usd)}.</p>
      <Card><CardContent className="grid gap-3 p-3 sm:grid-cols-2 lg:grid-cols-4 lg:items-end">
        <label className="grid gap-1 text-xs text-muted-foreground">Tipo<select className={selectClass} value={kind} onChange={(e) => setKind(e.target.value as Run['kind'])}>{Object.entries(kindLabels).map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
        <label className="grid gap-1 text-xs text-muted-foreground">Correos desde<Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="grid gap-1 text-xs text-muted-foreground">Correos hasta<Input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <Button disabled={!!busy || !from || !to || from > to} onClick={() => void createRun()}>Nueva evaluación</Button>
      </CardContent></Card>
      {overview.runs.length === 0 && <p className="text-sm text-muted-foreground">Todavía no hay evaluaciones. Empieza con un piloto.</p>}
      <ul className="space-y-2">{overview.runs.map((r) => <li key={r.id}>
        <button type="button" aria-pressed={r.id === runId} disabled={!!busy} onClick={() => void openRun(r)} className="w-full rounded-lg border bg-card p-3 text-left text-sm hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-primary">
          <span className="flex flex-wrap items-center gap-2"><strong>{kindLabels[r.kind]}</strong><Badge variant="secondary">{statusLabels[r.status]}</Badge></span>
          <span className="block text-xs text-muted-foreground">Correos del {day(r.window_start)} al {day(r.window_end)} · {r.total} seleccionados · {r.labelled} etiquetados · {r.classified} clasificados por la IA</span>
        </button>
      </li>)}</ul>
    </>}

    {(run?.status === 'labeling' || run?.status === 'review') && <Card><CardContent className="space-y-3 p-3">
      <h3 className="font-semibold">Bandeja de etiquetado y revisión de privacidad</h3>
      <p className="text-xs text-muted-foreground">Lee el contenido completo de cada conversación antes de confirmar su privacidad y seleccionar una etiqueta. No se muestran resultados de IA. Las etiquetas existentes se conservan.</p>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" disabled={!!busy} onClick={() => void loadSummaries()}>Cargar contenido enmascarado</Button>
        <select aria-label="Filtro de correos" value={filter} onChange={(e) => setFilter(e.target.value)} className="rounded border p-2 text-sm"><option value="pending">Pendientes</option><option value="labelled">Etiquetados</option><option value="all">Todos</option></select>
        <select aria-label="Clasificación masiva" value={bulkIntent} onChange={(e) => setBulkIntent(e.target.value)} className="rounded border p-2 text-sm"><option value="">Clasificación masiva</option>{Object.entries(intentLabels).map(([v,t]) => <option key={v} value={v}>{t}</option>)}</select>
        <Button disabled={!!busy || !bulkIntent || !selected.length} onClick={() => void bulkLabel()}>Guardar selección ({selected.length})</Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Filtro de privacidad" value={privacyFilter} onChange={e => setPrivacyFilter(e.target.value)} className="rounded border p-2 text-sm"><option value="all">Toda privacidad</option><option value="pending">Sin revisar</option><option value="exceptions">Alertas y excepciones</option></select>
        <Button variant="outline" disabled={!!busy || !visible.length} onClick={() => { setExpandAll(v => !v); if (!expandAll) setOpened(old => [...new Set([...old, ...visible.filter(i => !!summaries[i.id]).map(i => i.id)])]); }}>{expandAll ? 'Plegar correos' : 'Expandir correos visibles'}</Button>
        <Button disabled={!!busy || !eligibleReview.length} onClick={() => void bulkPrivacy()}>Confirmar revisión masiva ({eligibleReview.length})</Button>
        <span className="text-xs text-muted-foreground">Alertas o excepciones: {items.filter(i => exceptions.includes(i.id) || warningsFor(i.id).length > 0).length}. Las alertas son orientativas; lee el contenido antes de aprobar.</span>
      </div>
      <p className="text-xs">Privacidad revisada: {reviewed.length}/{items.length}. Para revisar etiquetas existentes, usa el filtro Todos.</p>
      <div className="overflow-x-auto"><table className="w-full text-sm text-left"><thead><tr><th className="p-2">Seleccionar</th><th>Correo / contenido</th><th>Etiqueta</th><th>Privacidad</th></tr></thead><tbody>
        {visible.map((i) => <tr key={i.id} className="border-t align-top">
          <td className="p-2"><input aria-label={'Seleccionar correo ' + i.position} type="checkbox" disabled={!!busy || !!i.label || !reviewed.includes(i.id)} checked={selected.includes(i.id)} onChange={(e) => setSelected((old) => e.target.checked ? [...old, i.id] : old.filter((id) => id !== i.id))}/></td>
          <td className="p-2"><details key={String(expandAll)} open={expandAll || undefined} onToggle={e => { if (e.currentTarget.open && summaries[i.id]) setOpened(old => old.includes(i.id) ? old : [...old,i.id]); }}><summary className="cursor-pointer">{i.position}. {summaries[i.id]?.messages.find((m) => m.is_target)?.subject || 'Correo seleccionado'} {i.received_at && day(i.received_at)}</summary>
            {!summaries[i.id] && <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void work('Cargando correo…', async () => { const data = await call<Mail>('item', { item_id: i.id }); setSummaries((old) => ({ ...old, [i.id]: data })); setOpened(old => [...new Set([...old,i.id])]); })}>Cargar contenido</Button>}
            {warningsFor(i.id).length > 0 && <p className="text-destructive text-xs">{warningsFor(i.id).join(' · ')}. Revisar individualmente.</p>}
            {summaries[i.id] && !summaries[i.id].complete && <p className="text-destructive">Conversación limitada: revisa el texto disponible; únicamente este extracto podrá enviarse.</p>}
            {summaries[i.id]?.messages.map((m,j) => <article key={j} className={'border rounded p-2 my-2 ' + (m.is_target ? 'border-primary' : '')}><p>{m.is_target ? 'Mensaje a etiquetar' : 'Contexto'} · {m.sender_domain}</p><strong>{m.subject}</strong><p className="whitespace-pre-wrap break-words">{m.body}</p></article>)}
          </details>{!i.label && <Button variant="ghost" size="sm" disabled={!!busy} onClick={() => void work('Abriendo correo…', () => showItem(i.id, items))}>Etiquetar individualmente</Button>}</td>
          <td className="p-2">{i.label ? intentName(i.label.intent) : 'Pendiente'}</td>
          <td className="p-2"><label><input type="checkbox" disabled={!!busy || !summaries[i.id]?.review_digest || !opened.includes(i.id) || exceptions.includes(i.id)} checked={reviewed.includes(i.id)} onChange={async (e) => { const checked = e.target.checked; if (checked && warningsFor(i.id).length && !await confirm("Este correo tiene alertas. Confirma únicamente si revisaste el texto y no contiene datos personales residuales.")) return; setReviewed((old) => checked ? [...old,i.id] : old.filter((id) => id !== i.id)); if (!checked) setSelected((old) => old.filter((id) => id !== i.id)); }}/> Revisado</label><label className="block text-xs"><input type="checkbox" disabled={!!busy || !summaries[i.id]} checked={exceptions.includes(i.id)} onChange={e => { setExceptions(old => e.target.checked ? [...new Set([...old,i.id])] : old.filter(id => id !== i.id)); if (e.target.checked) { setReviewed(old => old.filter(id => id !== i.id)); setSelected(old => old.filter(id => id !== i.id)); } }}/> Requiere corrección</label></td>
        </tr>)}
      </tbody></table></div>
    </CardContent></Card>}
    {run && <div className="flex flex-wrap gap-2">
      {run.status === 'sampling' && <Button disabled={!!busy} onClick={() => void prepare()}>Preparar muestra</Button>}
      {run.status === 'labeling' && nextUnlabelled && <Button disabled={!!busy} onClick={() => void work('Abriendo correo…', () => showItem(nextUnlabelled.id, items))}>Etiquetar siguiente</Button>}
      {(run.status === 'labeling' || run.status === 'review') && run.classified < run.total && <Button variant="outline" disabled={!!busy || run.labelled < run.total || items.length !== run.total || reviewed.length !== run.total} onClick={() => void classify()}>Ejecutar IA sin ver resultados</Button>}
      {run.status === 'labeling' && <Button variant="outline" disabled={!!busy || run.total === 0 || run.labelled < run.total || run.classified < run.total} onClick={() => void reveal()}>Ver resultados</Button>}
      {run.status === 'review' && <Button variant="outline" disabled={!!busy} onClick={() => void close()}>Cerrar evaluación</Button>}
    </div>}

    {mail && <Card><CardContent className="space-y-3 p-3">
      <p className="text-sm font-medium">Correo {position} de {items.length}. Etiqueta el mensaje destacado.</p>
      <p className="text-xs text-muted-foreground">Los nombres de personas, direcciones exactas, correos, teléfonos y documentos de identidad se ocultan; revisa que no se haya escapado alguno.{!mail.complete && ' La conversación se muestra incompleta.'}</p>
      {mail.messages.map((m, index) => <article key={index} className={'min-w-0 rounded-md border p-3 text-sm ' + (m.is_target ? 'border-primary' : 'opacity-70')}>
        <p className="text-xs text-muted-foreground">{m.own ? 'Enviado por ROMAX' : `Remitente @${m.sender_domain}`} · {day(m.received_at)}{m.is_target && ' · Mensaje a etiquetar'}</p>
        <p className="break-words font-medium">{m.subject || 'Sin asunto'}</p>
        <p className="mt-1 max-h-72 overflow-y-auto whitespace-pre-wrap break-words">{m.body || 'Sin texto'}</p>
      </article>)}
      <div className="space-y-1.5"><Label htmlFor="shadow-intent">¿Qué es este correo?</Label>
        <select id="shadow-intent" className={selectClass} value={intent} onChange={(e) => { setIntent(e.target.value); setCreate(e.target.value ? suggestedCreate(e.target.value) : null); }}>
          <option value="">Elige una opción</option>{Object.entries(intentLabels).map(([v, t]) => <option key={v} value={v}>{t}</option>)}
        </select></div>
      <fieldset className="flex flex-wrap items-center gap-4 text-sm" disabled={intent === 'not_evaluable'}>
        <legend className="mb-1 font-medium">¿Debe crear una oportunidad nueva?</legend>
        <label className="flex items-center gap-2"><input type="radio" name="shadow-create" checked={create === true} onChange={() => setCreate(true)} />Sí</label>
        <label className="flex items-center gap-2"><input type="radio" name="shadow-create" checked={create === false} onChange={() => setCreate(false)} />No</label>
      </fieldset>
      <div className="space-y-1.5"><Label htmlFor="shadow-note">Comentario (opcional)</Label><Textarea id="shadow-note" rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></div>
      <div className="flex flex-wrap gap-2"><Button disabled={!!busy || !intent || create === null} onClick={() => void label()}>Guardar</Button><Button variant="outline" disabled={!!busy} onClick={closeItem}>Salir</Button></div>
    </CardContent></Card>}

    {report && !mail && <div className="space-y-3">
      <p className="text-base font-semibold">{verdictLabels[report.metrics.verdict]}</p>
      <div className="overflow-x-auto rounded-lg border"><table className="w-full text-left text-sm">
        <thead className="border-b bg-muted/50 text-xs text-muted-foreground"><tr><th scope="col" className="p-2">Criterio</th><th scope="col" className="p-2">Resultado</th><th scope="col" className="p-2">Exigido</th><th scope="col" className="p-2">Estado</th></tr></thead>
        <tbody>{report.metrics.criteria.map((c) => <tr key={c.key} className="border-b last:border-b-0"><td className="p-2">{criterionLabels[c.key]}</td><td className="p-2">{criterionText(c).value}</td><td className="p-2">{criterionText(c).target}</td><td className="p-2">{c.met ? 'Cumple' : 'No cumple'}</td></tr>)}</tbody>
      </table></div>
      <div className="overflow-x-auto rounded-lg border"><table className="w-full text-left text-sm">
        <thead className="border-b bg-muted/50 text-xs text-muted-foreground"><tr><th scope="col" className="p-2">Detección de solicitudes</th><th scope="col" className="p-2">Recall</th><th scope="col" className="p-2">Precisión</th><th scope="col" className="p-2">Falsos positivos</th><th scope="col" className="p-2">Falsos negativos</th></tr></thead>
        <tbody>{([['IA', report.metrics.ai], ['IA, solo etiquetas a ciegas', report.metrics.aiBlind], ['Reglas actuales', report.metrics.rules]] as [string, Binary][]).map(([name, b]) => <tr key={name} className="border-b last:border-b-0"><th scope="row" className="p-2 font-medium">{name}</th><td className="p-2">{percent(b.recall)}</td><td className="p-2">{percent(b.precision)}</td><td className="p-2">{b.falsePositives}</td><td className="p-2">{b.falseNegatives}</td></tr>)}</tbody>
      </table></div>
      <details className="rounded-lg border p-3 text-sm"><summary className="cursor-pointer font-medium">Matriz de confusión</summary>
        <ul className="mt-2 space-y-1">{Object.entries(report.metrics.confusion).flatMap(([human, row]) => Object.entries(row).map(([predicted, count]) => <li key={human + predicted}>Persona: {intentName(human)} → IA: {intentName(predicted)}: <strong>{count}</strong></li>))}</ul>
      </details>
      <p className="text-xs text-muted-foreground">Modelo {report.model}, instrucciones {report.prompt_version}. {report.metrics.usage.inputTokens} tokens de entrada, {report.metrics.usage.outputTokens} de salida, {usd(report.metrics.usage.costUsd)}. {report.metrics.pending} sin clasificar, {report.metrics.notEvaluable} no evaluables, {report.metrics.corrections} etiquetas corregidas.</p>
      <h3 className="font-semibold">Desacuerdos ({report.disagreements.length})</h3>
      {run?.status === 'review' && report.disagreements.length > 0 && <p className="text-xs text-muted-foreground">Para anotar cómo mejorar las instrucciones de la IA, usa «Corregir etiqueta» y escribe un comentario. Si tu etiqueta era correcta, no la cambies.</p>}
      <ul className="space-y-2">{report.disagreements.map((d) => <li key={d.item_id} className="rounded-lg border p-3 text-sm">
        <p>Correo {d.position}. Persona: <strong>{intentName(d.human)}</strong>. IA: <strong>{intentName(d.ai)}</strong>. Reglas: {intentName(d.rules)}.</p>
        <p className="text-xs text-muted-foreground">{d.would_action ? actionLabels[d.would_action] : 'Sin decisión'}{d.sender_status !== 'authenticated' && ' · Remitente no autenticado'}</p>
        {d.excerpt && <p className="mt-1 break-words text-xs italic">“{d.excerpt}”</p>}
        {d.note && <p className="mt-1 break-words text-xs">Comentario: {d.note}</p>}
        <div className="mt-2 flex flex-wrap gap-2">
          {run?.status === 'review' && <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void work('Abriendo correo…', () => showItem(d.item_id, items))}>Corregir etiqueta</Button>}
          {run?.kind === 'pilot' && <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void promote(d.item_id)}>Guardar como ejemplo</Button>}
        </div>
      </li>)}</ul>
    </div>}
  </div>;
}
