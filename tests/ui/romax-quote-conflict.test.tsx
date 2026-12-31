// @vitest-environment jsdom
// Synthetic data only; the database is replaced by a small in-memory fake.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

type Row = Record<string, unknown>;
const calls: { name: string; args: Row }[] = [];
const db = { version: 1, decisions: [] as Row[], candidates: [] as Row[], access: true, quantity: 2 as number | null };
const handlers: Record<string, (args: Row) => { data: unknown; error: unknown }> = {};

const rows = (table: string): unknown => ({
  romax_opportunity_quote_versions: db.version === 0 ? [] : [{ id: 'q' + db.version, version_number: db.version, quote_status: 'draft', is_simulation: true,
    subtotal: 20, igv: 3.6, total: 23.6, created_at: '2026-10-01T00:00:00Z',
    lines: [{ analysis_item_id: 'i1', description: 'Partida de prueba', quantity: 2, unit_code: 'und', unit_price: db.version * 10, line_total: db.version * 20 }] }],
  romax_opportunity_analyses: { id: 'an1', requested_service: 'Servicio de prueba' },
  romax_opportunities: { subject: 'Prueba', commercial_client_id: null, commercial_site_id: null },
  romax_opportunity_analysis_items: [{ id: 'i1', item_type: 'material', description: 'Partida de prueba', quantity: db.quantity, unit_code: 'und', suggested_cost_item_id: null }],
  romax_item_price_decisions: db.decisions,
}[table]);
const query = (table: string) => {
  const chain: Record<string, unknown> = { then: (done: (v: unknown) => unknown) => Promise.resolve({ data: rows(table), error: null }).then(done) };
  for (const name of ['select', 'eq', 'order', 'limit', 'maybeSingle', 'single']) chain[name] = () => chain;
  return chain;
};
const rpc = async (name: string, args: Row) => {
  calls.push({ name, args });
  if (handlers[name]) return handlers[name](args);
  if (name === 'romax_price_candidates') return { data: db.access ? db.candidates : [], error: null };
  if (name === 'romax_can_read_rates') return { data: db.access, error: null };
  return { data: null, error: null };
};
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: (t: string) => query(t), rpc: (n: string, a: Row) => rpc(n, a) } }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ currentMembership: { role: 'owner' } }) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));

import { RomaxOpportunityQuotation } from '@/components/provider/RomaxOpportunityQuotation';

const of = (name: string) => calls.filter(c => c.name === name);
const manualDecision = (price: number): Row => ({ id: 'd1', analysis_item_id: 'i1', price_origin: 'manual', unit_price: price, reason: 'motivo de prueba', rate_id: null });
const candidate = (o: Row): Row => ({ analysis_item_id: 'i1', id: 'r1', cost_item_id: 'c1', cost_item_code: 'PX-1', cost_item_name: 'Cable de prueba', version_number: 1,
  unit_code: 'UND', currency_code: 'PEN', tax_treatment: 'inclusive', unit_cost_pen: 100, unit_cost_original: 100, status: 'approved', valid_until: null, expired: false, linked: true, ...o });
const show = () => render(<RomaxOpportunityQuotation opportunityId="o1" organizationId="org-1" refreshKey={0} activeTab="economic" />);
const save = async () => (await screen.findByRole('button', { name: 'Guardar nueva versión' })) as HTMLButtonElement;
const manualInput = async () => (await screen.findByLabelText('Precio manual Partida de prueba')) as HTMLInputElement;
const reasonInput = async () => (await screen.findByLabelText('Motivo Partida de prueba')) as HTMLInputElement;

beforeEach(() => {
  calls.length = 0; for (const k of Object.keys(handlers)) delete handlers[k];
  Object.assign(db, { version: 1, decisions: [], candidates: [], access: true, quantity: 2 });
});
afterEach(cleanup);

test('a conflict shows the other version, says so and does not send the save again', async () => {
  db.decisions = [manualDecision(20)];
  handlers.romax_save_quote_draft_v2 = () => { db.version = 2; return { data: null, error: { code: '40001', message: 'Quotation version changed; reload before saving' } }; };
  show();
  await waitFor(async () => expect((await save()).disabled).toBe(false));
  fireEvent.click(await save());
  await screen.findByText(/La cotización cambió/);
  expect(of('romax_save_quote_draft_v2')).toHaveLength(1);
});

