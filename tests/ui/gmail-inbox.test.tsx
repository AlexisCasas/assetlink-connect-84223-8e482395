// @vitest-environment jsdom
// Synthetic data only; the server function is replaced. jsdom does not lay out, so the mobile rule is checked by class.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

const invoke = vi.fn();
vi.mock('@/integrations/supabase/client', () => ({ supabase: { functions: { invoke: (...args: unknown[]) => invoke(...args) } } }));

import GmailConnectionPanel, { gmailConnection } from '@/components/provider/GmailConnectionPanel';

const candidate = (n: number, category: string, subject: string) => ({
  thread_id: 't-' + n, subject, sender: `remitente${n}@cliente.example`, received_at: '2026-12-10T15:00:00Z', snippet: 'Texto inventado.',
  category, reason: 'Motivo inventado.', reference: null, deadline_hint: null, message_count: 1, attachments: [],
  deadline_events: n === 1 ? [{ raw: 'Plazo inventado', date: '2027-01-04', time: '17:00', datetime: null, timezone: 'America/Lima', status: 'confirmed', kind: 'stated', weekday: null }] : [],
});
afterEach(cleanup);

test('the inbox search and filter stay usable on a phone and dates read DD/MM/AAAA', async () => {
  invoke.mockImplementation((_name: string, { body }: { body: { action: string } }) => Promise.resolve({ error: null, data:
    body.action === 'status' ? { status: 'connected', mailbox: 'buzon@cliente.example' }
    : body.action === 'preview' ? { window_start: '2026-12-09T15:00:00Z', window_end: '2026-12-16T15:00:00Z', scanned: 3, estimate: 3, next_cursor: null,
        candidates: [candidate(1, 'quote_request', 'Pedido inventado'), candidate(2, 'follow_up', 'Seguimiento inventado'), candidate(3, 'other', 'Publicidad inventada')] }
    : body.action === 'sync_now' ? { sync_now: { result: 'done' } } : {} }));
  render(<GmailConnectionPanel organizationId="org-1" onImported={async () => {}} onOpenOpportunity={() => {}} />);
  await screen.findByText('buzon@cliente.example');
  fireEvent.click(screen.getByRole('button', { name: 'Sincronizar ahora' }));
  const search = await screen.findByLabelText('Buscar en Gmail');
  const filter = screen.getByLabelText('Clasificación Gmail');

  // Full width below the sm breakpoint, side by side from it.
  for (const control of [search, filter]) expect(control.className).toContain('w-full');
  expect(search.className).toContain('sm:flex-1');
  expect(search.className.split(' ')).not.toContain('flex-1');
  expect(filter.className).toContain('sm:w-auto');

  expect(document.body.textContent).toContain('04/01/2027 17:00');
  expect(document.body.textContent).not.toMatch(/\b20\d\d-\d\d-\d\d\b/);
  expect(screen.queryByText('Publicidad inventada')).toBeNull();
  fireEvent.change(filter, { target: { value: 'excluded' } });
  expect(screen.getByText('Publicidad inventada')).toBeTruthy();
  expect(screen.queryByText('Pedido inventado')).toBeNull();
  fireEvent.change(filter, { target: { value: 'commercial' } });
  fireEvent.change(search, { target: { value: 'seguimiento' } });
  expect(screen.getByText('Seguimiento inventado')).toBeTruthy();
  expect(screen.queryByText('Pedido inventado')).toBeNull();
});

test('reread 403 is distinguishable without exposing server response', async () => {
  invoke.mockResolvedValueOnce({ data: null, error: { context: new Response('sensitive upstream detail', { status: 403 }) } });
  await expect(gmailConnection('org-1', 'enrichment_preview', { opportunity_id: 'synthetic' })).rejects.toThrow('GMAIL_REREAD_FORBIDDEN');
});

test.each([
  ['Enriquecimiento Gmail no habilitado', 'GMAIL_REREAD_DISABLED'],
  ['Acceso restringido', 'GMAIL_REREAD_NO_ACCESS'],
  ['unexpected upstream detail', 'GMAIL_REREAD_FORBIDDEN'],
])('reread 403 «%s» maps to a fixed code', async (serverError, code) => {
  invoke.mockResolvedValueOnce({ data: null, error: { context: new Response(JSON.stringify({ error: serverError }), { status: 403 }) } });
  await expect(gmailConnection('org-1', 'enrichment_preview', { opportunity_id: 'synthetic' })).rejects.toThrow(new RegExp('^' + code + '$'));
});

test('other Gmail errors remain generic', async () => {
  invoke.mockResolvedValueOnce({ data: null, error: { context: new Response('detail', { status: 503 }) } });
  await expect(gmailConnection('org-1', 'enrichment_preview')).rejects.toThrow('No se pudo completar la operación');
});
