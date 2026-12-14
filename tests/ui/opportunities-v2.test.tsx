// @vitest-environment jsdom
// GMAIL-V2-01. Synthetic data only; the database and the session are replaced.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

const rows: Record<string, unknown[]> = {
  romax_opportunities: [
    { id: '11111111-1111-4111-8111-111111111111', status: 'new', classification: 'quote_request', classification_reason: 'gmail_ai:verified_new_request', match_status: 'unmatched', subject: 'Cotización creada por IA', sender_email: 'a@cliente.example', received_at: '2026-12-10T15:00:00Z', source_system: 'gmail', commercial_client_id: null, commercial_site_id: null, commercial_contact_id: null },
    { id: '22222222-2222-4222-8222-222222222222', status: 'quoted', classification: 'quote_request', classification_reason: null, match_status: 'unmatched', subject: 'Solicitud anterior', sender_email: 'b@cliente.example', received_at: '2026-11-01T15:00:00Z', source_system: 'gmail', commercial_client_id: null, commercial_site_id: null, commercial_contact_id: null },
  ],
};
const query = (table: string) => {
  const result = { data: rows[table] ?? [], count: (rows[table] ?? []).length, error: null };
  const chain: unknown = new Proxy({}, {
    get: (_t, key) => key === 'then' ? (done: (v: unknown) => void) => done(result) : () => chain,
  });
  return chain;
};
vi.mock('@/integrations/supabase/client', () => ({
  supabase: { from: (table: string) => query(table), rpc: () => Promise.resolve({ data: null, error: null }), functions: { invoke: () => Promise.resolve({ data: { status: 'disconnected' }, error: null }) } },
}));
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'u' },
    currentOrganization: { id: 'a76fb740-78cf-4ed5-97dd-1e1e24fcab68', status: 'active', organizationType: 'provider_company' },
    currentMembership: { organizationId: 'a76fb740-78cf-4ed5-97dd-1e1e24fcab68', role: 'owner', isActive: true },
  }),
}));

afterEach(cleanup);

test('two main tabs, confirmed and pending inside requests, evaluation kept as technical access', async () => {
  vi.stubEnv('VITE_ROMAX_AI_ALERTS_ENABLED', 'true');
  vi.stubEnv('VITE_ROMAX_AI_EVALUATION_ENABLED', 'true');
  const { default: OpportunitiesView } = await import('@/components/provider/OpportunitiesView');
  render(<OpportunitiesView />);
  const tabs = () => screen.getAllByRole('tab').map((t) => t.textContent);
  expect(tabs()).toEqual(['Solicitudes', 'Bandeja Gmail', 'Confirmadas', 'Por evaluar']);
  await waitFor(() => expect(screen.getAllByText('Cotización creada por IA').length).toBeGreaterThan(0));
  expect(screen.getAllByText('Solicitud anterior').length).toBeGreaterThan(0);
  expect(screen.getAllByText('Confirmada por IA').length).toBeGreaterThan(0);
  expect(screen.getAllByText('Confirmada manualmente').length).toBeGreaterThan(0);
  fireEvent.change(screen.getByLabelText('Confirmación'), { target: { value: 'ai' } });
  expect(screen.queryByText('Solicitud anterior')).toBeNull();
  expect(screen.queryByRole('tab', { name: 'Evaluación IA' })).toBeNull();
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Bandeja Gmail' }), { button: 0 });
  expect(screen.getByText('Acceso técnico: historial de Evaluación IA')).toBeTruthy();
  expect(screen.getByText('Excluidos recuperables')).toBeTruthy();
});
