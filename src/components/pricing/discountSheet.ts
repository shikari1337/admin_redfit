export type Rates = Record<string, string>;
export interface PriceRow {
  id: string; sku: string; name: string; revision: number; mrp: number;
  base: number; discounts: Rates;
}
export interface Matrix { rows: PriceRow[]; tiers: Record<string, {discount_pct: number}> }
export type Changes = Record<string, Rates>;
export const groups = (tiers: Matrix['tiers']) => ['retail', ...Object.keys(tiers).sort().map(t => 'tier:' + t)];
export const heading = (key: string) => key === 'retail' ? 'Retail %' : 'Tier · ' + key.slice(5) + ' %';
const headers = (m: Matrix) => ['SKU', 'Product', 'ERP MRP', 'Revision', 'Variation ID', ...groups(m.tiers).map(heading)];
export function checkRate(raw: string) {
  if (raw === '') return;
  if (!/^\d{1,2}(\.\d{1,4})?$/.test(raw)) throw Error('Enter a percentage from 0 to 99.9999 with up to four decimal places.');
}
export function changed(row: PriceRow, next: Rates, keys: string[]) {
  return keys.some(k => (next[k] ?? '') !== (row.discounts[k] ?? '') && (next[k] == null || row.discounts[k] == null || Number(next[k]) !== Number(row.discounts[k])));
}
export function price(mrp: number, pct: number) {
  return Math.round(Math.round(mrp * 100) * (1000000 - Math.round(pct * 10000)) / 1000000) / 100;
}
export async function workbook(m: Matrix) {
  const { Workbook } = (await import('exceljs')).default;
  const book = new Workbook();
  const sheet = book.addWorksheet('Discounts', {views:[{state:'frozen', xSplit:1, ySplit:1}]});
  sheet.addRow(headers(m)).font = {bold:true};
  const keys = groups(m.tiers);
  for (const row of m.rows) {
    sheet.addRow([row.sku || '', row.name, row.mrp, row.revision, row.id,
      ...keys.map(k => row.discounts[k] == null ? null : Number(row.discounts[k]))]);
  }
  sheet.columns.forEach((c,i) => { c.width = i === 1 ? 42 : 20; c.hidden = i === 3 || i === 4; });
  sheet.getColumn(1).numFmt = '@';
  const notes = book.addWorksheet('Instructions');
  notes.getColumn(1).width = 110;
  for (const line of ['Edit only percentage columns. Use 20 for 20% off ERP MRP. Zero charges full MRP.',
    'Clear a cell to restore its default. Retail defaults to each variation’s original discount.',
    'Leave the SKU, ERP MRP, revision and variation ID unchanged. Keep the headings.',
    'Up to 2,000 changed variations per upload. You can remove unchanged rows.',
    ...Object.entries(m.tiers).map(([name,t]) => name + ' default = ' + t.discount_pct + '%')]) notes.addRow([line]);
  return book.xlsx.writeBuffer();
}

export async function readSheet(data: ArrayBuffer, matrix: Matrix): Promise<Changes> {
  const { Workbook } = (await import('exceljs')).default;
  const book = new Workbook();
  await book.xlsx.load(data);
  const sheet = book.getWorksheet('Discounts');
  const expected = headers(matrix);
  if (!sheet || sheet.columnCount !== expected.length || expected.some((h,i) => sheet.getCell(1,i+1).text !== h))
    throw Error('Headings or tiers have changed. Download a new workbook.');
  const current = new Map(matrix.rows.map(r => [r.id,r]));
  const seen = new Set<string>();
  const result: Changes = {};
  const keys = groups(matrix.tiers);
  sheet.eachRow((line,i) => {
    if (i === 1) return;
    const row = current.get(line.getCell(5).text);
    if (!row || (row.sku || '') !== line.getCell(1).text || Number(line.getCell(3).value) !== row.mrp ||
        Number(line.getCell(4).value) !== row.revision) throw Error('Row ' + i + ' has changed. Download a fresh workbook.');
    if (seen.has(row.id)) throw Error('Repeated variation on row ' + i);
    seen.add(row.id);
    const next: Rates = {};
    keys.forEach((key,j) => {
      const cell = line.getCell(j+6);
      const val = cell.value;
      if (val == null || val === '') return;
      if (typeof val !== 'string' && typeof val !== 'number') throw Error('Use plain numbers on row ' + i);
      const text = typeof val === 'number' && cell.numFmt?.includes('%') ? String(Number((val * 100).toFixed(8))) : String(val).trim();
      try { checkRate(text); } catch { throw Error('Invalid discount on row ' + i + ' for ' + heading(key)); }
      if (text) next[key] = text;
    });
    if (changed(row,next,keys)) result[row.id] = next;
  });
  return result;
}
