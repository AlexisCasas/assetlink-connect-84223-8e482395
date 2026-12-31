// Synthetic proposals only. QUOTE-ASSIST-01: what is sent to the model, what is accepted back and what enters the draft.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPrompt, ContractError, validateAnswer, type Reviewed } from '../supabase/functions/romax-quote-assist/contract.ts';
import { addReviewed, type Draft } from '../src/components/provider/romaxDocumentAnalysis.ts';
import { applyAssisted, type ApprovedLine, type AssistLine, type AssistSource } from '../src/components/provider/romaxQuoteAssist.ts';
import { itemPayload } from '../src/components/provider/romaxAnalysisSave.ts';

const reviewed = (candidate: number, kind: string, value: Reviewed['value'], extra: Partial<Reviewed> = {}): Reviewed => ({
  attachment_id: '11111111-1111-1111-1111-111111111111', run_id: '22222222-2222-2222-2222-222222222222',
  candidate, revision: 1, kind, filename: 'metrado-ficticio.xlsx', received_at: '2026-12-05T14:00:00Z', direction: 'received',
  location: { sheet: 'Metrado', sheet_index: 1, cells: 'A' + candidate }, value, ...extra,
});
const sources = [
  reviewed(1, 'item', { description: 'Ventilador industrial ficticio', quantity: '12', unit_raw: 'und', specification: 'Precio unitario 850.00, total S/ 10,200.00' }),
  reviewed(2, 'scope', { description: 'Instalar ventiladores. Coordinar con Juan Perez al 987 654 321 o jperez@cliente.test' }),
  reviewed(3, 'item', { description: 'Cable ficticio 2.5 mm2', quantity: '40', unit_raw: 'm' }),
  reviewed(4, 'item', { description: 'Cable ficticio 2.5 mm2', quantity: '55', unit_raw: 'm' }),
];
const line = (kind: string, text: string, refs: string[], quantity = '', unit = '') => ({ kind, text, quantity, unit, sources: refs });
const answer = (...lines: unknown[]) => ({ version: '1', lines });

test('the model receives only masked text: no contacts, amounts, file names or identifiers', () => {
  const prompt = buildPrompt(sources, 'jperez@cliente.test');
  for (const secret of ['987 654 321', 'jperez', 'Perez', '850', '10,200', 'metrado-ficticio', '11111111', '22222222']) {
    assert.ok(!prompt.user.includes(secret), secret);
  }
  assert.ok(prompt.user.includes('[importe]') && prompt.user.includes('[telefono]'));
  assert.deepEqual(prompt.sent.map((s) => [s.ref, s.quantity, s.unit]), [['P1', '12', 'und'], ['P2', null, null], ['P3', '40', 'm'], ['P4', '55', 'm']]);
  // The same proposals give the same request whatever order they were read in.
  assert.equal(buildPrompt([...sources].reverse(), 'jperez@cliente.test').user, prompt.user);
});

test('quantities survive only with evidence and conflicting sources are left to a person', () => {
  const { sent } = buildPrompt(sources, null);
  const { lines, discarded } = validateAnswer(answer(
    line('item', 'Ventilador industrial ficticio', ['P1'], '12', 'und'),
    line('item', 'Cable ficticio 2.5 mm2', ['P3', 'P4'], '95', 'm'),
    line('scope', 'Instalar ventiladores', ['P2'], '7', 'und'),
  ), sent);
  assert.deepEqual(discarded, []);
  assert.deepEqual(lines.map((l) => [l.quantity, l.unit, l.flags]), [['12', 'und', []], [null, 'm', ['quantity_conflict']], [null, null, []]]);
  const single = validateAnswer(answer(line('item', 'Cable ficticio 2.5 mm2', ['P3'], '41', 'kg')), sent).lines[0];
  assert.deepEqual([single.quantity, single.unit, single.flags], [null, null, ['quantity_without_evidence', 'unit_without_evidence']]);
});

test('lines without evidence or with a number the model was not shown are dropped', () => {
  const { sent } = buildPrompt(sources, null);
  const { lines, discarded } = validateAnswer(answer(
    line('restriction', 'Trabajo en altura', []),
    line('restriction', 'Trabajo en altura', ['P9']),
    // 850 was in the document as a price: it was hidden, so it cannot come back.
    line('item', 'Ventilador de 850', ['P1']),
    line('item', 'Ventilador industrial ficticio', ['P1']),
    line('item', 'Ventilador industrial ficticio (bis)', ['P1']),
  ), sent);
  assert.equal(lines.length, 1);
  assert.deepEqual(discarded.map((d) => d.reason), ['no_evidence', 'no_evidence', 'unsupported_number', 'duplicate_item_source']);
});

