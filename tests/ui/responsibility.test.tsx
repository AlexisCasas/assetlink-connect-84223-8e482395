// @vitest-environment jsdom
// ROMAX-RESP-01A. Synthetic data only.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const ORG = 'a76fb740-78cf-4ed5-97dd-1e1e24fcab68';
const id = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const opportunity = (n: number, subject: string) => ({ id: id(n), organization_id: ORG, status: 'new', classification: 'quote_request', classification_reason: null, match_status: 'unmatched', subject, sender_email: 'a@cliente.example', received_at: `2026-01-0${n}T15:00:00Z`, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z', source_system: 'manual', source_thread_id: null, commercial_client_id: null, commercial_site_id: null, commercial_contact_id: null });
const tables: Record<string, unknown[]> = {
  romax_opportunities: [opportunity(1, 'Vencida ficticia'), opportunity(2, 'Asignada ficticia')],
  romax_request_current: [{ id: id(1), organization_id: ORG, opportunity_id: id(1), revision: 1, reviewed_at: '2026-01-02T00:00:00Z', snapshot: { deadline_date: '2020-01-02', deadline_time: null, specialty: null, additional_contacts: [], deadline_observations: [], provenance: {} } }],
  romax_responsible_current: [{ id: id(2), opportunity_id: id(2), revision: 1, member_id: 'm1', member_name: 'Persona Ficticia', note: '', actor_name: 'Otra Persona', created_at: '2026-01-02T00:00:00Z' }],
};
const read: string[] = [];
const rpc = vi.fn((name: string) => Promise.resolve({ data: name === 'romax_responsible_candidates' ? [{ member_id: 'm1', name: 'Persona Ficticia' }] : { outcome: 'saved' }, error: null }));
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
  await waitFor(() => expect(screen.getAllByText('Vencida ficticia').length).toBeGreaterThan(0));
}
const on = { VITE_ROMAX_ASSIGNMENT_ENABLED: 'true' };

test('off by default: nothing about responsibility is read or shown', async () => {
  await open({ VITE_ROMAX_ASSIGNMENT_ENABLED: '' });
  expect(screen.queryByLabelText('Responsable')).toBeNull();
  expect(read.filter((t) => /responsible|not_quoted/.test(t))).toEqual([]);
  expect(rpc).not.toHaveBeenCalled();
});

test('the list shows who is responsible and filters expired requests without reason', async () => {
  await open(on);
  expect(screen.getAllByText('Responsable: Persona Ficticia').length).toBeGreaterThan(0);
  expect(screen.getAllByText('Vencida sin motivo registrado').length).toBeGreaterThan(0);
  fireEvent.change(screen.getByLabelText('Vencidas sin cotizar'), { target: { value: 'missing' } });
  expect(screen.queryByText('Asignada ficticia')).toBeNull();
  fireEvent.change(screen.getByLabelText('Vencidas sin cotizar'), { target: { value: 'all' } });
  fireEvent.change(screen.getByLabelText('Responsable'), { target: { value: 'm1' } });
  expect(screen.queryByText('Vencida ficticia')).toBeNull();
});

test('assigning and explaining send what the person chose', async () => {
  await open(on, id(1));
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Responsable' }), { button: 0 });
  const save = screen.getByRole('button', { name: 'Guardar responsable' });
  expect(save.hasAttribute('disabled')).toBe(true);
  fireEvent.change(screen.getByRole('combobox', { name: 'Responsable' }), { target: { value: 'm1' } });
  fireEvent.click(save);
  await waitFor(() => expect(rpc).toHaveBeenCalledWith('romax_responsible_assign', expect.objectContaining({ p_opportunity: id(1), p_member: 'm1', p_expected: 0 })));
  await waitFor(() => expect(screen.getByLabelText('Motivo').closest('fieldset')!.disabled).toBe(false));
  fireEvent.change(screen.getByLabelText('Motivo'), { target: { value: 'Motivo ficticio' } });
  fireEvent.click(screen.getByRole('button', { name: 'Registrar motivo' }));
  await waitFor(() => expect(rpc).toHaveBeenCalledWith('romax_not_quoted_record', expect.objectContaining({ p_action: 'recorded', p_reason: 'Motivo ficticio' })));
});

test('a discarded request keeps its state but is not flagged nor listed as unquoted', async () => {
  const past = { deadline_date: '2020-01-02', deadline_time: null, specialty: null, additional_contacts: [], deadline_observations: [], provenance: {} };
  const saved = { rows: tables.romax_opportunities, reviews: tables.romax_request_current };
  tables.romax_opportunities = [...saved.rows, { ...opportunity(3, 'Descartada ficticia'), status: 'discarded' }];
  tables.romax_request_current = [...saved.reviews, { id: id(3), organization_id: ORG, opportunity_id: id(3), revision: 1, reviewed_at: '2026-01-02T00:00:00Z', snapshot: past }];
  try {
    await open(on);
    expect(screen.getAllByText('Descartada ficticia').length).toBeGreaterThan(0);
    // Only the open one is flagged: one line in the table and one in the card.
    expect(screen.getAllByText('Vencida sin motivo registrado')).toHaveLength(2);
    fireEvent.change(screen.getByLabelText('Vencidas sin cotizar'), { target: { value: 'missing' } });
    expect(screen.queryByText('Descartada ficticia')).toBeNull();
    expect(screen.getAllByText('Vencida ficticia').length).toBeGreaterThan(0);
  } finally {
    tables.romax_opportunities = saved.rows; tables.romax_request_current = saved.reviews;
  }
});

