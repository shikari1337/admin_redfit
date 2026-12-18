import { parseCsv, toCsv } from './csv';
import { margHeaders, margSummary } from './tataMarg';
import { headerOf, readStock, stockPlan, stockRows, type SheetRow } from './tata1mg';
import { sellerFile, type SellerFile } from './tataTemplate';

export const margLayout = () => new Blob([margHeaders.join(',') + '\n'], { type: 'text/csv;charset=utf-8' });

// A private reconciliation extract for the operator. Do not export patient, contact or prescriber data.
export function reviewMarg(source: string) {
  const rows = parseCsv(source, { strict: true });
  const totals = margSummary(rows);
  const headers = rows[0].map(h => h.trim());
  const lines = rows.slice(1).map(row => {
    const get = (name: string) => row[headers.indexOf(name)].trim();
    const kind = get('Voucher type');
    const sign = kind === 'SalesReturn' ? -1 : 1;
    const [whole, fraction = ''] = get('SALE RATE').split('.');
    const amount = sign * (Number(whole) * 100 + Number(fraction.padEnd(2, '0')));
    return { channel: 'tata_1mg', kind, order: get('Order ID'), bill: get('BILL NO.'), date: get('BILL DATE'),
      sku: get('ITEM ID'), units: sign * Number(get('QTY')), amount: (amount / 100).toFixed(2) };
  });
  const csv = () => toCsv([
    { key: 'channel', label: 'Channel' }, { key: 'kind', label: 'Voucher' },
    { key: 'order', label: 'Order reference' }, { key: 'bill', label: 'Bill reference' },
    { key: 'date', label: 'Billed on' }, { key: 'sku', label: 'SKU' },
    { key: 'units', label: 'Signed units' }, { key: 'amount', label: 'Signed amount (INR)' },
  ], lines);
  return { totals, lines, csv };
}

export function stockHeaders(rows: SheetRow[], line: number) {
  const headers = headerOf(rows, line);
  if (headers.some(h => /^(voucher type|bill no\.?|signed units|bill date)$/i.test(h.trim())))
    throw new Error('Choose the inventory template or availability export. Sales and returns cannot set stock.');
  return headers;
}

export function availability(rows: SheetRow[], line: number, id: number, qty: number) {
  const headers = stockHeaders(rows, line);
  if (!headers[id] || !headers[qty] || id === qty) throw new Error('Choose distinct code and available quantity columns.');
  const data = stockRows(rows, line, id, qty);
  if (data.some(row => row.cells.length > headers.length))
    throw new Error('Some availability rows extend past the column headings. Check the source file.');
  return readStock([[headers[id], headers[qty]], ...data.map(r => [r.cells[id] ?? '', r.cells[qty] ?? ''])],
    [{ key: 'sku', header: headers[id] }, { key: 'available', header: headers[qty] }], 'sku');
}

// Validate the serialized file as another seller upload before handing it to the operator.
export async function verifiedInventory(book: SellerFile, tab: string, line: number, id: number, qty: number,
  changes: ReturnType<typeof stockPlan>) {
  const original = book.read(tab);
  const headers = stockHeaders(original.rows, line);
  const blob = original.write(changes, id, qty);
  const output = await sellerFile(new File([blob], book.name));
  const sheet = output.read(tab);
  const after = new Map(sheet.rows.map(r => [r.line, r.cells]));
  if (JSON.stringify(book.sheets) !== JSON.stringify(output.sheets) ||
      JSON.stringify(headers) !== JSON.stringify(stockHeaders(sheet.rows, line)))
    throw new Error('The file structure changed. No file downloaded.');
  const updated = new Set(changes.map(c => c.line));
  for (const row of original.rows) {
    if (row.cells.some((cell, col) => !(col === qty && updated.has(row.line)) &&
        cell && after.get(row.line)?.[col] !== cell))
      throw new Error('An unrelated cell changed. No file downloaded.');
  }
  const codes = sheet.rows.filter(r => r.line > line && r.cells.some(c => c?.trim()));
  if (codes.length !== changes.length || codes.some((r, i) =>
    r.line !== changes[i].line || r.cells[id]?.trim() !== changes[i].id || r.cells[qty] !== String(changes[i].available)))
    throw new Error('The saved inventory differs from the preview. Check the template.');
  return blob;
}
