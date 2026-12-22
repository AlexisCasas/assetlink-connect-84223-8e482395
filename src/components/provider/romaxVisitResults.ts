// VISIT-02: results of a technical visit typed by a person, and how they reach the analysis draft.
// Pure functions: no network, no storage, no prices. Append only: nothing already written is replaced.
import type { Draft } from './romaxDocumentAnalysis.ts';

export const VISIT_ITEM_TYPES = ['material', 'labor', 'equipment', 'service', 'mobilization', 'other'] as const;
export type VisitItemType = typeof VISIT_ITEM_TYPES[number];
export const visitItemLabels: Record<VisitItemType, string> = {
  material: 'Material', labor: 'Mano de obra', equipment: 'Equipo o herramienta', service: 'Servicio', mobilization: 'Movilización', other: 'Otro',
};
export type VisitResultItem = { item_type: VisitItemType; description: string; quantity: string; unit_code: string; note: string };
export type VisitResultForm = {
  visitedOn: string; technician: string; summary: string; conditions: string; missing: string; items: VisitResultItem[];
};
export type VisitResult = {
  opportunity_id: string; revision: number; visited_on: string; technician: string; summary: string; conditions: string; missing: string;
  items: { item_type: string; description: string; quantity: string | number | null; unit_code?: string | null; note?: string | null }[];
  actor_name: string; created_at: string;
};
export const emptyVisitItem = (): VisitResultItem => ({ item_type: 'material', description: '', quantity: '', unit_code: '', note: '' });
export const emptyVisitForm = (): VisitResultForm => ({ visitedOn: '', technician: '', summary: '', conditions: '', missing: '', items: [] });

const QUANTITY = /^\d{1,12}(\.\d{1,8})?$/;
export type Validation = { ok: true; value: VisitResultForm } | { ok: false; errors: string[] };
/** Items left blank are dropped; a quantity is optional and is never guessed. */
export function validateVisitResult(form: VisitResultForm, today: string): Validation {
  const errors: string[] = [];
  const value: VisitResultForm = {
    visitedOn: form.visitedOn, technician: form.technician.trim(), summary: form.summary.trim(), conditions: form.conditions.trim(), missing: form.missing.trim(),
    items: form.items.map((i) => ({ ...i, description: i.description.trim(), quantity: i.quantity.trim(), unit_code: i.unit_code.trim(), note: i.note.trim() })).filter((i) => i.description || i.quantity || i.unit_code || i.note),
  };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value.visitedOn)) errors.push('Indica la fecha de la visita.');
  else if (value.visitedOn > today) errors.push('La fecha de la visita no puede ser futura.');
  else if (value.visitedOn < '2020-01-01') errors.push('La fecha de la visita no es válida.');
  if (value.technician.length < 2) errors.push('Indica quién hizo la visita.');
  if (value.summary.length < 3) errors.push('Escribe un resumen de lo encontrado.');
  value.items.forEach((i, n) => {
    if (i.description.length < 2) errors.push('Partida ' + (n + 1) + ': falta la descripción.');
    if (i.quantity && !QUANTITY.test(i.quantity)) errors.push('Partida ' + (n + 1) + ': la cantidad debe ser un número.');
  });
  if (value.items.length > 60) errors.push('Máximo 60 partidas por registro.');
  return errors.length ? { ok: false, errors } : { ok: true, value };
}

export const dateText = (iso: string) => /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4) : iso;
const squash = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
const MAX_ITEMS = 100;
export type Skipped = { description: string; reason: string };

/**
 * Copies the visit result into an unsaved analysis draft. Nothing is replaced, no price is set, and a quantity the
 * visit did not give stays empty (it is reported by `analysisGaps`, not filled in).
 */
