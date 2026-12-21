// @vitest-environment jsdom
// Synthetic data only. The panel builds the workbook in the browser and hands the bytes to onDownload.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { RomaxQuoteExportPanel } from '@/components/provider/RomaxQuoteExportPanel';

afterEach(cleanup);
const quote = (over: Record<string, unknown> = {}) => ({ version_number: 3, quote_status: 'draft', is_simulation: true, subtotal: '220.34', igv: '39.66', total: '260.00',
  lines: [{ analysis_item_id: 'a', description: 'Partida de prueba', quantity: '2', unit_code: 'und', unit_price: '110.17', line_total: '220.34', price_reason: 'MOTIVO-INTERNO' }], ...over });
const identity = { client: 'Cliente de prueba', site: 'Sede', service: 'Servicio', reference: 'REF 1' };
const show = (over: Record<string, unknown> = {}, onDownload = vi.fn()) => {
  render(<RomaxQuoteExportPanel quote={quote(over) as never} identity={identity} itemTypes={{ a: 'material' }} onClose={() => {}} onDownload={onDownload} />);
  return onDownload;
};

test('extra concepts start as pending with no amount and the totals are the draft totals', () => {
  show();
  expect(screen.getAllByText(/PENDIENTE: no suma al total/)).toHaveLength(5);
  expect(screen.getByTestId('export-totals').textContent).toMatch(/220[.,]34/);
  expect(screen.getByTestId('export-totals').textContent).toMatch(/5 concepto\(s\) pendientes/);
  expect((screen.getByLabelText('Monto de Utilidad sin IGV') as HTMLInputElement).value).toBe('');
});

test('the section is a proposal that can be changed, and an amount typed by a person changes the total', () => {
  show();
  const sel = screen.getByLabelText('Sección de Partida de prueba') as HTMLSelectElement;
  expect(sel.value).toBe('s2');
  fireEvent.change(sel, { target: { value: 's3' } });
  expect(sel.value).toBe('s3');
  fireEvent.change(screen.getByLabelText('Monto de Utilidad sin IGV'), { target: { value: '100' } });
  expect(screen.getByTestId('export-totals').textContent).toMatch(/320[.,]34/);
  expect(screen.getAllByText(/PENDIENTE: no suma al total/)).toHaveLength(4);
});

test('download hands over an xlsx file named after the reference and version', async () => {
  const onDownload = show();
  fireEvent.click(screen.getByRole('button', { name: 'Descargar Excel' }));
  await waitFor(() => expect(onDownload).toHaveBeenCalledTimes(1));
  const [bytes, name] = onDownload.mock.calls[0];
  expect(name).toBe('Cotizacion_REF_1_V3.xlsx');
  expect(Array.from((bytes as Uint8Array).slice(0, 2))).toEqual([0x50, 0x4b]); // zip signature
});

test('a draft that does not add up cannot be downloaded', () => {
  const onDownload = show({ subtotal: '1.00' });
  expect(screen.getByRole('alert').textContent).toMatch(/no suman su subtotal/);
  expect((screen.getByRole('button', { name: 'Descargar Excel' }) as HTMLButtonElement).disabled).toBe(true);
  expect(onDownload).not.toHaveBeenCalled();
});

test('an invalid amount is refused instead of exported', () => {
  show();
  fireEvent.change(screen.getByLabelText('Monto de Entregables sin IGV'), { target: { value: '12.345' } });
  expect(screen.getByRole('alert').textContent).toMatch(/Importe no válido/);
});
