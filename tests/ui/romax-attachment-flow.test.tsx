// @vitest-environment jsdom
// Synthetic data only. The real screen: reviewed proposals -> draft -> save -> open again, with origins and no price.
// The database is a fake that stores what the screen sends; the real rules are tested against Postgres in CI.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

type Row = Record<string, unknown>;
const ORG = 'a76fb740-78cf-4ed5-97dd-1e1e24fcab68', OP = 'b76fb740-78cf-4ed5-97dd-1e1e24fcab68';
const RUN = '11111111-1111-4111-8111-111111111111', DOC = '22222222-2222-4222-8222-222222222222', JOB = '33333333-3333-4333-8333-333333333333';
let analyses: Row[], items: Row[], calls: { fn: string; args: Row }[], candidates: Row[], saveError: string | null;
const toast = vi.fn();

const candidate = (ordinal: number, kind: string, proposal: Row, decision = 'accepted') =>
  ({ ordinal, kind, proposal, decision, revision: decision === 'pending' ? 0 : 1, correction: null, excerpt: 'texto literal', location: { line: ordinal } });
const tables = (): Record<string, Row[]> => ({
  romax_opportunities: [{ id: OP, status: 'new', subject: 'Solicitud ficticia', sender_email: 'qa@example.test', commercial_client_id: null, commercial_site_id: null }],
  romax_opportunity_analyses: [...analyses].reverse(),
  romax_opportunity_analysis_items: items,
  romax_opportunity_attachments: [{ id: DOC, filename: 'alcance-ficticio.txt', mime_type: 'text/plain' }],
  provider_cost_items: [], romax_opportunity_quote_versions: [], romax_item_price_decisions: [],
});
const query = (table: string) => {
  let rows = tables()[table] ?? [], single = false;
  const chain: unknown = new Proxy({}, { get: (_t, key) => {
    if (key === 'then') return (done: (v: unknown) => void) => done({ data: single ? rows[0] ?? null : rows, error: null });
    if (key === 'maybeSingle' || key === 'single') return () => { single = true; return chain; };
    if (key === 'eq') return (column: string, value: unknown) => { if (column === 'analysis_id') rows = rows.filter(r => r[column] === value); return chain; };
    return () => chain;
  } });
  return chain;
};
const rpc = (fn: string, args: Row) => {
  if (fn === 'romax_extract_read_jobs') return { abortSignal: () => Promise.resolve({ error: null, data: [{ job_id: JOB, attachment_id: DOC, generation: 1, status: 'partial', parser_version: 'txt-restricted-v2', source_hash: 'a'.repeat(64), attempts: 1, created_at: '2026-01-02T00:00:00Z', finished_at: null, error_code: 'limit', run_id: RUN }] }) };
  if (fn === 'romax_extract_read_candidates') return { abortSignal: () => Promise.resolve({ error: null, data: candidates }) };
  if (!fn.startsWith('romax_save_opportunity_analysis')) return Promise.resolve({ data: [], error: null });
  calls.push({ fn, args });
  if (saveError) return Promise.resolve({ data: null, error: { message: saveError } });
  const id = 'analysis-' + (analyses.length + 1);
  analyses.push({ id, version_number: analyses.length + 1, status: 'draft', source_type: 'manual', created_by: null, created_at: '2026-01-03T00:00:00Z',
    requested_service: args.p_requested_service, scope_of_work: args.p_scope_of_work, missing_information: args.p_missing_information,
    technical_considerations: args.p_technical_considerations, risks: args.p_risks, document_sources: args.p_document_sources ?? [] });
  items = items.concat((args.p_items as Row[]).map((item, n) => ({ ...item, id: id + '-' + n, analysis_id: id })));
  return Promise.resolve({ data: [{ analysis_id: id, version_number: analyses.length, created_new: true }], error: null });
};
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: (t: string) => query(t), rpc: (fn: string, a: Row) => rpc(fn, a), functions: { invoke: () => Promise.resolve({ data: null, error: null }) } } }));
vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u' }, currentOrganization: { id: ORG, status: 'active', organizationType: 'provider_company' }, currentMembership: { organizationId: ORG, role: 'owner', isActive: true } }) }));
vi.mock('@/lib/entityNavigation', () => ({ navigateToEntity: vi.fn() }));
vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }));

