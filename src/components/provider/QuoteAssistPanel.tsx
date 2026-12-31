import { useRef, useState } from 'react';
import { supabase } from '@/integrations/supabase/client';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import type { Draft, Skipped } from './romaxDocumentAnalysis';
import {
  applyAssisted, assistErrors, assistKindLabels, discardLabels, flagLabels, parseAssist, sourceLabel,
  type ApprovedLine, type AssistDraft, type AssistLine, type LineValue,
} from './romaxQuoteAssist';

type Decision = 'pending' | 'accepted' | 'corrected' | 'rejected' | 'applied';
type Row = { line: AssistLine; decision: Decision; value: LineValue; editing: boolean };
type Props = { opportunityId: string; draft: Draft; disabled: boolean; onApply: (draft: Draft) => void };

const decisionLabels: Record<Decision, string> = {
  pending: 'Pendiente', accepted: 'Aceptada', corrected: 'Corregida', rejected: 'Rechazada', applied: 'En el borrador',
};
const toRow = (line: AssistLine): Row => ({
  line, decision: 'pending', editing: false,
  value: { text: line.text, quantity: line.quantity ?? '', unit: line.unit ?? '' },
});

async function errorCode(error: unknown): Promise<string> {
  const context = (error as { context?: { json?: () => Promise<{ error?: string }> } } | null)?.context;
  try {
    return (await context?.json?.())?.error ?? 'unavailable';
  } catch {
    return 'unavailable';
  }
}

export default function QuoteAssistPanel({ opportunityId, draft, disabled, onApply }: Props) {
  // What the person types while the draft is being generated must not be overwritten.
  const current = useRef(draft);
  current.current = draft;
  const [response, setResponse] = useState<AssistDraft | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [skipped, setSkipped] = useState<Skipped[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const generate = async () => {
    setBusy(true);
    setMessage('');
    setSkipped([]);
    setRows([]);
    setResponse(null);
    try {
      const { data, error } = await supabase.functions.invoke('romax-quote-assist', { body: { opportunity_id: opportunityId } });
      if (error) throw new Error(await errorCode(error));
      const parsed = parseAssist(data);
      setResponse(parsed);
      setRows(parsed.lines.map(toRow));
      setMessage(parsed.lines.length ? 'Revise cada línea. Nada entra al borrador sin su aprobación.' : 'No se obtuvo ninguna línea con evidencia.');
    } catch (error) {
      const code = error instanceof Error ? error.message : '';
      setMessage(assistErrors[code] ?? 'No se pudo generar el borrador asistido.');
    } finally {
      setBusy(false);
    }
  };

  const update = (index: number, patch: Partial<Row>) =>
    setRows((all) => all.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  const approved = rows.filter((row) => row.decision === 'accepted' || row.decision === 'corrected');

  const apply = () => {
    if (!response) return;
    const result = applyAssisted(current.current, approved as ApprovedLine[], response.prompt_version);
    if (result.added || result.noted) onApply(result.draft);
    setSkipped(result.skipped);
    // A line the draft refused keeps its decision: it must not read as if it were in the draft.
    const flat = (text: string) => text.replace(/\s+/g, ' ').trim();
    const refused = new Set(result.skipped.map((line) => flat(line.description)));
    setRows((all) => all.map((row) => ((row.decision === 'accepted' || row.decision === 'corrected') && !refused.has(flat(row.value.text))
      ? { ...row, decision: 'applied' } : row)));
    setMessage(result.added || result.noted
      ? 'Se agregó al borrador. Nada se guarda hasta pulsar «Guardar análisis», que crea una versión nueva.'
      : 'No había datos nuevos que agregar.');
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Borrador asistido con IA</CardTitle>
        <CardDescription>Ordena las propuestas de documentos que ya revisó. No propone precios ni guarda nada por sí solo.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <Button type="button" variant="outline" disabled={busy || disabled} onClick={() => void generate()}>
          {busy ? 'Generando…' : 'Generar borrador asistido'}
        </Button>
        {message && <p role="status">{message}</p>}
        {rows.map((row, index) => {
          const { line, value, decision } = row;
          const done = decision === 'applied';
          return (
            <article key={index} aria-label={'Línea asistida ' + (index + 1)} className="space-y-2 rounded border p-3">
              <div className="flex flex-wrap gap-2">
                <Badge variant="outline">{assistKindLabels[line.kind]}</Badge>
                <Badge variant="outline">{decisionLabels[decision]}</Badge>
              </div>
              {row.editing ? (
                <div className="space-y-2">
                  <Textarea aria-label="Texto" value={value.text} onChange={(e) => update(index, { value: { ...value, text: e.target.value } })} />
                  {line.kind === 'item' && (
                    <div className="flex flex-wrap gap-2">
                      <Input aria-label="Cantidad" className="max-w-32" value={value.quantity} onChange={(e) => update(index, { value: { ...value, quantity: e.target.value } })} />
                      <Input aria-label="Unidad" className="max-w-32" value={value.unit} onChange={(e) => update(index, { value: { ...value, unit: e.target.value } })} />
                    </div>
                  )}
                  <Button type="button" size="sm" disabled={!value.text.trim() || (value.quantity !== '' && !/^\d{1,12}(\.\d{1,8})?$/.test(value.quantity))}
                    onClick={() => update(index, { editing: false, decision: 'corrected' })}>Confirmar corrección</Button>
                </div>
              ) : (
                <>
                  <p className="whitespace-pre-wrap break-words font-medium">{value.text}</p>
                  {line.kind === 'item' && <p>Cantidad: {value.quantity || 'sin evidencia'} · Unidad: {value.unit || 'sin evidencia'}</p>}
                </>
              )}
              {line.flags.map((flag) => <p key={flag} className="text-xs text-amber-700 dark:text-amber-400">{flagLabels[flag] ?? flag}</p>)}
              <details>
                <summary className="cursor-pointer">Fuentes ({line.sources.length})</summary>
                <ul className="list-disc pl-5 text-xs">
                  {line.sources.map((source) => (
                    <li key={source.run_id + ':' + source.candidate} className="break-words">
                      {sourceLabel(source)}: «{source.reviewed_text}»
                    </li>
                  ))}
                </ul>
              </details>
              {!done && !row.editing && (
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" variant="outline" onClick={() => update(index, { decision: 'accepted', value: toRow(line).value })}>Aceptar</Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => update(index, { editing: true, decision: 'pending' })}>Corregir</Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => update(index, { decision: 'rejected' })}>Rechazar</Button>
                </div>
              )}
            </article>
          );
        })}
        {!!rows.length && (
          <Button type="button" disabled={disabled || !approved.length} onClick={apply}>
            Agregar {approved.length} aprobada(s) al borrador
          </Button>
        )}
        {response?.discarded.map((line, i) => (
          <p key={i} className="text-xs text-muted-foreground">Descartada ({discardLabels[line.reason] ?? line.reason}): {line.text}</p>
        ))}
        {skipped.map((line, i) => <p key={i} className="text-amber-700 dark:text-amber-400">{line.description}: {line.reason}</p>)}
      </CardContent>
    </Card>
  );
}