test('invented amounts and extra fields reject the whole answer', () => {
  const { sent } = buildPrompt(sources, null);
  const rejects = (value: unknown, code: string) =>
    assert.throws(() => validateAnswer(value, sent), (e: unknown) => e instanceof ContractError && e.code === code);
  for (const text of ['Ventilador a S/ 850', 'Ventilador, 12 soles', 'Ventilador USD 12', 'Ventilador $12']) {
    rejects(answer(line('item', text, ['P1'])), 'invented_amount');
  }
  rejects(answer({ ...line('item', 'Ventilador', ['P1']), unit_price: '850' }), 'invalid_response');
  rejects({ version: '1', lines: [], total: 1 }, 'invalid_response');
  rejects(null, 'invalid_response');
});

const source = (candidate: number, kind: string): AssistSource => ({
  attachment_id: '11111111-1111-1111-1111-111111111111', run_id: '22222222-2222-2222-2222-222222222222', candidate, revision: 1,
  kind, filename: 'metrado-ficticio.xlsx', received_at: '2026-12-05T14:00:00Z', direction: 'received',
  location: { sheet: 'Metrado', sheet_index: 1, cells: 'A' + candidate }, reviewed_text: 'texto ficticio',
});
const approved = (kind: AssistLine['kind'], text: string, from: AssistSource[], quantity = '', unit = '',
  decision: ApprovedLine['decision'] = 'accepted'): ApprovedLine =>
  ({ line: { kind, text, quantity: quantity || null, unit: unit || null, flags: [], sources: from }, decision, value: { text, quantity, unit } });
const empty: Draft = { requestedService: '', scope: '', missingInformation: '', technicalConsiderations: '', risks: '', items: [], lineSources: [] };

test('approved lines enter once, keep file, cell and email, and never carry a price', () => {
  const lines = [
    approved('missing_information', 'Confirmar la altura de montaje', [source(1, 'item')]),
    approved('item', 'Ventilador industrial ficticio', [source(1, 'item'), source(2, 'scope')], '12', 'und'),
    approved('scope', 'Instalar ventiladores', [source(2, 'scope')], '', '', 'corrected'),
  ];
  const first = applyAssisted(empty, lines, 'quote-assist-1');
  assert.equal(first.added, 3);
  const item = first.draft.items[0];
  assert.deepEqual([item.quantity, item.unit_code, item.suggested_cost_item_id], ['12', 'und', '']);
  assert.match(item.technical_specification, /correo del 2026-12-05.*Otras fuentes: metrado-ficticio.xlsx, Hoja Metrado.*A2/s);
  assert.match(item.technical_specification, /Origen documental: metrado-ficticio.xlsx, hoja Metrado, celdas A1/);
  const payload = itemPayload(item, true) as Record<string, unknown>;
  assert.deepEqual(Object.keys(payload).filter((k) => /price|precio|amount/i.test(k)), []);
  assert.deepEqual(first.draft.lineSources!.map((s) => [s.field, s.candidate, s.decision, s.claims]),
    [['missing_information', 1, 'accepted', false], ['scope_of_work', 2, 'corrected', true]]);

  const again = applyAssisted(first.draft, lines, 'quote-assist-1');
  assert.equal(again.added, 0);
  assert.deepEqual(again.draft, first.draft);
});

test('a note that cites an item does not stop the reviewed proposal from being imported afterwards', () => {
  const noted = applyAssisted(empty, [approved('missing_information', 'Confirmar la altura', [source(1, 'item')])], 'quote-assist-1');
  const imported = addReviewed(noted.draft, [{
    filename: 'metrado-ficticio.xlsx', attachment_id: source(1, 'item').attachment_id, run_id: source(1, 'item').run_id,
    candidate: { ordinal: 1, kind: 'item', decision: 'accepted', proposal: { description: 'Ventilador ficticio', quantity: '12', unit_raw: 'und' }, correction: null, location: source(1, 'item').location, excerpt: '', revision: 1 },
  }]);
  assert.equal(imported.added, 1);
});

test('a proposal already in the draft is not added again with other words', () => {
  const first = applyAssisted(empty, [approved('item', 'Ventilador ficticio', [source(1, 'item')], '12', 'und')], 'quote-assist-1');
  const second = applyAssisted(first.draft, [approved('item', 'Extractor de aire ficticio', [source(1, 'item')], '12', 'und')], 'quote-assist-1');
  assert.equal(second.draft.items.length, 1);
  assert.equal(second.skipped.length, 1);
});
