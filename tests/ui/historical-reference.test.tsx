// @vitest-environment jsdom
// HIST-REF-01. Synthetic data only. The panel proposes, a person confirms, the draft grows by one item with its origin.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const ORG = 'a76fb740-78cf-4ed5-97dd-1e1e24fcab68';
const tables: Record<string, unknown[]> = {
  commercial_quote_history: [
    { id: 'h1', reference_document: 'SYN-001', reference_filename: null, service_title: 'Cambio de cobertura de policarbonato', proposal_date: '2026-03-01', commercial_client_id: 'c1', commercial_site_id: 's1', source_client_name: 'Cliente ficticio', source_site_name: 'Sede ficticia', price_review: 'pending' },
    { id: 'h2', reference_document: 'SYN-002', reference_filename: null, service_title: 'Pintado de ductos', proposal_date: '2026-02-01', commercial_client_id: 'c9', commercial_site_id: null, source_client_name: null, source_site_name: null, price_review: 'pending' },
  ],
  commercial_quote_sale_confirmations: [{ history_id: 'h1' }],
  romax_quote_reference_current: [],
  commercial_quote_history_line_items: [
    { id: 'l1', section_kind: 'service', line_order: 1, description: 'Cobertura global', unit_label: 'glb', quantity: 1, unit_price: null, line_total: 15000, currency_code: 'PEN', source_note: 'PDF 1. PROPUESTA ECONÓMICA; Grupo 1', review_status: 'extracted_unverified' },
    { id: 'l2', section_kind: 'service', line_order: 2, description: 'Retiro de planchas', unit_label: null, quantity: null, unit_price: null, line_total: null, currency_code: 'PEN', source_note: 'subpartida incluida, sin precio visible', review_status: 'extracted_unverified' },
  ],
  commercial_quote_line_reviews: [],
};
const query = (table: string) => {
  const result = { data: tables[table] ?? [], error: null };
  const chain: unknown = new Proxy({}, { get: (_t, key) => key === 'then' ? (done: (v: unknown) => void) => done(result) : () => chain });
  return chain;
};
const rpc = vi.fn();
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: (t: string) => query(t), rpc: (...a: unknown[]) => rpc(...a) } }));
beforeEach(() => { vi.resetModules(); rpc.mockClear(); });
afterEach(() => cleanup());

const base = { requestedService: 'Cambio de techo de policarbonato', scope: 'Mi alcance', missingInformation: '', technicalConsiderations: '', risks: '', items: [{ item_type: 'service', description: 'Mi partida', quantity: '7', unit_code: 'm2', technical_specification: '', suggested_cost_item_id: '' }] };

async function open(onApply = vi.fn()) {
  const { default: Panel } = await import('@/components/provider/HistoricalReferencePanel');
  render(<Panel org={ORG} clientId="c1" siteId="s1" draft={base} disabled={false} onApply={onApply} />);
  fireEvent.click(screen.getByText('Buscar trabajos anteriores'));
  await waitFor(() => expect(screen.getByText('SYN-001')).toBeTruthy());
  return onApply;
}

test('related work appears with the reason and the origin; unrelated work does not', async () => {
  await open();
  expect(screen.getByText(/Por qué aparece: Mismo cliente · Misma sede/)).toBeTruthy();
  expect(screen.getByText('Histórico importado de ROMAX')).toBeTruthy();
  expect(screen.getByText('Venta confirmada por ROMAX')).toBeTruthy();
  expect(screen.queryByText('SYN-002')).toBeNull();
});

test('lines show what is verified and what is not; prices are labelled as antecedents', async () => {
  await open();
  fireEvent.click(screen.getByText('Ver partidas'));
  await waitFor(() => expect(screen.getByText('Cobertura global')).toBeTruthy());
  expect(screen.getAllByText('Tipo sugerido, por revisar').length).toBeGreaterThan(0);
  expect(screen.getAllByText(/Antecedente histórico \(no vigente\)/).length).toBe(2);
  expect(screen.getByText(/Está incluida en una partida global/)).toBeTruthy();
  expect(screen.getAllByText('Usar como referencia').length).toBe(1);
});

test('nothing enters the draft until the person confirms; then only one item is added, without quantity, unit or price', async () => {
  const onApply = await open();
  fireEvent.click(screen.getByText('Ver partidas'));
  await waitFor(() => screen.getByText('Cobertura global'));
  fireEvent.click(screen.getByText('Usar como referencia'));
  expect(onApply).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Confirmar y agregar al borrador'));
  expect(onApply).toHaveBeenCalledTimes(1);
  const draft = onApply.mock.calls[0][0];
  expect(draft.items).toHaveLength(2);
  expect(draft.items[0].description).toBe('Mi partida');
  expect(draft.items[0].quantity).toBe('7');
  expect(draft.items[1]).toMatchObject({ description: 'Cobertura global', quantity: '', unit_code: '' });
  expect(draft.items[1].source_reference).toMatchObject({ type: 'historical_quote_line', history_id: 'h1', line_id: 'l1' });
  expect(draft.scope).toBe('Mi alcance');
  expect(rpc).not.toHaveBeenCalled();
  expect(JSON.stringify(draft.items[1].technical_specification)).not.toMatch(/15000|15,000/);
});
