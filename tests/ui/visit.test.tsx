// @vitest-environment jsdom
// VISIT-01. Synthetic data only: invented subjects, no real client, supplier or person.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const ORG = 'a76fb740-78cf-4ed5-97dd-1e1e24fcab68';
const id = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const lima = (days: number) => new Date(Date.now() + days * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Lima' });
const opportunity = (n: number, subject: string, patch: object = {}) => ({ id: id(n), organization_id: ORG, status: 'new', classification: 'quote_request', classification_reason: null, match_status: 'unmatched', subject, sender_email: 'a@cliente.example', received_at: `2026-01-${String(30 - n).padStart(2, '0')}T15:00:00Z`, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z', source_system: 'gmail', source_thread_id: 'thread-' + n, commercial_client_id: null, commercial_site_id: null, commercial_contact_id: null, ...patch });
const LONG = ' Quedamos atentos a su respuesta y agradecemos de antemano la atención brindada a esta solicitud de cotización.';
const tables: Record<string, unknown[]> = {
  romax_opportunities: [
    opportunity(1, 'Cotización sede Norte', { snippet: 'Solicitamos una visita técnica a la sede norte para evaluar el cambio del sistema.' + LONG }),
    opportunity(2, 'Reposición de luminarias', { snippet: 'Requerimos el suministro de 20 unidades de luminarias LED de 18W para reposición en almacén, entrega en Lima.' + LONG }),
    opportunity(3, 'Pedido breve', { snippet: 'Favor cotizar.' }),
    opportunity(4, 'Bombas con adjunto', { snippet: 'Adjuntamos los términos de referencia para cotizar el servicio.' + LONG }),
  ],
  romax_attachment_metadata: [{ id: 'att-1', opportunity_id: id(4), filename: 'terminos.pdf', mime_type: 'application/pdf', size_bytes: 10, processing_status: 'detected', created_at: '2026-01-01T00:00:00Z' }],
  romax_visit_current: [{ id: id(3), opportunity_id: id(3), revision: 1, decision: 'required', suggested: 'undefined', rules_version: 'visit-rules-1', agreed: false, reason: 'El cliente confirmó por teléfono que hay que ir.', actor_name: 'Ana Prueba', created_at: '2026-01-05T15:00:00Z' }],
  romax_visit_decisions: [{ revision: 1, opportunity_id: id(3), decision: 'required', suggested: 'undefined', rules_version: 'visit-rules-1', agreed: false, reason: 'El cliente confirmó por teléfono que hay que ir.', actor_name: 'Ana Prueba', created_at: '2026-01-05T15:00:00Z' }],
};
const read: string[] = [];
const rpc = vi.fn(() => Promise.resolve({ data: { outcome: 'saved' }, error: null }));
const query = (table: string) => {
  read.push(table);
  const result = { data: tables[table] ?? [], count: (tables[table] ?? []).length, error: null };
  const chain: unknown = new Proxy({}, { get: (_t, key) => key === 'then' ? (done: (v: unknown) => void) => done(result) : () => chain });
  return chain;
};
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: (t: string) => query(t), rpc: (...a: unknown[]) => (rpc as (...x: unknown[]) => unknown)(...a), functions: { invoke: () => Promise.resolve({ data: { status: 'disconnected' }, error: null }) } } }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u' }, currentOrganization: { id: ORG, status: 'active', organizationType: 'provider_company' }, currentMembership: { organizationId: ORG, role: 'owner', isActive: true } }) }));
vi.mock('@/lib/entityNavigation', () => ({ navigateToEntity: vi.fn() }));
beforeEach(() => { vi.resetModules(); read.length = 0; rpc.mockClear(); });
afterEach(() => { cleanup(); vi.unstubAllEnvs(); });
async function open(env: Record<string, string>, focus?: string) {
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  const { default: View } = await import('@/components/provider/OpportunitiesView');
  render(<View focusOpportunityId={focus} />);
  await waitFor(() => expect(screen.getAllByText('Reposición de luminarias').length).toBeGreaterThan(0));
}
const order = () => within(screen.getAllByRole('table', { hidden: true })[0]).getAllByRole('button', { name: /Ver solicitud/, hidden: true }).map((b) => b.getAttribute('aria-label')!.replace('Ver solicitud: ', ''));

test('off by default: the inbox is unchanged and nothing about visits is read', async () => {
  await open({ VITE_ROMAX_VISIT_ENABLED: '' });
  expect(screen.queryByLabelText('Visita técnica')).toBeNull();
  expect(screen.queryByText(/Visita: /)).toBeNull();
  expect(read.filter((t) => /visit/.test(t))).toEqual([]);
});

test('each row shows the suggestion, a person decision replaces it, and the missing information is said', async () => {
  await open({ VITE_ROMAX_VISIT_ENABLED: 'true' });
  expect(screen.getAllByText('Visita: Requiere visita (sugerida)').length).toBeGreaterThan(0);
  expect(screen.getAllByText('Visita: Probablemente no requiere visita (sugerida)').length).toBeGreaterThan(0);
  expect(screen.getAllByText('Visita: Requiere visita (decidido por Ana Prueba)').length).toBeGreaterThan(0);
  expect(screen.getAllByText('Visita: Por definir (sugerida)').length).toBeGreaterThan(0);
  expect(screen.getAllByText('adjunto sin leer').length).toBeGreaterThan(0);
});

test('the filter narrows the inbox and clears with the other filters', async () => {
  await open({ VITE_ROMAX_VISIT_ENABLED: 'true' });
  const filter = screen.getByLabelText('Visita técnica');
  fireEvent.change(filter, { target: { value: 'required' } });
  expect(order()).toEqual(['Cotización sede Norte', 'Pedido breve']);
  fireEvent.change(filter, { target: { value: 'to_confirm' } });
  expect(order()).toEqual(['Cotización sede Norte', 'Reposición de luminarias']);
  fireEvent.change(filter, { target: { value: 'corrected' } });
  expect(order()).toEqual(['Pedido breve']);
  fireEvent.change(filter, { target: { value: 'undefined' } });
  expect(order()).toEqual(['Bombas con adjunto']);
  fireEvent.click(screen.getByRole('button', { name: 'Limpiar filtros' }));
  expect(order()).toHaveLength(4);
});

test('the detail shows the suggestion with its evidence and the unread attachment', async () => {
  await open({ VITE_ROMAX_VISIT_ENABLED: 'true' }, id(4));
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Visita técnica' }), { button: 0 });
  expect(screen.getAllByText('Por definir').length).toBeGreaterThan(0);
  expect(screen.getByText(/Hay 1 adjunto que el sistema aún no lee/)).toBeTruthy();
  expect(screen.getByText(/No bloquea la cotización ni programa ninguna visita/)).toBeTruthy();
  expect(screen.getByText(/Todavía nadie decidió/)).toBeTruthy();
});

test('confirming the suggestion records who and what the screen suggested, without a reason', async () => {
  await open({ VITE_ROMAX_VISIT_ENABLED: 'true' }, id(1));
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Visita técnica' }), { button: 0 });
  expect(screen.getByText(/«Solicitamos una visita técnica a la sede norte/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
  await waitFor(() => expect(rpc).toHaveBeenCalledWith('romax_visit_decide', expect.objectContaining({ p_opportunity: id(1), p_expected: 0, p_decision: 'required', p_suggested: 'required', p_rules_version: 'visit-rules-1', p_reason: '' })));
  await waitFor(() => expect(screen.getByText('Decisión guardada.')).toBeTruthy());
});

test('correcting needs a reason, and it goes with the suggestion that was shown', async () => {
  await open({ VITE_ROMAX_VISIT_ENABLED: 'true' }, id(1));
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Visita técnica' }), { button: 0 });
  fireEvent.click(screen.getByRole('radio', { name: 'No requiere visita' }));
  const save = screen.getByRole('button', { name: 'Guardar corrección' }) as HTMLButtonElement;
  expect(save.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('Motivo de la corrección (obligatorio)'), { target: { value: 'Ya conocemos la sede' } });
  expect(save.disabled).toBe(false);
  fireEvent.click(save);
  await waitFor(() => expect(rpc).toHaveBeenCalledWith('romax_visit_decide', expect.objectContaining({ p_decision: 'not_required', p_suggested: 'required', p_reason: 'Ya conocemos la sede' })));
  // Nothing else is written: no quote, status or schedule call.
  expect(rpc.mock.calls.map((c) => (c as unknown as string[])[0])).toEqual(['romax_visit_decide']);
});

test('an earlier decision is shown with its author and date, and the history is read', async () => {
  await open({ VITE_ROMAX_VISIT_ENABLED: 'true' }, id(3));
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Visita técnica' }), { button: 0 });
  await waitFor(() => expect(screen.getAllByText(/Ana Prueba/).length).toBeGreaterThan(1));
  expect(screen.getAllByText(/corrigió la sugerencia/).length).toBeGreaterThan(0);
  expect(screen.getAllByText(/El cliente confirmó por teléfono/).length).toBeGreaterThan(0);
  expect(read).toContain('romax_visit_decisions');
});
