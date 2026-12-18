// @vitest-environment jsdom
// Synthetic data only. Nothing here reaches a server: every query is a fixture.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const ORG = 'a76fb740-78cf-4ed5-97dd-1e1e24fcab68';
const id = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const TXT = 'text/plain', PDF = 'application/pdf';
const file = (n: number, filename: string, patch: object = {}) => ({ id: id(n), organization_id: ORG, opportunity_id: id(1), filename, mime_type: TXT, size_bytes: 100, source_system: 'gmail', availability_status: 'released_unscanned', scan_status: 'pending', processing_status: 'downloaded', restriction_code: null, ...patch });
const job = (n: number, status: string, error_code: string | null = null) => ({ job_id: id(30 + n), attachment_id: id(n), generation: 1, status, parser_version: 'txt-restricted-v2', source_hash: 'a'.repeat(64), attempts: 0, created_at: '2026-01-01T00:00:00Z', finished_at: null, error_code, run_id: ['succeeded', 'partial', 'failed', 'unsupported'].includes(status) ? id(60 + n) : null });
const files = [file(2, 'pendiente.txt'), file(3, 'proceso.txt'), file(4, 'listo.pdf', { mime_type: PDF }), file(5, 'virus.txt'), file(6, 'fallo.txt'), file(7, 'imagen.pdf', { mime_type: PDF }), file(8, 'nuevo.txt'), file(9, 'bloqueado.txt', { availability_status: 'blocked' })];
const jobs = [job(2, 'queued'), job(3, 'running'), job(4, 'partial', 'unsupported_format'), job(5, 'failed', 'unsafe_structure'), job(6, 'failed', 'worker_error'), job(7, 'unsupported', 'no_text')];
const evidence = [
  { ordinal: 1, location: { line: 1 }, excerpt: 'Objeto: Mantenimiento ficticio' },
  { ordinal: 2, location: { line: 2 }, excerpt: 'Plazo para enviar la cotización: 20/01/2027' },
  { ordinal: 3, location: { line: 3 }, excerpt: 'Plazo de ejecución: 5 días' },
];
const rpc = vi.fn((name: string, args: Record<string, unknown>) => {
  const data = name === 'romax_extract_read_jobs' ? jobs : name === 'romax_extract_read_evidence' ? (args.p_after === 0 ? evidence : []) : name === 'romax_extract_request_read' ? { status: 'queued' } : [];
  const result = Promise.resolve({ data, error: null });
  return Object.assign(result, { abortSignal: () => result });
});
const attachmentsQuery = () => { const chain: unknown = new Proxy({}, { get: (_t, key) => key === 'then' ? (done: (v: unknown) => void) => done({ data: files, error: null }) : () => chain }); return chain; };
vi.mock('@/integrations/supabase/client', () => ({ supabase: { from: () => attachmentsQuery(), rpc: (n: string, a: Record<string, unknown>) => rpc(n, a) } }));

beforeEach(() => { vi.resetModules(); rpc.mockClear(); });
afterEach(() => { cleanup(); vi.unstubAllEnvs(); });
async function panel(flag: string, owner = true) {
  vi.stubEnv('VITE_ROMAX_EXTRACTION_REQUEST_ENABLED', flag);
  const { default: Panel } = await import('@/components/provider/RequestExtraction');
  render(<Panel organizationId={ORG} opportunityId={id(1)} attachments={files as never} owner={owner} />);
  await waitFor(() => expect(screen.getByText('listo.pdf')).toBeTruthy());
  await waitFor(() => expect(screen.getByText('Listo para revisar')).toBeTruthy());
}
const row = (name: string) => screen.getByText(name, { selector: 'span' }).closest('li')!.textContent!;
const asked = () => rpc.mock.calls.filter(([n]) => n === 'romax_extract_request_read');
const requestButtons = () => screen.queryAllByRole('button', { name: /^(Solicitar lectura|Reintentar lectura)/ });

