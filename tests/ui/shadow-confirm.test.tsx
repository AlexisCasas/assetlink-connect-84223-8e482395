// @vitest-environment jsdom
// Synthetic data only; the server function is replaced.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const invoke = vi.fn();
vi.mock('@/integrations/supabase/client', () => ({ supabase: { functions: { invoke: (...args: unknown[]) => invoke(...args) } } }));

import ShadowEvaluationPanel from '@/components/provider/ShadowEvaluationPanel';

const run = { id: 'run-1', kind: 'pilot', status: 'labeling', seed: 's', window_start: '2026-09-01T00:00:00Z', window_end: '2026-11-30T00:00:00Z', total: 2, labelled: 2, classified: 0 };
const items = [1, 2].map((position) => ({ id: `item-${position}`, position, label: { intent: 'other', should_create: false } }));
const mail = (body: string, digest: string) => ({ complete: true, review_digest: digest, messages: [{ is_target: true, own: false, sender_domain: 'cliente.example', received_at: '2026-10-01T00:00:00Z', subject: 'Asunto de prueba', body }] });

const actions = () => invoke.mock.calls.map((call) => call[1].body.action as string);
beforeEach(() => {
  invoke.mockReset();
  invoke.mockImplementation((_name: string, options: { body: Record<string, string> }) => {
    const { action, item_id } = options.body;
    const data = action === 'overview' ? { runs: [run], budget: { limit_usd: 2, spent_usd: 0 } }
      : action === 'items' ? { items }
      // Item 1 is clean; item 2 carries a number, which raises a privacy alert.
      : action === 'item' ? (item_id === 'item-1' ? mail('Texto sin datos.', 'a'.repeat(64)) : mail('Referencia 12345678 adjunta.', 'b'.repeat(64)))
      : { classified: 1, deferred: 0, remaining: 0, paused: null };
    return Promise.resolve({ data, error: null });
  });
});
afterEach(cleanup);

const dialog = () => screen.getByRole('alertdialog');
const answer = async (name: 'Cancelar' | 'Sí, confirmo') => {
  fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name }));
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
};
const count = (n: number) => waitFor(() => expect(screen.getByText(new RegExp(`Privacidad revisada: ${n}/2`))).toBeTruthy());
const button = (name: RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement;

async function openPilot() {
  render(<ShadowEvaluationPanel organizationId="org-1" />);
  fireEvent.click(await screen.findByRole('button', { name: /En etiquetado/ }));
  await waitFor(() => expect(button(/Cargar contenido enmascarado/).disabled).toBe(false));
  fireEvent.change(screen.getByLabelText('Filtro de correos'), { target: { value: 'all' } });
  fireEvent.click(button(/Cargar contenido enmascarado/));
  await waitFor(() => expect(screen.getAllByText('Asunto de prueba').length).toBeGreaterThan(0));
  await waitFor(() => expect(button(/Expandir correos visibles/).disabled).toBe(false));
  fireEvent.click(button(/Expandir correos visibles/));
}

test('nothing is confirmed without an explicit yes, and the AI is never called on cancel', async () => {
  const native = vi.spyOn(window, 'confirm');
  await openPilot();
  await count(0);

  // Bulk review leaves the alerted email out.
  fireEvent.click(button(/Confirmar revisión masiva \(1\)/));
  expect(dialog().textContent).toContain('1 correos');
  await answer('Cancelar');
  await count(0);
  fireEvent.click(button(/Confirmar revisión masiva \(1\)/));
  fireEvent.keyDown(dialog(), { key: 'Escape' });
  await count(0);
  fireEvent.click(button(/Confirmar revisión masiva \(1\)/));
  await answer('Sí, confirmo');
  await count(1);

  // The alerted email needs its own confirmation.
  const second = () => screen.getAllByRole('checkbox', { name: 'Revisado' })[1] as HTMLInputElement;
  fireEvent.click(second());
  expect(dialog().textContent).toContain('tiene alertas');
  await answer('Cancelar');
  await count(1);
  expect(second().checked).toBe(false);
  expect(button(/Ejecutar IA/).disabled).toBe(true);
  fireEvent.click(second());
  await answer('Sí, confirmo');
  await count(2);

  fireEvent.click(button(/Ejecutar IA/));
  expect((await screen.findByRole('alertdialog')).textContent).toContain('¿Enviar a IA?');
  await answer('Cancelar');
  expect(actions()).not.toContain('classify');

  await waitFor(() => expect(button(/Ejecutar IA/).disabled).toBe(false));
  fireEvent.click(button(/Ejecutar IA/));
  await answer('Sí, confirmo');
  await waitFor(() => expect(actions()).toContain('classify'));
  const sent = invoke.mock.calls.map((call) => call[1].body).find((body) => body.action === 'classify');
  expect(sent.review_digest).toBe('a'.repeat(64));
  expect(native).not.toHaveBeenCalled();
});
