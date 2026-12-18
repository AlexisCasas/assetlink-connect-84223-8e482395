// @vitest-environment jsdom
// Synthetic data only; the database and the Gmail function are replaced.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const invoke = vi.fn();
vi.mock('@/integrations/supabase/client', () => {
  const chain: Record<string, unknown> = {};
  for (const name of ['select', 'eq', 'order']) chain[name] = () => chain;
  chain.range = () => Promise.resolve({ data: [], count: 0, error: null });
  return { supabase: { from: () => chain, rpc: vi.fn(), functions: { invoke: (...args: unknown[]) => invoke(...args) } } };
});

import RequestEnrichment from '@/components/provider/RequestEnrichment';

const show = (source_system = 'gmail') => {
  render(<RequestEnrichment organizationId="org" clients={[]} sites={[]} contacts={[]} gmailAllowed canManageMaster={false}
    onSaved={() => Promise.resolve()} opportunity={{ id: 'o1', subject: 'Pedido sintético', snippet: '', sender_email: 'ana@andina.example', source_system } as never} />);
  fireEvent.click(screen.getByRole('button', { name: /Enriquecer/ }));
};
const reread = () => screen.getByRole('button', { name: 'Releer hilo Gmail' }) as HTMLButtonElement;

beforeEach(() => invoke.mockReset());
afterEach(cleanup);

test('rereading is disabled with its reason when the server has it off', async () => {
  invoke.mockResolvedValue({ data: { status: 'connected', enrichment_enabled: false }, error: null });
  show();
  await waitFor(() => expect(reread().disabled).toBe(true));
  expect(screen.getByText(/desactivada en el servidor/)).toBeTruthy();
});

test.each([
  ['the server has it on', { data: { status: 'connected', enrichment_enabled: true }, error: null }],
  ['an older server does not say', { data: { status: 'connected' }, error: null }],
  ['the status call fails', { data: null, error: new Error('down') }],
])('rereading stays available when %s', async (_case, response) => {
  invoke.mockResolvedValue(response);
  show();
  await waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
  expect(reread().disabled).toBe(false);
  expect(screen.queryByText(/desactivada en el servidor/)).toBeNull();
});

test('a request that did not come from Gmail asks nothing', () => {
  show('manual');
  expect(screen.queryByRole('button', { name: 'Releer hilo Gmail' })).toBeNull();
  expect(invoke).not.toHaveBeenCalled();
});
