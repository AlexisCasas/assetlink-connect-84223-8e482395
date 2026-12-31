// @vitest-environment jsdom
// Synthetic data only; the server function is replaced by a fake.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const invoke = vi.fn();
vi.mock('@/integrations/supabase/client', () => ({ supabase: { functions: { invoke: (...args: unknown[]) => invoke(...args) } } }));

import QuoteAssistPanel from '@/components/provider/QuoteAssistPanel';
import type { Draft } from '@/components/provider/romaxDocumentAnalysis';

const source = (candidate: number, kind: string) => ({
  attachment_id: 'a1', run_id: 'r1', candidate, revision: 1, kind, filename: 'metrado-ficticio.xlsx',
  received_at: '2026-12-05T14:00:00Z', direction: 'received', location: { sheet: 'Metrado', sheet_index: 1, cells: 'A' + candidate }, reviewed_text: 'texto ficticio',
});
const line = (kind: string, text: string, candidate: number, quantity: string | null = null) =>
  ({ kind, text, quantity, unit: quantity ? 'und' : null, flags: [], sources: [source(candidate, kind === 'item' ? 'item' : 'scope')] });
const response = { prompt_version: 'quote-assist-1', model: 'fake', discarded: [{ text: 'Sin fuente', reason: 'no_evidence' }],
  lines: [line('item', 'Ventilador ficticio', 1, '12'), line('scope', 'Instalar ventiladores', 2), line('risk', 'Trabajo en altura', 3)] };
const empty: Draft = { requestedService: '', scope: '', missingInformation: '', technicalConsiderations: '', risks: '', items: [], lineSources: [] };
const onApply = vi.fn();
const show = (draft = empty) => render(<QuoteAssistPanel opportunityId="o1" draft={draft} disabled={false} onApply={onApply} />);
const card = (n: number) => screen.getByRole('article', { name: 'Línea asistida ' + n });
const press = (n: number, name: string) => fireEvent.click(within(card(n)).getByRole('button', { name }));
const generate = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Generar borrador asistido' }));
  await screen.findByRole('article', { name: 'Línea asistida 1' });
};

beforeEach(() => { invoke.mockReset(); onApply.mockReset(); invoke.mockResolvedValue({ data: response, error: null }); });
afterEach(cleanup);

test('nothing enters the draft until a person accepts or corrects a line', async () => {
  show();
  await generate();
  expect(invoke).toHaveBeenCalledWith('romax-quote-assist', { body: { opportunity_id: 'o1' } });
  expect((screen.getByRole('button', { name: 'Agregar 0 aprobada(s) al borrador' }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByText(/Descartada \(sin fuente válida\): Sin fuente/)).toBeTruthy();
  press(1, 'Aceptar');
  press(2, 'Corregir');
  fireEvent.change(within(card(2)).getByLabelText('Texto'), { target: { value: 'Instalar y probar ventiladores' } });
  press(2, 'Confirmar corrección');
  press(3, 'Rechazar');
  expect(onApply).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Agregar 2 aprobada(s) al borrador' }));
  const next = onApply.mock.calls[0][0] as Draft;
  expect(next.items.map((i) => [i.description, i.quantity, i.suggested_cost_item_id])).toEqual([['Ventilador ficticio', '12', '']]);
  expect([next.scope, next.risks]).toEqual(['Instalar y probar ventiladores', '']);
  expect(within(card(1)).getByText('En el borrador')).toBeTruthy();
  expect(within(card(3)).getByText('Rechazada')).toBeTruthy();
});

test('a line the draft refuses is not shown as added', async () => {
  show({ ...empty, items: [{ item_type: 'other', description: 'Ventilador ficticio', quantity: '3', unit_code: 'und', technical_specification: '', suggested_cost_item_id: '' }] });
  await generate();
  press(1, 'Aceptar');
  fireEvent.click(screen.getByRole('button', { name: 'Agregar 1 aprobada(s) al borrador' }));
  expect(screen.getByText(/Ya existe con otra cantidad/)).toBeTruthy();
  expect(within(card(1)).getByText('Aceptada')).toBeTruthy();
});

test('a refusal from the server is explained and shows no lines', async () => {
  invoke.mockResolvedValue({ data: null, error: { context: { json: () => Promise.resolve({ error: 'not_authorized' }) } } });
  show();
  fireEvent.click(screen.getByRole('button', { name: 'Generar borrador asistido' }));
  expect(await screen.findByText(/no tiene una autorización vigente/)).toBeTruthy();
  expect(screen.queryByRole('article')).toBeNull();
});
