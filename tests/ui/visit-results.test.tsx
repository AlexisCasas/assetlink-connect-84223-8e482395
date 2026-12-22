// @vitest-environment jsdom
// VISIT-02. Synthetic data only: invented subjects, no real client, supplier or person.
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
  romax_visit_results: [{ id: '1', opportunity_id: id(3), revision: 1, visited_on: '2026-01-04', technician: 'Técnico Demo', summary: 'Tablero con cableado antiguo.', conditions: '', missing: '', items: [{ item_type: 'material', description: 'Cable sintético', quantity: '40', unit_code: 'm' }], actor_name: 'Ana Prueba', created_at: '2026-01-05T15:00:00Z' }],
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
void order;
const env = { VITE_ROMAX_VISIT_ENABLED: 'true', VITE_ROMAX_VISIT_RESULTS_ENABLED: 'true' };

test('results are not offered while the feature is off', async () => {
  await open({ VITE_ROMAX_VISIT_ENABLED: 'true' }, id(3));
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Visita técnica' }), { button: 0 });
  expect(screen.queryByText('Resultados de la visita')).toBeNull();
  expect(read).not.toContain('romax_visit_results');
});

test('without a "requires visit" decision the analysis continues and no result form is offered', async () => {
  await open(env, id(2));
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Visita técnica' }), { button: 0 });
  expect(screen.getByText(/Si no la requiere, el análisis continúa con la información disponible/)).toBeTruthy();
  expect(screen.queryByText('Resultados de la visita')).toBeNull();
});

test('after a person decides "requires visit", the results are typed, validated and recorded with the current revision', async () => {
  await open(env, id(3));
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Visita técnica' }), { button: 0 });
  await waitFor(() => expect(screen.getByText(/Visita del 04\/01\/2026 · Técnico Demo/)).toBeTruthy());
  fireEvent.click(screen.getByRole('button', { name: 'Guardar resultados' }));
  expect(screen.getByRole('alert').textContent).toMatch(/fecha de la visita/);
  expect(rpc).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Fecha de la visita'), { target: { value: '2026-01-06' } });
  fireEvent.change(screen.getByLabelText('Quién hizo la visita'), { target: { value: 'Técnico Demo' } });
  fireEvent.change(screen.getByLabelText('Resumen de lo encontrado'), { target: { value: 'Se midió el recorrido del cable.' } });
  fireEvent.click(screen.getByRole('button', { name: 'Agregar partida' }));
  fireEvent.change(screen.getByLabelText('Descripción'), { target: { value: 'Cable sintético 16 mm' } });
  fireEvent.change(screen.getByLabelText('Unidad'), { target: { value: 'm' } });
  fireEvent.click(screen.getByRole('button', { name: 'Guardar resultados' }));
  await waitFor(() => expect(rpc).toHaveBeenCalledWith('romax_visit_result_record', expect.objectContaining({
    p_opportunity: id(3), p_expected: 1, p_visited_on: '2026-01-06', p_technician: 'Técnico Demo',
    p_items: [{ item_type: 'material', description: 'Cable sintético 16 mm', quantity: null, unit_code: 'm', note: null }] })));
  await waitFor(() => expect(screen.getByText(/Resultados guardados/)).toBeTruthy());
  expect(rpc.mock.calls.map((c) => (c as unknown as string[])[0])).toEqual(['romax_visit_result_record']);
});

test('the analysis import adds the latest result to the draft without saving or pricing', async () => {
  vi.stubEnv('VITE_ROMAX_VISIT_RESULTS_ENABLED', 'true');
  const { default: Import } = await import('@/components/provider/VisitResultsImport');
  const onApply = vi.fn();
  render(<Import org={ORG} op={id(3)} disabled={false} onApply={onApply} draft={{ requestedService: '', scope: '', missingInformation: '', technicalConsiderations: '', risks: '', items: [] }} />);
  fireEvent.click(screen.getByRole('button', { name: 'Agregar resultados de la visita' }));
  await waitFor(() => expect(onApply).toHaveBeenCalled());
  const draft = onApply.mock.calls[0][0];
  expect(draft.items).toEqual([expect.objectContaining({ description: 'Cable sintético', quantity: '40', unit_code: 'm', suggested_cost_item_id: '' })]);
  expect(draft.scope).toMatch(/Tablero con cableado antiguo/);
  expect(screen.getByText(/Nada se guarda hasta pulsar «Guardar análisis»/)).toBeTruthy();
  expect(rpc).not.toHaveBeenCalled();
});
