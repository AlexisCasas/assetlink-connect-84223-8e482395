// Takes the lines a person accepted or corrected from the assisted draft into the unsaved analysis.
// Entry rules (append only, no duplicates, no price) are the ones of reviewed document proposals.
import { addReviewed, type Draft, type Reviewed, type Skipped } from './romaxDocumentAnalysis.ts';
import { locationLabel, type Location } from './romaxExtraction.ts';

export type AssistKind = 'scope' | 'item' | 'restriction' | 'risk' | 'missing_information';
export type AssistSource = {
  attachment_id: string; run_id: string; candidate: number; revision: number; kind: string;
  filename: string; received_at: string | null; direction: string | null; location: Location; reviewed_text: string;
};
export type AssistLine = {
  kind: AssistKind; text: string; quantity: string | null; unit: string | null; flags: string[]; sources: AssistSource[];
};
export type AssistDraft = {
  prompt_version: string; model: string; lines: AssistLine[]; discarded: { text: string; reason: string }[];
};
export type LineValue = { text: string; quantity: string; unit: string };
export type ApprovedLine = { line: AssistLine; decision: 'accepted' | 'corrected'; value: LineValue };

export const assistKindLabels: Record<AssistKind, string> = {
  scope: 'Alcance', item: 'Partida', restriction: 'Restricción', risk: 'Riesgo', missing_information: 'Dato faltante',
};
export const flagLabels: Record<string, string> = {
  quantity_without_evidence: 'La cantidad propuesta no figura en las fuentes y se descartó.',
  quantity_conflict: 'Las fuentes indican cantidades distintas: confirmar.',
  unit_without_evidence: 'La unidad propuesta no figura en las fuentes y se descartó.',
};
export const discardLabels: Record<string, string> = {
  no_evidence: 'sin fuente válida',
  unsupported_number: 'contiene un número que no figura en sus fuentes',
  duplicate_item_source: 'repite la fuente de otra partida',
};
export const assistErrors: Record<string, string> = {
  disabled: 'El borrador asistido está apagado en el servidor.',
  provider_unavailable: 'No hay proveedor de IA configurado.',
  not_authorized: 'La organización no tiene una autorización vigente para enviar texto de documentos a la IA.',
  budget: 'Se alcanzó el límite de gasto autorizado.',
  in_progress: 'Ya hay un pedido igual en curso. Espere unos segundos.',
  no_reviewed_proposals: 'No hay propuestas de documentos aceptadas o corregidas.',
  too_large: 'Hay demasiado texto revisado para un solo pedido.',
  invented_amount: 'La respuesta incluía importes y se descartó completa.',
  invalid_response: 'La respuesta no cumplió el formato esperado y se descartó.',
  forbidden: 'No tiene permiso sobre esta solicitud.',
};

const kinds: Record<AssistKind, string> = {
  scope: 'scope', item: 'item', restriction: 'technical_requirement', risk: 'risk', missing_information: 'missing_information',
};
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** The server already validated the content; this only refuses a response the screen cannot show. */
export function parseAssist(value: unknown): AssistDraft {
  const bad = () => new Error('invalid_response');
  if (!object(value) || typeof value.prompt_version !== 'string' || typeof value.model !== 'string') throw bad();
  if (!Array.isArray(value.lines) || !Array.isArray(value.discarded)) throw bad();
  for (const line of value.lines) {
    if (!object(line) || !(String(line.kind) in kinds) || typeof line.text !== 'string' || !Array.isArray(line.flags)) throw bad();
    if (!Array.isArray(line.sources) || !line.sources.length || !line.sources.every(object)) throw bad();
  }
  return value as AssistDraft;
}

const emailDate = (source: AssistSource) =>
  source.received_at ? `correo del ${source.received_at.slice(0, 10)}` : 'correo sin fecha';
export const sourceLabel = (source: AssistSource) =>
  `${source.filename}, ${locationLabel(source.location)} (${emailDate(source)})`;

export function applyAssisted(draft: Draft, approved: ApprovedLine[], promptVersion: string) {
  const skipped: Skipped[] = [];
  // Items first: each one stands for a proposal before any text line only cites it.
  const ordered = [...approved].sort((a, b) => Number(b.line.kind === 'item') - Number(a.line.kind === 'item'));
  const reviewed: Reviewed[] = [];
  for (const { line, decision, value } of ordered) {
    const [primary, ...others] = line.sources;
    const kind = kinds[line.kind];
    const claimed = line.kind === 'item' && draft.items.some(({ source_reference }) => {
      const o = source_reference as { run_id?: string; candidate?: number; claims?: boolean } | null | undefined;
      return !!o && o.claims !== false && o.run_id === primary.run_id && o.candidate === primary.candidate;
    });
    if (claimed) {
      skipped.push({ description: value.text, reason: 'Esa propuesta del documento ya está en el borrador.' });
      continue;
    }
    const specification = [
      'Redacción asistida por IA, revisada por una persona.',
      `Fuente principal: ${emailDate(primary)}.`,
      others.length ? `Otras fuentes: ${others.map(sourceLabel).join('; ')}.` : '',
    ].filter(Boolean).join(' ');
    const proposal = { description: value.text, quantity: value.quantity || null, unit_raw: value.unit || null, specification };
    reviewed.push({
      filename: primary.filename,
      attachment_id: primary.attachment_id,
      run_id: primary.run_id,
      shared: line.kind !== 'item',
      extra: { claims: primary.kind === kind, assisted: promptVersion, received_at: primary.received_at },
      candidate: {
        ordinal: primary.candidate, kind, proposal, correction: decision === 'corrected' ? proposal : null,
        decision, location: primary.location, revision: primary.revision, excerpt: '',
      },
    });
  }
  const result = addReviewed(draft, reviewed);
  return { ...result, skipped: [...skipped, ...result.skipped] };
}
