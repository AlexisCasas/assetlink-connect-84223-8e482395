// VISIT-02: copies the latest visit result into the unsaved analysis draft. Saving stays with the person.
import { useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import type { Draft } from './romaxDocumentAnalysis';
import { addVisitResults, type Skipped } from './romaxVisitResults';
import { loadVisitResults } from './visitResultsData';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;
export default function VisitResultsImport({ org, op, draft, disabled, onApply }: { org: string; op: string; draft: Draft; disabled: boolean; onApply: (draft: Draft) => void }) {
  const [busy, setBusy] = useState(false), [message, setMessage] = useState(''), [skipped, setSkipped] = useState<Skipped[]>([]);
  const add = async () => {
    setBusy(true); setMessage(''); setSkipped([]);
    try {
      const rows = await loadVisitResults(db, org, op, new AbortController().signal);
      if (!rows.length) { setMessage('Todavía no hay resultados de visita registrados.'); return; }
      const result = addVisitResults(draft, rows[0]);
      if (result.added) onApply(result.draft);
      setSkipped(result.skipped);
      setMessage(result.added ? result.added + ' dato(s) agregados al borrador. Nada se guarda hasta pulsar «Guardar análisis», que crea una versión nueva.' : 'No había datos nuevos para agregar.');
    } catch { setMessage('No se pudieron consultar los resultados de la visita.'); }
    finally { setBusy(false); }
  };
  return <Card><CardHeader><CardTitle className="text-base">Resultados de la visita técnica</CardTitle>
    <CardDescription>Agrega al borrador lo que registró la visita. No reemplaza lo que ya está escrito, no inventa cantidades y no asigna precios.</CardDescription></CardHeader>
    <CardContent className="space-y-2 text-sm"><Button type="button" variant="outline" disabled={busy || disabled} onClick={() => void add()}>{busy ? 'Consultando…' : 'Agregar resultados de la visita'}</Button>
      {message && <p role="status">{message}</p>}
      {skipped.map((s, i) => <p key={i} className="text-amber-700 dark:text-amber-400">{s.description}: {s.reason}</p>)}</CardContent></Card>;
}