beforeEach(() => {
  analyses = []; items = []; calls = []; saveError = null; toast.mockClear(); vi.resetModules();
  candidates = [candidate(1, 'risk', { description: 'Trabajo en altura ficticio' }), candidate(2, 'item', { description: 'Plancha ficticia', quantity: '12', unit_raw: 'm2' }),
    candidate(3, 'item', { description: 'Andamio rechazado', quantity: '3', unit_raw: 'und' }, 'rejected'), candidate(4, 'item', { description: 'Pernos pendientes' }, 'pending')];
  vi.stubEnv('VITE_ROMAX_EXTRACTION_REVIEW_ENABLED', 'true');
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); });

async function open(flags: boolean) {
  vi.stubEnv('VITE_ROMAX_DOCUMENT_ORIGIN_ENABLED', String(flags));
  vi.stubEnv('VITE_ROMAX_DOCUMENT_LINE_ORIGIN_ENABLED', String(flags));
  const { default: View } = await import('@/components/provider/OpportunityAnalysisView');
  render(<View opportunityId={OP} />);
  await waitFor(() => expect(screen.getByText('Agregar al borrador')).toBeTruthy());
}
const add = async () => { fireEvent.click(screen.getByText('Agregar al borrador')); await waitFor(() => expect(screen.getByText('Agregar al borrador').closest('button')!.disabled).toBe(false)); };
const save = async () => { const before = calls.length; fireEvent.click(screen.getByText('Guardar análisis')); await waitFor(() => expect(calls.length).toBe(before + 1)); };

test('accepted proposals are saved with their origin, survive reopening, and no price is ever sent', async () => {
  await open(true);
  await add();
  await waitFor(() => expect(screen.getByDisplayValue('Plancha ficticia')).toBeTruthy());
  expect(screen.queryByDisplayValue('Andamio rechazado')).toBeNull();
  expect(screen.queryByDisplayValue('Pernos pendientes')).toBeNull();
  await add();                                                       // adding again duplicates nothing
  expect(screen.getAllByDisplayValue('Plancha ficticia')).toHaveLength(1);
  await save();
  expect(calls[0].fn).toBe('romax_save_opportunity_analysis_v4');
  expect((calls[0].args.p_items as Row[]).map(i => [(i.source_reference as Row).candidate, i.quantity, i.unit_code])).toEqual([[2, 12, 'm2']]);
  expect((calls[0].args.p_document_sources as Row[]).map(s => [s.field, s.line])).toEqual([['risks', 'Trabajo en altura ficticio']]);
  expect(JSON.stringify(calls[0].args)).not.toMatch(/price|precio/i);
  cleanup(); vi.resetModules();
  await open(false);                                                 // flags off again: what is stored is still shown and kept
  await waitFor(() => expect(screen.getByDisplayValue('Plancha ficticia')).toBeTruthy());
  expect(screen.getByText(/Origen en el documento: alcance-ficticio\.txt/)).toBeTruthy();
  expect(screen.getAllByText(/Riesgos: Trabajo en altura ficticio — alcance-ficticio\.txt · Línea 1/).length).toBeGreaterThan(0);
  await save();
  expect(calls[1].fn).toBe('romax_save_opportunity_analysis_v4');
  expect(((calls[1].args.p_items as Row[])[0].source_reference as Row).type).toBe('document_proposal');
  expect(calls[1].args.p_document_sources).toHaveLength(1);
});

test('with the origin flags off the proposals enter as text and the old function is used', async () => {
  await open(false);
  await add();
  await waitFor(() => expect(screen.getByDisplayValue('Plancha ficticia')).toBeTruthy());
  await save();
  expect(calls[0].fn).toBe('romax_save_opportunity_analysis_v2');
  expect(calls[0].args).not.toHaveProperty('p_document_sources');
  expect((calls[0].args.p_items as Row[])[0]).not.toHaveProperty('source_reference');
});

test('a proposal rejected after it entered is reported, and a refused save says what to do', async () => {
  await open(true);
  await add();
  await waitFor(() => expect(screen.getByDisplayValue('Plancha ficticia')).toBeTruthy());
  candidates = [candidate(2, 'item', { description: 'Plancha ficticia', quantity: '12', unit_raw: 'm2' }, 'rejected')];
  await add();
  await waitFor(() => expect(screen.getByText(/ahora está rechazada/)).toBeTruthy());
  saveError = 'Document origin not reviewed';
  await save();
  await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ description: expect.stringContaining('ya no está aceptada') })));
  expect(screen.getByDisplayValue('Plancha ficticia')).toBeTruthy(); // the draft is not lost
});