test('each file shows its state and what could not be read', async () => {
  await panel('true');
  expect(row('pendiente.txt')).toContain('Pendiente de escaneo');
  expect(row('proceso.txt')).toContain('En procesamiento');
  expect(row('listo.pdf')).toContain('Listo para revisar');
  expect(row('listo.pdf')).toContain('En PDF las tablas se leen como texto suelto');
  expect(row('virus.txt')).toContain('Rechazado');
  expect(row('fallo.txt')).toContain('Error');
  expect(row('imagen.pdf')).toContain('puede ser una imagen');
  expect(row('nuevo.txt')).toContain('Sin solicitar');
  expect(row('bloqueado.txt')).toContain('No elegible');
});

test('off by default: nothing can be requested', async () => {
  await panel('');
  expect(requestButtons()).toEqual([]);
  expect(screen.getByText('La solicitud de lectura no está activada.')).toBeTruthy();
  expect(asked()).toEqual([]);
});

test('someone who is not the owner cannot request', async () => {
  await panel('true', false);
  expect(requestButtons()).toEqual([]);
});

test('only a new or technically failed file is offered; the request carries no scan or reader choice', async () => {
  await panel('true');
  expect(requestButtons().map((b) => b.getAttribute('aria-label'))).toEqual(['Reintentar lectura de fallo.txt', 'Solicitar lectura de nuevo.txt']);
  fireEvent.click(screen.getByRole('button', { name: 'Solicitar lectura de nuevo.txt' }));
  expect(asked()).toEqual([]);
  const confirm = screen.getByRole('button', { name: 'Confirmar solicitud' });
  fireEvent.click(confirm); fireEvent.click(confirm);
  await waitFor(() => expect(screen.getByText(/Queda pendiente de escaneo/)).toBeTruthy());
  expect(asked()).toHaveLength(1);
  expect(Object.keys(asked()[0][1]).sort()).toEqual(['p_ack', 'p_doc', 'p_op', 'p_org', 'p_request', 'p_retry']);
  expect(asked()[0][1]).toMatchObject({ p_org: ORG, p_doc: id(8), p_retry: false });
});

test('an earlier reading is reported as such, not as a new request', async () => {
  await panel('true');
  rpc.mockImplementationOnce(() => { const r = Promise.resolve({ data: { status: 'succeeded' }, error: null }); return Object.assign(r, { abortSignal: () => r }); });
  fireEvent.click(screen.getByRole('button', { name: 'Solicitar lectura de nuevo.txt' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirmar solicitud' }));
  await waitFor(() => expect(screen.getByText(/ya tenía una lectura/)).toBeTruthy());
  expect(screen.queryByText(/Queda pendiente de escaneo/)).toBeNull();
});

test('detected data enters the draft only when marked, keeps its origin and never a price', async () => {
  const { default: Import } = await import('@/components/provider/DocumentDataImport');
  const draft = { requestedService: '', scope: '', missingInformation: '', technicalConsiderations: '', risks: '', items: [] };
  const apply = vi.fn();
  render(<Import org={ORG} op={id(1)} draft={draft} disabled={false} onApply={apply} />);
  expect(rpc).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Ver datos detectados' }));
  await waitFor(() => expect(screen.getByLabelText('Texto: Mantenimiento ficticio')).toBeTruthy());
  expect(screen.getAllByText('Origen · Línea 1').length).toBe(1);
  expect(screen.getByText(/no entra al análisis/)).toBeTruthy();
  expect(screen.getByRole('button', { name: /Agregar seleccionados/ })).toHaveProperty('disabled', true);
  fireEvent.click(screen.getByLabelText('Incluir: Mantenimiento ficticio'));
  fireEvent.change(screen.getByLabelText('Texto: Mantenimiento ficticio'), { target: { value: 'Mantenimiento ficticio corregido' } });
  expect(apply).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: /Agregar seleccionados/ }));
  expect(apply).toHaveBeenCalledTimes(1);
  expect(apply.mock.calls[0][0]).toMatchObject({ scope: 'Mantenimiento ficticio corregido', technicalConsiderations: '', items: [] });
  expect(rpc.mock.calls.every(([n]) => /_read_/.test(n))).toBe(true);
});
