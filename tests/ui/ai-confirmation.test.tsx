// @vitest-environment jsdom
// GMAIL-V2-04 (Q13). Synthetic data only; the database is replaced.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

const rpc = vi.fn((..._args: unknown[]) => Promise.resolve({ data: { outcome: 'corrected' }, error: null }));
const answer = (table: string) => table === 'romax_gmail_ai_decisions'
  ? { data: { intent: 'quote_request', reason: 'verified_new_request', classifier_version: 'mock', evidence: [{ excerpt: 'Solicitamos cotización' }], created_at: '2026-12-10T15:00:00Z' }, error: null }
  : { data: [], error: null };
vi.mock('@/integrations/supabase/client', () => ({
  supabase: {
    rpc: (...args: unknown[]) => rpc(...args),
    from: (table: string) => {
      const chain: unknown = new Proxy({}, { get: (_t, k) => k === 'then' ? (f: (v: unknown) => void) => f(answer(table)) : k === 'maybeSingle' ? () => Promise.resolve(answer(table)) : () => chain });
      return chain;
    },
  },
}));
import AiConfirmation from '@/components/provider/AiConfirmation';

afterEach(cleanup);

test('shows why it was confirmed and records a correction only with a reason', async () => {
  const saved = vi.fn(() => Promise.resolve());
  render(<AiConfirmation organizationId="org" opportunityId="o1" onSaved={saved} />);
  await waitFor(() => expect(screen.getByText(/Solicitamos cotización/)).toBeTruthy());
  fireEvent.click(screen.getByRole('button', { name: 'Descartar solicitud' }));
  fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
  expect(rpc).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Clasificación correcta'), { target: { value: 'other' } });
  fireEvent.change(screen.getByLabelText('Motivo'), { target: { value: 'No era una solicitud' } });
  fireEvent.click(screen.getByRole('button', { name: 'Guardar' }));
  await waitFor(() => expect(saved).toHaveBeenCalled());
  expect(rpc).toHaveBeenCalledWith('romax_commercial_confirmation_correct', { p_org: 'org', p_opportunity: 'o1', p_action: 'discard', p_intent: 'other', p_reason: 'No era una solicitud' });
});
