// @vitest-environment jsdom
// Synthetic data only; the database and the server function are replaced.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

let revision = 0;
let refusal = 409;
const invoke = vi.fn();
const query = () => {
  const chain: Record<string, unknown> = {
    then: (done: (v: unknown) => unknown) => {
      const data = revision ? [{ organization_id: 'org-1', opportunity_id: 'o1', revision, reviewed_at: '2026-10-01T00:00:00Z', snapshot: {} }] : [];
      return Promise.resolve({ data, error: null, count: data.length }).then(done);
    },
  };
  for (const name of ['select', 'eq', 'in', 'order', 'range', 'limit', 'abortSignal']) chain[name] = () => chain;
  return chain;
};
vi.mock('@/integrations/supabase/client', () => ({ supabase: {
  from: () => query(), rpc: vi.fn(), functions: { invoke: (...args: unknown[]) => invoke(...args) },
} }));

import RequestEnrichment from '@/components/provider/RequestEnrichment';

const opportunity = { id: 'o1', status: 'new', source_system: 'gmail', subject: 'Solicitud de prueba', sender_email: 'comprador@example.test', received_at: '2026-10-01T00:00:00Z', snippet: 'Extracto de prueba' };
const onSaved = vi.fn(async () => undefined);
const saves = () => invoke.mock.calls.filter(([, options]) => options.body.action === 'save_enrichment');
const button = (name: string) => screen.getByRole('button', { name }) as HTMLButtonElement;

const rereadAndSave = async (meanwhile: () => void) => {
  render(<RequestEnrichment organizationId="org-1" opportunity={opportunity as never} clients={[]} sites={[]} contacts={[]} gmailAllowed canManageMaster={false} onSaved={onSaved} />);
  fireEvent.click(button('Enriquecer / revisar información'));
  fireEvent.click(button('Releer hilo Gmail'));
  await screen.findByText('Propuestas del hilo — no guardadas');
  await waitFor(() => expect(button('Revisar cambios').disabled).toBe(false));
  fireEvent.click(button('Revisar cambios'));
  meanwhile();
  fireEvent.click(button('Confirmar y guardar revisión'));
};

beforeEach(() => {
  revision = 0;
  refusal = 409;
  onSaved.mockClear();
  invoke.mockReset();
  invoke.mockImplementation(async (_name: string, options: { body: { action: string } }) =>
    options.body.action === 'enrichment_preview'
      ? { data: { enrichment: { subject: 'Solicitud de prueba', sender: 'comprador@example.test', excerpt: 'Extracto de prueba', reference: null, reference_kind: 'unknown', reference_verified: false, deadlines: [], source_received_at: '2026-10-01T00:00:00Z', text_source: 'plain', parser: 'romax-r3-gmail-2.2', category: 'quote_request', proof: 'synthetic-proof' } }, error: null }
      : { data: null, error: { context: new Response('{}', { status: refusal }) } });
});
afterEach(cleanup);

test('someone else saved first: it says so, saves once and blocks saving over their version', async () => {
  await rereadAndSave(() => { revision = 1; });
  await screen.findByText(/La solicitud cambió: otra persona guardó una revisión/);
  expect(saves()).toHaveLength(1);
  expect(onSaved).toHaveBeenCalledTimes(1);
  expect(button('Revisar cambios').disabled).toBe(true);
  expect(screen.queryByRole('button', { name: 'Confirmar y guardar revisión' })).toBeNull();
  fireEvent.click(button('Cancelar'));
  expect(button('Enriquecer / revisar información')).toBeTruthy();
});

test('a refusal with no newer revision is not reported as a change by someone else', async () => {
  await rereadAndSave(() => undefined);
  await screen.findByText(/la propuesta de Gmail venció o cambió/);
  expect(screen.queryByText(/La solicitud cambió/)).toBeNull();
  expect(saves()).toHaveLength(1);
});

test('an unknown failure stays uncertain', async () => {
  refusal = 503;
  await rereadAndSave(() => undefined);
  await screen.findByText(/Resultado incierto/);
  expect(saves()).toHaveLength(1);
});