export function addVisitResults(draft: Draft, result: VisitResult): { draft: Draft; added: number; skipped: Skipped[] } {
  const next: Draft = { ...draft, items: draft.items.filter((i) => i.description.trim()).map((i) => ({ ...i })) };
  const skipped: Skipped[] = [];
  let added = 0;
  const origin = 'visita técnica del ' + dateText(result.visited_on) + ', ' + result.technician;
  const append = (field: 'scope' | 'technicalConsiderations' | 'missingInformation', line: string) => {
    if (next[field].split('\n').some((x) => squash(x) === squash(line))) return;
    next[field] = next[field].trim() ? next[field].replace(/\n+$/, '') + '\n' + line : line;
    added++;
  };
  append('scope', 'Resultado de la ' + origin + ': ' + result.summary);
  for (const l of result.conditions.split('\n').map((x) => x.trim()).filter(Boolean)) append('technicalConsiderations', 'Condición encontrada en la visita: ' + l);
  for (const l of result.missing.split('\n').map((x) => x.trim()).filter(Boolean)) append('missingInformation', l);
  for (const raw of result.items) {
    const description = raw.description.replace(/\s+/g, ' ').trim();
    const quantity = raw.quantity === null || raw.quantity === undefined ? '' : String(raw.quantity);
    const unit = (raw.unit_code ?? '').trim();
    const same = next.items.find((i) => squash(i.description) === squash(description) && squash(i.unit_code) === squash(unit));
    if (same) {
      if (Number(same.quantity || NaN) !== Number(quantity || NaN) && (same.quantity || quantity)) {
        skipped.push({ description, reason: 'Ya existe con otra cantidad (' + (same.quantity || 'sin cantidad') + ' frente a ' + (quantity || 'sin cantidad') + '); revisar a mano.' });
      }
      continue;
    }
    if (next.items.length >= MAX_ITEMS) { skipped.push({ description, reason: 'El análisis admite como máximo ' + MAX_ITEMS + ' partidas.' }); continue; }
    next.items.push({
      item_type: raw.item_type, description, quantity, unit_code: unit, suggested_cost_item_id: '',
      technical_specification: [raw.note?.trim(), 'Origen: ' + origin + ' (revisión ' + result.revision + ').'].filter(Boolean).join('\n'),
    });
    added++;
  }
  return { draft: next, added, skipped };
}

export type Gap = { code: string; text: string };
/** What the draft does not say yet. It only reports: it never writes a value. */
export function analysisGaps(draft: Draft): Gap[] {
  const gaps: Gap[] = [];
  const items = draft.items.filter((i) => i.description.trim());
  if (!draft.requestedService.trim()) gaps.push({ code: 'service', text: 'Falta el servicio solicitado.' });
  if (!draft.scope.trim()) gaps.push({ code: 'scope', text: 'Falta el alcance de los trabajos.' });
  if (!items.length) gaps.push({ code: 'items', text: 'No hay partidas registradas.' });
  items.forEach((i) => {
    if (!i.quantity.trim() || !(Number(i.quantity) > 0)) gaps.push({ code: 'quantity', text: '«' + i.description.trim() + '»: falta la cantidad.' });
    if (!i.unit_code.trim()) gaps.push({ code: 'unit', text: '«' + i.description.trim() + '»: falta la unidad.' });
  });
  if (items.length) {
    if (!items.some((i) => i.item_type === 'labor')) gaps.push({ code: 'no_labor', text: 'No hay mano de obra registrada: confirmar si no aplica.' });
    if (!items.some((i) => i.item_type === 'material')) gaps.push({ code: 'no_material', text: 'No hay materiales registrados: confirmar si no aplica.' });
    if (!items.some((i) => i.item_type === 'equipment')) gaps.push({ code: 'no_equipment', text: 'No hay equipos ni herramientas registrados: confirmar si no aplica.' });
  }
  for (const l of draft.missingInformation.split('\n').map((x) => x.trim()).filter(Boolean)) gaps.push({ code: 'declared', text: 'Pendiente de obtener: ' + l });
  return gaps;
}
