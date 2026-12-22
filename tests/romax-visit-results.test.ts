// VISIT-02. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addVisitResults, analysisGaps, dateText, emptyVisitForm, emptyVisitItem, validateVisitResult, type VisitResult, type VisitResultForm } from '../src/components/provider/romaxVisitResults.ts';
import type { Draft } from '../src/components/provider/romaxDocumentAnalysis.ts';

const today = '2027-01-11';
const emptyDraft = (): Draft => ({ requestedService: '', scope: '', missingInformation: '', technicalConsiderations: '', risks: '', items: [] });
const form = (patch: Partial<VisitResultForm> = {}): VisitResultForm => ({ ...emptyVisitForm(), visitedOn: '2027-01-10', technician: 'Técnico Demo', summary: 'Tablero con cableado antiguo en la sede norte.', ...patch });
const result = (patch: Partial<VisitResult> = {}): VisitResult => ({
  opportunity_id: 'o', revision: 1, visited_on: '2027-01-10', technician: 'Técnico Demo', summary: 'Tablero con cableado antiguo.', conditions: 'Acceso solo en la mañana\nTrabajo en altura',
  missing: 'Plano unifilar del tablero', actor_name: 'Ana Prueba', created_at: '2027-01-10T15:00:00Z',
  items: [{ item_type: 'material', description: 'Cable sintético 10 mm', quantity: '40', unit_code: 'm', note: 'Medido en sitio' }, { item_type: 'labor', description: 'Electricista', quantity: null, unit_code: 'h-h', note: null }], ...patch });

test('the form needs a date, a person, a summary and numeric quantities; blank rows are dropped', () => {
  assert.equal(validateVisitResult(form(), today).ok, true);
  const bad = validateVisitResult(form({ visitedOn: '', technician: ' ', summary: 'x' }), today);
  assert.equal(bad.ok, false);
  if (bad.ok === false) assert.equal(bad.errors.length, 3);
  assert.equal(validateVisitResult(form({ visitedOn: '2027-02-01' }), today).ok, false, 'no future dates');
  const items = validateVisitResult(form({ items: [emptyVisitItem(), { ...emptyVisitItem(), description: 'Cable', quantity: '12,5' }] }), today);
  assert.equal(items.ok, false);
  const ok = validateVisitResult(form({ items: [emptyVisitItem(), { ...emptyVisitItem(), description: ' Cable ', quantity: '12.5' }] }), today);
  assert.equal(ok.ok, true);
  if (ok.ok) assert.deepEqual(ok.value.items.map((i) => i.description), ['Cable']);
});

test('the visit result is copied into the draft: append only, no price, no invented quantity', () => {
  const r = addVisitResults(emptyDraft(), result());
  assert.equal(r.skipped.length, 0);
  assert.match(r.draft.scope, /Resultado de la visita técnica del 10\/01\/2027, Técnico Demo: Tablero/);
  assert.deepEqual(r.draft.technicalConsiderations.split('\n'), ['Condición encontrada en la visita: Acceso solo en la mañana', 'Condición encontrada en la visita: Trabajo en altura']);
  assert.equal(r.draft.missingInformation, 'Plano unifilar del tablero');
  assert.equal(r.draft.items.length, 2);
  assert.equal(r.draft.items[0].quantity, '40');
  assert.equal(r.draft.items[1].quantity, '', 'a quantity the visit did not give stays empty');
  assert.match(r.draft.items[0].technical_specification, /Medido en sitio\nOrigen: visita técnica del 10\/01\/2027, Técnico Demo \(revisión 1\)/);
  assert.ok(r.draft.items.every((i) => i.suggested_cost_item_id === ''));
  assert.equal(r.added, 1 + 2 + 1 + 2);
});

test('existing text and items are kept, repeating is harmless, and a different quantity is flagged instead of replaced', () => {
  const draft: Draft = { ...emptyDraft(), scope: 'Alcance escrito a mano.', items: [{ item_type: 'material', description: 'cable sintético 10 MM', quantity: '30', unit_code: 'M', technical_specification: '', suggested_cost_item_id: 'rate-1' }] };
  const once = addVisitResults(draft, result());
  assert.ok(once.draft.scope.startsWith('Alcance escrito a mano.\nResultado de la visita'));
  assert.equal(once.draft.items[0].quantity, '30');
  assert.equal(once.draft.items[0].suggested_cost_item_id, 'rate-1');
  assert.equal(once.skipped.length, 1);
  assert.match(once.skipped[0].reason, /otra cantidad \(30 frente a 40\)/);
  const twice = addVisitResults(once.draft, result());
  assert.equal(twice.added, 0);
  assert.deepEqual(twice.draft.items, once.draft.items);
});

test('the gaps are reported and never filled in', () => {
  const gaps = (d: Draft) => analysisGaps(d).map((g) => g.code);
  assert.deepEqual(gaps(emptyDraft()), ['service', 'scope', 'items']);
  const r = addVisitResults(emptyDraft(), result());
  const text = analysisGaps(r.draft).map((g) => g.text);
  assert.ok(text.includes('«Electricista»: falta la cantidad.'));
  assert.ok(text.includes('No hay equipos ni herramientas registrados: confirmar si no aplica.'));
  assert.ok(text.includes('Falta el servicio solicitado.'));
  assert.ok(text.includes('Pendiente de obtener: Plano unifilar del tablero'));
  assert.ok(!text.some((t) => /materiales registrados|mano de obra registrada/.test(t)), 'they exist, so they are not reported missing');
  assert.equal(r.draft.items[1].quantity, '');
  const complete: Draft = { requestedService: 'S', scope: 'A', missingInformation: '', technicalConsiderations: '', risks: '', items: [
    { item_type: 'material', description: 'M', quantity: '1', unit_code: 'u', technical_specification: '', suggested_cost_item_id: '' },
    { item_type: 'labor', description: 'L', quantity: '1', unit_code: 'u', technical_specification: '', suggested_cost_item_id: '' },
    { item_type: 'equipment', description: 'E', quantity: '1', unit_code: 'u', technical_specification: '', suggested_cost_item_id: '' }] };
  assert.deepEqual(analysisGaps(complete), []);
});

test('dates read dd/mm/yyyy', () => assert.equal(dateText('2027-01-10'), '10/01/2027'));
