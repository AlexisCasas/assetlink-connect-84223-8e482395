// @vitest-environment jsdom
// Synthetic data only. The panel builds the workbook in the browser and hands the bytes to onDownload.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { RomaxQuoteExportPanel } from '@/components/provider/RomaxQuoteExportPanel';

afterEach(cleanup);
const quote = (over: Record<string, unknown> = {}) => ({ version_number: 3, quote_status: 'draft', is_simulation: true, subtotal: '220.34', igv: '39.66', total: '260.00',
  lines: [{ analysis_item_id: 'a', description: 'Partida de prueba', quantity: '2', unit_code: 'und', unit_price: '110.17', line_total: '220.34', price_reason: 'MOTIVO-INTERNO' }], ...over });
const identity = { client: 'Cliente de prueba', site: 'Sede', service: 'Servicio', reference: 'REF 1' };
const show = (over: Record<string, unknown> = {}, onDownload = vi.fn(), costAccess = true, warnings: string[] = []) => {
  render(<RomaxQuoteExportPanel quote={quote(over) as never} identity={identity} itemTypes={{ a: 'material' }} costAccess={costAccess} warnings={warnings} onClose={() => {}} onDownload={onDownload} />);
  return onDownload;
};

test('pending concepts have no amount box, no amount can be typed, and the totals are the saved version\'s', () => {
  show();
  expect(screen.getAllByText('PENDIENTE')).toHaveLength(5);
  expect(screen.queryByLabelText('Monto de Utilidad sin IGV')).toBeNull();
  expect(screen.getByTestId('export-totals').textContent).toMatch(/220[.,]34/);
  expect(screen.getByTestId('export-totals').textContent).toMatch(/5 concepto\(s\) pendientes/);
  expect(screen.getByTestId('export-trace').textContent).toMatch(/exactamente la versión guardada V3/);
  expect(screen.getByTestId('export-trace').textContent).toMatch(/260[.,]00/);
});

test('the category is a proposal that can be changed, and it never changes the total', () => {
  show();
  const sel = screen.getByLabelText('Categoría de Partida de prueba') as HTMLSelectElement;
  expect(sel.value).toBe('ma');
  fireEvent.change(sel, { target: { value: 'mo' } });
  expect(sel.value).toBe('mo');
  expect(screen.getByTestId('export-totals').textContent).toMatch(/220[.,]34/);
});

test('"no aplica" clears a PENDIENTE label but never adds an amount', () => {
  show();
  fireEvent.click(screen.getByLabelText('Entregables: no aplica o ya está en las partidas'));
  expect(screen.getByTestId('export-totals').textContent).toMatch(/4 concepto\(s\) pendientes/);
  expect(screen.getByTestId('export-totals').textContent).toMatch(/220[.,]34/);
});

test('a warning from the page (unsaved changes, older version) is shown before the buttons', () => {
  show({}, vi.fn(), true, ['Hay cambios sin guardar en la pantalla (total S/ 738.89 frente a S/ 620.89 de V3).']);
  expect(screen.getAllByRole('alert').map(a => a.textContent).join(' ')).toMatch(/cambios sin guardar/);
  expect(screen.getByRole('button', { name: 'Descargar Excel del cliente' })).toBeTruthy();
});

test('each download hands over its own xlsx file, named for its audience, reference and version', async () => {
  const onDownload = show();
  fireEvent.click(screen.getByRole('button', { name: 'Descargar Excel del cliente' }));
  await waitFor(() => expect(onDownload).toHaveBeenCalledTimes(1), { timeout: 10000 });
  fireEvent.click(screen.getByRole('button', { name: 'Descargar detalle interno (no enviar)' }));
  await waitFor(() => expect(onDownload).toHaveBeenCalledTimes(2), { timeout: 10000 });
  const [[clientBytes, clientName], [internalBytes, internalName]] = onDownload.mock.calls;
  expect(clientName).toBe('Cotizacion_CLIENTE_REF_1_V3.xlsx');
  expect(internalName).toBe('Detalle_INTERNO_NO_ENVIAR_REF_1_V3.xlsx');
  for (const bytes of [clientBytes, internalBytes]) expect(Array.from((bytes as Uint8Array).slice(0, 2))).toEqual([0x50, 0x4b]); // zip signature
});

test('a draft that does not add up cannot be downloaded', () => {
  const onDownload = show({ subtotal: '1.00' });
  expect(screen.getByRole('alert').textContent).toMatch(/no suman su subtotal/);
  expect((screen.getByRole('button', { name: 'Descargar Excel del cliente' }) as HTMLButtonElement).disabled).toBe(true);
  expect((screen.getByRole('button', { name: 'Descargar detalle interno (no enviar)' }) as HTMLButtonElement).disabled).toBe(true);
  expect(onDownload).not.toHaveBeenCalled();
});

test('the internal cost file is only offered with cost permission; the client file always', () => {
  show({}, vi.fn(), false);
  expect(screen.getByRole('button', { name: 'Descargar Excel del cliente' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Descargar detalle interno (no enviar)' })).toBeNull();
});

test('a saved overheads-and-profit partida shows as one row; the flag cannot double it', async () => {
  const gg = { analysis_item_id: 'g', description: 'Gastos generales y utilidad', quantity: '1', unit_code: 'glb', unit_price: '50.00', line_total: '50.00' };
  const onDownload = vi.fn();
  render(<RomaxQuoteExportPanel quote={quote({ subtotal: '270.34', igv: '48.66', total: '319.00', lines: [...(quote().lines as unknown[]), gg] }) as never} identity={identity} itemTypes={{ a: 'material', g: 'other' }} costAccess onClose={() => {}} onDownload={onDownload} />);
  expect((screen.getByLabelText('Categoría de Gastos generales y utilidad') as HTMLSelectElement).value).toBe('gu');
  expect(screen.getByTestId('export-totals').textContent).toMatch(/270[.,]34/);
  expect(screen.getByTestId('export-totals').textContent).toMatch(/3 concepto\(s\) pendientes/);   // 5 minus overheads and profit, which the version has
  fireEvent.click(screen.getByLabelText('Los precios de las partidas ya incluyen gastos generales y utilidad'));
  expect(screen.getByRole('alert').textContent).toMatch(/ya están incluidos/);
  expect((screen.getByRole('button', { name: 'Descargar Excel del cliente' }) as HTMLButtonElement).disabled).toBe(true);
});