test('another error shows a message and keeps what was typed', async () => {
  db.decisions = [manualDecision(20)];
  handlers.romax_save_quote_draft_v2 = () => ({ data: null, error: { code: '42501', message: 'Not authorized' } });
  show();
  fireEvent.change(await manualInput(), { target: { value: '15' } });
  await waitFor(async () => expect((await save()).disabled).toBe(false));
  fireEvent.click(await save());
  await screen.findByText('Error al guardar');
  expect((await manualInput()).value).toBe('15');
});

test('no rate: nothing is priced and saving is blocked until a person confirms a manual price with a reason', async () => {
  show();
  expect(await screen.findByText('Pendiente de precio · sin tarifa en el catálogo')).toBeTruthy();
  expect((await save()).disabled).toBe(true);
  const confirm = screen.getByRole('button', { name: 'Confirmar precio manual' }) as HTMLButtonElement;
  fireEvent.change(await manualInput(), { target: { value: '85.50' } });
  expect(confirm.disabled).toBe(true); // a reason is required
  fireEvent.change(await reasonInput(), { target: { value: 'Sin tarifa en el catálogo' } });
  expect(confirm.disabled).toBe(false);
  handlers.romax_decide_item_price = () => { db.decisions = [manualDecision(85.5)]; return { data: 'd1', error: null }; };
  fireEvent.click(confirm);
  await waitFor(() => expect(of('romax_decide_item_price')).toHaveLength(1));
  expect(of('romax_decide_item_price')[0].args).toEqual({ p_item_id: 'i1', p_kind: 'manual', p_rate_id: null, p_manual_price: '85.50', p_reason: 'Sin tarifa en el catálogo' });
  await waitFor(async () => expect((await save()).disabled).toBe(false));
  fireEvent.click(await save());
  await waitFor(() => expect(of('romax_save_quote_draft_v2')).toHaveLength(1));
  // The page sends no prices: the server builds the lines from the confirmed decisions.
  expect(of('romax_save_quote_draft_v2')[0].args).toEqual({ p_opportunity_id: 'o1', p_expected_version: 1, p_simulation: true });
});

test('a pending rate is labelled, needs a reason, and is never applied by itself', async () => {
  db.candidates = [candidate({ status: 'pending_review' })];
  show();
  expect(await screen.findByText(/Tarifa por revisar \(sin aprobar\)/)).toBeTruthy();
  expect(screen.getByText('Pendiente de precio · sin confirmar')).toBeTruthy();
  expect((await save()).disabled).toBe(true);
  const accept = screen.getByRole('button', { name: 'Aceptar esta tarifa' }) as HTMLButtonElement;
  expect(accept.disabled).toBe(true);
  fireEvent.change(await reasonInput(), { target: { value: 'Se usa mientras se aprueba' } });
  expect(accept.disabled).toBe(false);
  fireEvent.click(accept);
  await waitFor(() => expect(of('romax_decide_item_price')).toHaveLength(1));
  expect(of('romax_decide_item_price')[0].args).toMatchObject({ p_item_id: 'i1', p_kind: 'rate', p_rate_id: 'r1', p_reason: 'Se usa mientras se aprueba' });
  expect(of('romax_link_item_resource')[0].args).toEqual({ p_item_id: 'i1', p_cost_item_id: 'c1' });
});

test('an approved rate is offered with its suggested price and can be accepted without a reason', async () => {
  db.candidates = [candidate({})];
  show();
  expect(await screen.findByText(/Precio de venta sugerido: .*110[.,]17/)).toBeTruthy();
  const accept = screen.getByRole('button', { name: 'Aceptar esta tarifa' }) as HTMLButtonElement;
  expect(accept.disabled).toBe(false);
});

test('a draft rate cannot be accepted and shows no price', async () => {
  db.candidates = [candidate({ status: 'draft' })];
  show();
  expect(await screen.findByText('Sin precio utilizable')).toBeTruthy();
  expect((screen.getByRole('button', { name: 'Aceptar esta tarifa' }) as HTMLButtonElement).disabled).toBe(true);
});

test('without access to rates the page says so and offers manual prices only', async () => {
  db.access = false; db.candidates = [candidate({})];
  show();
  expect(await screen.findByText(/Sin acceso a tarifas del catálogo/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Aceptar esta tarifa' })).toBeNull();
});

test('an item without quantity cannot be priced', async () => {
  db.quantity = null;
  show();
  expect(await screen.findByText(/Falta la cantidad en el análisis técnico/)).toBeTruthy();
  fireEvent.change(await manualInput(), { target: { value: '10' } });
  fireEvent.change(await reasonInput(), { target: { value: 'motivo' } });
  expect((screen.getByRole('button', { name: 'Confirmar precio manual' }) as HTMLButtonElement).disabled).toBe(true);
});
