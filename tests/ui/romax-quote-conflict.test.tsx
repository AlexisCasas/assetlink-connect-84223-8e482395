// @vitest-environment jsdom
// Synthetic data only; the database is replaced.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const rpc = vi.fn();
let version = 1;
const rows = (table: string): unknown => ({
  romax_opportunity_quote_versions: [{ id: 'q' + version, version_number: version, quote_status: 'draft', is_simulation: true,
    subtotal: 20, igv: 3.6, total: 23.6, created_at: '2026-10-01T00:00:00Z',
    lines: [{ analysis_item_id: 'i1', description: 'Partida de prueba', quantity: 2, unit_code: 'und', unit_price: version * 10, line_total: version * 20 }] }],
  romax_opportunity_analyses: { id: 'an1', requested_service: 'Servicio de prueba' },
  romax_opportunities: { subject: 'Prueba', commercial_client_id: null, commercial_site_id: null },
  romax_opportunity_analysis_items: [{ id: 'i1', description: 'Partida de prueba', quantity: 2, unit_code: 'und' }],
}[table]);
const query = (table: string) => {
  const chain: Record<string, unknown> = { then: (done: (v: unknown) => unknown) => Promise.resolve({ data: rows(table), error: null }).then(done) };
  for (const name of ['select', 'eq', 'order', 'limit', 'maybeSingle', 'single']) chain[name] = () => chain;
  return chain;
};
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: (t: string) => query(t), rpc: (...args: unknown[]) => rpc(...args) } }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ currentMembership: { role: 'owner' } }) }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast: vi.fn() }) }));

import { RomaxOpportunityQuotation } from '@/components/provider/RomaxOpportunityQuotation';

const price = async () => (await screen.findByLabelText('Precio unitario Partida de prueba')) as HTMLInputElement;
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Guardar nueva versión' }));

beforeEach(() => { rpc.mockReset(); version = 1; });
afterEach(cleanup);

test('a conflict shows the other version, says so and does not send the save again', async () => {
  rpc.mockImplementation(async () => {
    version = 2;
    return { data: null, error: { code: '40001', message: 'Quotation version changed; reload before saving' } };
  });
  render(<RomaxOpportunityQuotation opportunityId="o1" organizationId="org-1" refreshKey={0} activeTab="economic" />);
  fireEvent.change(await price(), { target: { value: '15' } });
  save();
  await screen.findByText(/La cotización cambió/);
  expect((await price()).value).toBe('20');
  expect(rpc).toHaveBeenCalledTimes(1);
});

test('another error keeps what was typed', async () => {
  rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'Not authorized' } });
  render(<RomaxOpportunityQuotation opportunityId="o1" organizationId="org-1" refreshKey={0} activeTab="economic" />);
  fireEvent.change(await price(), { target: { value: '15' } });
  save();
  await screen.findByText('Error al guardar');
  expect((await price()).value).toBe('15');
});
