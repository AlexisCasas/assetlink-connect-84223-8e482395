// @vitest-environment jsdom
// Synthetic data only; the database is replaced.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { defaultIntent, draftProblem, isLikelyIrrelevant } from '@/components/provider/aiAlerts';

const rpc = vi.fn();
let alerts: Record<string, unknown>[] = [];
let decisions: Record<string, unknown>[] = [];
let exclusions: Record<string, unknown>[] = [];
const query = (rows: () => Record<string, unknown>[]) => {
  const chain: Record<string, unknown> = {
    then: (done: (v: unknown) => unknown) => Promise.resolve({ data: rows(), error: null, count: rows().length }).then(done),
  };
  for (const name of ['select', 'eq', 'is', 'in', 'order', 'range']) chain[name] = () => chain;
  return chain;
};
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  from: (table: string) => query(() => (table === 'romax_gmail_ai_alerts' ? alerts : table === 'romax_gmail_ai_exclusions' ? exclusions : decisions)),
  rpc: (...args: unknown[]) => rpc(...args),
} }));

import AiAlertsPanel from '@/components/provider/AiAlertsPanel';

const alert = (id: string, subject: string, extra: Record<string, unknown> = {}) => ({
  id, reason: 'automation_disabled', evidence: [{ excerpt: 'Frase de prueba' }], candidate_opportunity_ids: [], created_at: '2026-10-01T00:00:00Z',
  subject, sender_email: 'comprador@example.test', received_at: '2026-10-01T00:00:00Z', snippet: 'Extracto de prueba', ...extra,
});
const opportunity = { id: 'opp-1', status: 'new', subject: 'Oportunidad de prueba', sender_email: 'comprador@example.test', received_at: '2026-09-01T00:00:00Z' };

beforeEach(() => {
  rpc.mockReset();
  rpc.mockResolvedValue({ data: { outcome: 'resolved', opportunity_id: 'opp-1' }, error: null });
  alerts = [alert('a1', 'Pedido de prueba'), alert('a2', 'Oferta de prueba', { reason: 'unverified_exclusion' })];
  decisions = [{ alert_id: 'a1', intent: 'quote_request' }, { alert_id: 'a2', intent: 'promotion' }];
  exclusions = [alert('x1', 'Boletín de prueba', { reason: 'verified_noncommercial', intent: 'promotion' })];
});
afterEach(cleanup);

const onResolved = vi.fn(async () => undefined);
const open = async () => {
  render(<AiAlertsPanel organizationId="org-1" opportunities={[opportunity as never]} onResolved={onResolved} onOpenOpportunity={() => undefined} />);
  await screen.findByText('Pedido de prueba');
};
const button = (name: string | RegExp) => screen.getByRole('button', { name });

test('advertising stays out of the default list but is not lost', async () => {
  await open();
  expect(screen.queryByText('Oferta de prueba')).toBeNull();
  fireEvent.click(button('Probablemente irrelevantes (1)'));
  expect(screen.getByText('Oferta de prueba')).toBeTruthy();
});

test('nothing is saved without a reason, then the correction is sent once', async () => {
  await open();
  const card = screen.getByTestId('ai-alert');
  expect(card.textContent).toContain('Propuesta: Solicitud de cotización');
  expect(card.textContent).toContain('comprador@example.test');
  expect(card.textContent).toContain('Frase de prueba');
  fireEvent.click(within(card).getByRole('button', { name: 'Crear oportunidad' }));
  fireEvent.click(button('Confirmar'));
  expect(screen.getByRole('alert').textContent).toContain('motivo');
  expect(rpc).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Motivo'), { target: { value: '  Pide precio  ' } });
  const form = button('Confirmar').closest('form') as HTMLFormElement;
  fireEvent.submit(form);
  fireEvent.submit(form);
  await screen.findByText('Decisión registrada.');
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(rpc).toHaveBeenCalledWith('romax_commercial_alert_resolve', {
    p_org: 'org-1', p_alert: 'a1', p_action: 'create', p_intent: 'quote_request', p_reason: 'Pide precio', p_opportunity: null,
  });
  expect(onResolved).toHaveBeenCalled();
});

test('linking needs an opportunity, and a resolution by someone else is reported', async () => {
  rpc.mockResolvedValue({ data: { outcome: 'already_resolved', opportunity_id: null }, error: null });
  await open();
  fireEvent.click(button('Vincular a una existente'));
  fireEvent.change(screen.getByLabelText('Motivo'), { target: { value: 'Es el mismo pedido' } });
  fireEvent.click(button('Confirmar'));
  expect(screen.getByRole('alert').textContent).toContain('oportunidad');
  fireEvent.change(screen.getByLabelText('Oportunidad'), { target: { value: 'opp-1' } });
  fireEvent.click(button('Confirmar'));
  await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Otra persona'));
});

test('a failed save says so', async () => {
  rpc.mockResolvedValue({ data: null, error: { message: 'x' } });
  await open();
  fireEvent.click(button('Descartar'));
  fireEvent.change(screen.getByLabelText('Motivo'), { target: { value: 'No corresponde' } });
  fireEvent.click(button('Confirmar'));
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('No se pudo guardar'));
});

test('excluded mail has its own history and can be brought back', async () => {
  rpc.mockResolvedValue({ data: { outcome: 'recovered', alert_id: 'a3' }, error: null });
  await open();
  expect(screen.queryByText('Boletín de prueba')).toBeNull();
  fireEvent.click(button('Excluidos'));
  await screen.findByText('Boletín de prueba');
  expect(screen.queryByText('Pedido de prueba')).toBeNull();
  fireEvent.click(button('Recuperar'));
  await screen.findByText(/Correo recuperado/);
  expect(rpc).toHaveBeenCalledWith('romax_commercial_exclusion_recover', { p_org: 'org-1', p_exclusion: 'x1' });
});

test('rules', () => {
  expect(defaultIntent('create', 'promotion')).toBe('');
  expect(isLikelyIrrelevant({ intent: 'operational', reason: 'unverified_exclusion' })).toBe(false);
  expect(isLikelyIrrelevant({ intent: 'other', reason: 'conflicting_match' })).toBe(false);
  expect(draftProblem({ action: 'create', intent: 'spam', reason: 'abc', opportunity: '' })).toContain('clasificación');
});
