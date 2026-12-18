// @vitest-environment jsdom
// Synthetic data only; the database is replaced.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const rpc = vi.fn();
vi.mock('@/integrations/supabase/client', () => ({ supabase: { rpc: (...args: unknown[]) => rpc(...args), from: vi.fn() } }));

import IdentificationPanel from '@/components/provider/IdentificationPanel';

const clients = [{ id: 'c1', business_name: 'Andina Retail', is_active: true }, { id: 'c2', business_name: 'Pacifico Foods', is_active: true }];
const sites = [{ id: 's1', commercial_client_id: 'c1', site_name: 'Tienda Uno', is_active: true }];
const contacts = [{ id: 'k1', commercial_client_id: 'c1', commercial_site_id: null, full_name: 'Ana Prueba', email: 'ana@andina.example', is_active: true }];
const proposal = {
  status: 'proposed', method: 'contact_email', sender_verified: false, client_id: 'c1', site_id: 's1', contact_id: 'k1',
  candidates: [{ client_id: 'c1', evidence: [{ method: 'contact_email', value: 'ana@andina.example' }] }],
};
const show = (extra: Record<string, unknown> = {}) => render(<IdentificationPanel organizationId="org" canManageMaster={false}
  clients={clients} sites={sites} contacts={contacts} onSaved={() => Promise.resolve()}
  opportunity={{ id: 'o1', status: 'new', match_status: 'suggested', suggested_match: proposal, commercial_client_id: null,
    commercial_site_id: null, commercial_contact_id: null, ...extra } as never} />);

beforeEach(() => { rpc.mockReset(); rpc.mockResolvedValue({ data: {}, error: null }); });
afterEach(cleanup);

test('shows the proposal with its evidence and saves it only when confirmed', async () => {
  show();
  expect(screen.getByText('Andina Retail', { selector: 'strong' })).toBeTruthy();
  expect(screen.getByText(/Remitente no verificado/)).toBeTruthy();
  expect(rpc).not.toHaveBeenCalled();
  expect((screen.getByRole('button', { name: 'Confirmar' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('checkbox', { name: /Verifiqué que la sede propuesta/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirmar' }));
  await waitFor(() => expect(rpc).toHaveBeenCalledTimes(1));
  const [name, args] = rpc.mock.calls[0];
  expect(name).toBe('romax_save_request_review');
  expect(args.p_snapshot).toMatchObject({ client_id: 'c1', site_id: 's1', contact_id: 'k1' });
  expect(args.p_expected).toBe(0);
});

test('correcting the client drops the site and contact of the other one', async () => {
  show();
  fireEvent.click(screen.getByRole('button', { name: 'Corregir' }));
  fireEvent.change(screen.getByLabelText('Cliente'), { target: { value: 'c2' } });
  fireEvent.click(screen.getByRole('button', { name: 'Guardar vinculación' }));
  await waitFor(() => expect(rpc).toHaveBeenCalledTimes(1));
  expect(rpc.mock.calls[0][1].p_snapshot).toMatchObject({ client_id: 'c2', site_id: null, contact_id: null });
});

test('rejects without saving a link', async () => {
  show();
  fireEvent.click(screen.getByRole('button', { name: 'Rechazar' }));
  await waitFor(() => expect(rpc).toHaveBeenCalledWith('romax_opportunity_reject_identification', { p_org: 'org', p_opportunity: 'o1' }));
  expect(rpc).toHaveBeenCalledTimes(1);
});

test('an ambiguous or confirmed request cannot be confirmed with one click', () => {
  show({ match_status: 'ambiguous', suggested_match: { status: 'ambiguous', candidates: [] } });
  expect(screen.queryByRole('button', { name: 'Confirmar' })).toBeNull();
  cleanup();
  show({ match_status: 'confirmed', commercial_client_id: 'c1' });
  expect(screen.queryByRole('button', { name: 'Confirmar' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Rechazar' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Volver a identificar' })).toBeNull();
});

test('verified automatic association requires no confirmation or write', () => {
  show({ match_status: 'confirmed', commercial_client_id: 'c1', commercial_site_id: 's1', commercial_contact_id: 'k1',
    suggested_match: { ...proposal, sender_verified: true, assignment: 'automatic' } });
  expect(screen.getByText('Vinculación automática verificada.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Confirmar' })).toBeNull();
  expect(rpc).not.toHaveBeenCalled();
});

test('correction does not preselect an unconfirmed site or contact', () => {
  show();
  fireEvent.click(screen.getByRole('button', { name: 'Corregir' }));
  expect((screen.getByLabelText('Sede') as HTMLSelectElement).value).toBe('');
  expect((screen.getByLabelText('Contacto') as HTMLSelectElement).value).toBe('');
  expect(rpc).not.toHaveBeenCalled();
});

test('a saved proposal whose site came only from the contact is flagged', () => {
  show();
  expect(screen.getByRole('alert').textContent).toMatch(/se propuso a partir del contacto/);
});

test('a site named in the request is not flagged', () => {
  show({ suggested_match: { ...proposal, candidates: [{ client_id: 'c1', evidence: [{ method: 'site_code', value: 'ar-014' }] }] } });
  expect(screen.queryByRole('alert')).toBeNull();
});

test('changing the proposed site requires a new review', () => {
  const opportunity = { id: 'o1', status: 'new', match_status: 'suggested', suggested_match: proposal, commercial_client_id: null, commercial_site_id: null, commercial_contact_id: null };
  const props = { organizationId: 'org', canManageMaster: false, clients, sites, contacts, onSaved: async () => {} };
  const view = render(<IdentificationPanel {...props} opportunity={opportunity as never} />);
  fireEvent.click(screen.getByRole('checkbox', { name: /Verifiqué que la sede propuesta/ }));
  expect((screen.getByRole('button', { name: 'Confirmar' }) as HTMLButtonElement).disabled).toBe(false);
  view.rerender(<IdentificationPanel {...props} opportunity={{ ...opportunity, suggested_match: { ...proposal, site_id: 's2' } } as never} />);
  expect((screen.getByRole('button', { name: 'Confirmar' }) as HTMLButtonElement).disabled).toBe(true);
});
