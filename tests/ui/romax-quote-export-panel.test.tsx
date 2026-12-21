// @vitest-environment jsdom
// Synthetic data only. The panel builds the workbook in the browser and hands the bytes to onDownload.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { RomaxQuoteExportPanel } from '@/components/provider/RomaxQuoteExportPanel';

afterEach(cleanup);
const quote = (over: Record<string, unknown> = {}) => ({ version_number: 3, quote_status: 'draft', is_simulation: true, subtotal: '220.34', igv: '39.66', total: '260.00',
  lines: [{ analysis_item_id: 'a', description: 'Partida de prueba', quantity: '2', unit_code: 'und', unit_price: '110.17', line_total: '220.34', price_reason: 'MOTIVO-INTERNO' }], ...over });
const identity = { client: 'Cliente de prueba', site: 'Sede', service: 'Servicio', reference: 'REF 1' };
const show = (over: Record<string, unknown> = {}, onDownload = vi.fn(), costAccess = true) => {
  render(<RomaxQuoteExportPanel quote={quote(over) as never} identity={identity} itemTypes={{ a: 'material' }} costAccess={costAccess} onClose={() => {}} onDownload={onDownload} />);
  return onDownload;
};

test('extra concepts start as pending with no amount and the totals are the draft totals', () => {
  show();
  expect(screen.getAllByText(/PENDIENTE: no suma al total/)).toHaveLength(5);
  expect(screen.getByTestId('export-totals').textContent).toMatch(/220[.,]34/);
  expect(screen.getByTestId('export-totals').textContent).toMatch(/5 concepto\(s\) pendientes/);
  expect((screen.getByLabelText('Monto de Utilidad sin IGV') as HTMLInputElement).value).toBe('');
});

test('the category is a proposal that can be changed, and an amount typed by a person changes the total', () => {
  show();
  const sel = screen.getByLabelText('Categoría de Partida de prueba') as HTMLSelectElement;
  expect(sel.value).toBe('ma');
  fireEvent.change(sel, { target: { value: 'mo' } });
  expect(sel.value).toBe('mo');
  fireEvent.change(screen.getByLabelText('Monto de Utilidad sin IGV'), { target: { value: '100' } });
  expect(screen.getByTestId('export-totals').textContent).toMatch(/320[.,]34/);
  expect(screen.getAllByText(/PENDIENTE: no suma al total/)).toHaveLength(4);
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

test('an invalid amount is refused instead of exported', () => {
  show();
  fireEvent.change(screen.getByLabelText('Monto de Entregables sin IGV'), { target: { value: '12.345' } });
  expect(screen.getByRole('alert').textContent).toMatch(/Importe no válido/);
});

test('the internal cost file is only offered with cost permission; the client file always', () => {
  show({}, vi.fn(), false);
  expect(screen.getByRole('button', { name: 'Descargar Excel del cliente' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Descargar detalle interno (no enviar)' })).toBeNull();
});

test('overheads already inside the prices cannot be added a second time', () => {
  show();
  fireEvent.click(screen.getByLabelText('Los precios de las partidas ya incluyen gastos generales y utilidad'));
  expect(screen.getByTestId('export-totals').textContent).toMatch(/3 concepto\(s\) pendientes/);
  fireEvent.change(screen.getByLabelText('Monto de Utilidad sin IGV'), { target: { value: '10' } });
  expect(screen.getByRole('alert').textContent).toMatch(/ya están incluidos/);
  expect((screen.getByRole('button', { name: 'Descargar Excel del cliente' }) as HTMLButtonElement).disabled).toBe(true);
});
