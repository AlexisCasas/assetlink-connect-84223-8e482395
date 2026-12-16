// @vitest-environment jsdom
// PRI-01A.2. Synthetic data only. The 3 calendar days are a fixture, NOT a rule approved by ROMAX.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const ORG = 'a76fb740-78cf-4ed5-97dd-1e1e24fcab68';
const id = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const lima = (days: number) => new Date(Date.now() + days * 86400000).toLocaleDateString('en-CA', { timeZone: 'America/Lima' });
const opportunity = (n: number, subject: string, patch: object = {}) => ({ id: id(n), organization_id: ORG, status: 'new', classification: 'quote_request', classification_reason: null, match_status: 'unmatched', subject, sender_email: 'a@cliente.example', received_at: `2026-01-${String(30 - n).padStart(2, '0')}T15:00:00Z`, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z', source_system: 'gmail', source_thread_id: 'thread-' + n, commercial_client_id: null, commercial_site_id: null, commercial_contact_id: null, ...patch });
const review = (n: number, days: number) => ({ id: id(n), organization_id: ORG, opportunity_id: id(n), revision: 1, reviewed_at: '2026-01-02T00:00:00Z', snapshot: { title: null, deadline_date: lima(days), deadline_time: null, deadline_note: null, specialty: null, client_id: null, additional_contacts: [], deadline_observations: [], provenance: {} } });
const tables: Record<string, unknown[]> = {
  romax_opportunities: [opportunity(1, 'Sin plazo revisado'), opportunity(2, 'Plazo lejano'), opportunity(3, 'Vence mañana'), opportunity(4, 'Ya venció')],
  romax_request_current: [review(2, 30), review(3, 1), review(4, -2)],
  romax_priority_current: [{ id: id(2), opportunity_id: id(2), revision: 1, level: 'attention', reason: 'Visita ya coordinada', computed_level: 'scheduled', computed_reason: 'x', config_version: 'fixture', context: { deadline: lima(30), client: null, specialty: null, signal: '2026-01-03T00:00:00Z' }, actor_name: 'Persona ficticia', created_at: '2026-01-02T00:00:00Z' }],
  romax_gmail_ai_messages: [{ id: 'm1', thread_id: 'thread-2', intent: 'adjustment', received_at: '2026-01-03T00:00:00Z' }],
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

const config = JSON.stringify({ version: 'fixture', attentionDays: 3, dayKind: 'calendar', deadlineMeaning: 'quote_submission', order: ['attention', 'overdue', 'missing', 'scheduled'], tieBreak: 'oldest' });
beforeEach(() => { vi.resetModules(); read.length = 0; rpc.mockClear(); });
afterEach(() => { cleanup(); vi.unstubAllEnvs(); });
async function open(env: Record<string, string>, focus?: string) {
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  const { default: View } = await import('@/components/provider/OpportunitiesView');
  render(<View focusOpportunityId={focus} />);
  await waitFor(() => expect(screen.getAllByText('Plazo lejano').length).toBeGreaterThan(0));
}
const order = () => within(screen.getAllByRole('table', { hidden: true })[0]).getAllByRole('button', { name: /Ver solicitud/, hidden: true }).map((b) => b.getAttribute('aria-label')!.replace('Ver solicitud: ', ''));

test('off by default: the inbox is unchanged and nothing about priority is read', async () => {
  await open({ VITE_ROMAX_PRIORITY_ENABLED: '' });
  expect(screen.queryByLabelText('Prioridad')).toBeNull();
  expect(screen.queryByText('Atender primero')).toBeNull();
  expect(read.filter((t) => /priority|quote_sent/.test(t))).toEqual([]);
});

test('on without an approved configuration: no level is calculated', async () => {
  await open({ VITE_ROMAX_PRIORITY_ENABLED: 'true' });
  expect(screen.getByText(/Prioridad sin configurar/)).toBeTruthy();
  expect(screen.queryByLabelText('Prioridad')).toBeNull();
  expect(screen.queryByLabelText('Ordenar por')).toBeNull();
});

test('levels with reasons, optional order and filter, manual value kept and flagged', async () => {
  await open({ VITE_ROMAX_PRIORITY_ENABLED: 'true', VITE_ROMAX_PRIORITY_CONFIG: config, VITE_ROMAX_AI_ALERTS_ENABLED: 'true' });
  expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Solicitudes', 'Bandeja Gmail', 'Confirmadas', 'Por evaluar']);
  // The default order stays the one of the mock (receipt).
  expect(order()).toEqual(['Sin plazo revisado', 'Plazo lejano', 'Vence mañana', 'Ya venció']);
  for (const text of ['Falta plazo', 'Vencida por resolver', 'Ajustada a mano', 'Visita ya coordinada']) expect(screen.getAllByText(text).length).toBeGreaterThan(0);
  expect(screen.getAllByText(/Posible reajuste \(detectado/).length).toBeGreaterThan(0);
  fireEvent.change(screen.getByLabelText('Ordenar por'), { target: { value: 'priority' } });
  expect(order()).toEqual(['Vence mañana', 'Plazo lejano', 'Ya venció', 'Sin plazo revisado']);
  fireEvent.change(screen.getByLabelText('Prioridad'), { target: { value: 'missing' } });
  expect(order()).toEqual(['Sin plazo revisado']);
  fireEvent.click(screen.getByRole('button', { name: 'Limpiar filtros' }));
  expect(order()).toHaveLength(4);
});

test('a request without deadline can be given a criticality, keeping its level', async () => {
  await open({ VITE_ROMAX_PRIORITY_ENABLED: 'true', VITE_ROMAX_PRIORITY_CONFIG: config }, id(1));
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Prioridad' }), { button: 0 });
  fireEvent.change(screen.getByLabelText('Criticidad (solo sin plazo)'), { target: { value: 'critical' } });
  fireEvent.change(screen.getByLabelText('Motivo del ajuste'), { target: { value: 'Servicio detenido' } });
  fireEvent.click(screen.getByRole('button', { name: 'Guardar ajuste' }));
  await waitFor(() => expect(rpc).toHaveBeenCalledWith('romax_priority_adjust', expect.objectContaining({ p_level: null, p_criticality: 'critical', p_computed_level: 'missing' })));
});

test('a person confirms a readjustment with a reason', async () => {
  await open({ VITE_ROMAX_PRIORITY_ENABLED: 'true', VITE_ROMAX_PRIORITY_CONFIG: config }, id(2));
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Prioridad' }), { button: 0 });
  const confirm = screen.getByRole('button', { name: 'Confirmar reajuste' });
  expect(confirm.hasAttribute('disabled')).toBe(true);
  expect(rpc).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Motivo o referencia del reajuste'), { target: { value: 'Correo ficticio' } });
  fireEvent.click(confirm);
  await waitFor(() => expect(rpc).toHaveBeenCalledWith('romax_readjustment_record', expect.objectContaining({ p_opportunity: id(2), p_action: 'confirmed', p_reason: 'Correo ficticio', p_expected: 0 })));
});

test('adjustment and "quote sent" need what the database requires', async () => {
  await open({ VITE_ROMAX_PRIORITY_ENABLED: 'true', VITE_ROMAX_PRIORITY_CONFIG: config }, id(3));
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Prioridad' }), { button: 0 });
  const save = screen.getByRole('button', { name: 'Guardar ajuste' });
  fireEvent.change(screen.getByLabelText('Nivel'), { target: { value: 'missing' } });
  expect(save.hasAttribute('disabled')).toBe(true);
  fireEvent.change(screen.getByLabelText('Motivo del ajuste'), { target: { value: 'Falta confirmar la fecha' } });
  fireEvent.click(save);
  await waitFor(() => expect(rpc).toHaveBeenCalledWith('romax_priority_adjust', expect.objectContaining({ p_opportunity: id(3), p_expected: 0, p_level: 'missing', p_computed_level: 'attention', p_config_version: 'fixture' })));
  await waitFor(() => expect(screen.getByText('Registro guardado.')).toBeTruthy());
  rpc.mockClear();
  const send = screen.getByRole('button', { name: 'Confirmar cotización enviada' });
  fireEvent.change(screen.getByLabelText('Fecha y hora de envío (Lima)'), { target: { value: '2026-01-05T09:30' } });
  expect(send.hasAttribute('disabled')).toBe(true);
  fireEvent.change(screen.getByLabelText('Nota del envío'), { target: { value: 'Enviada por correo' } });
  fireEvent.click(send);
  await waitFor(() => expect(rpc).toHaveBeenCalledWith('romax_quote_sent_record', expect.objectContaining({ p_action: 'sent', p_sent_at: '2026-01-05T09:30:00-05:00', p_quote_version: null, p_expected: 0 })));
});
