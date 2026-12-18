/** Tata 1mg's daily files. Seller headers are suggestions until a person matches the file.
 * Use the channel export's available quantity verbatim, including zero. Never price a sale here. */
export const TATA = 'tata_1mg';
export interface Column { key: string; header: string }
export const codes = ['sku', 'external_sku', 'external_id'] as const;
export type Code = typeof codes[number];
export type Stock = { id: string; available: number };
export type SheetRow = { line: number; cells: string[]; nonLiteral?: number[] };
export type Change = { line: number; id: string; before: string; available: number };

export function orderMappingProblem(mapping: Record<string, string>, headers: string[]) {
  const mapped = Object.values(mapping).filter(Boolean);
  if (mapped.some(h => !headers.includes(h)) || new Set(mapped).size !== mapped.length)
    return 'Match each field to a different column in this order file.';
  if (!mapping.order_ref || !mapping.quantity || !(mapping.sku || mapping.external_sku))
    return 'Match order number, quantity and either Seller SKU or the mapped 1mg product code.';
  if (!mapping.payment_method) return 'Match the payment mode so COD stays unpaid.';
  if (!mapping.unit_price && !mapping.line_total)
    return 'Match the price per unit or the item total charged to the buyer.';
  return '';
}

export function headerOf(rows: SheetRow[], line: number) {
  const headers = rows.find(r => r.line === line)?.cells ?? [];
  const labels = Array.from(headers, s => (s ?? '').trim().toLowerCase());
  if (labels.length < 2 || labels.includes('') || new Set(labels).size !== labels.length)
    throw new Error('Choose the row with unique, non-empty column headings.');
  return headers;
}

// Column names in this CSV are the active store configuration, never a guessed seller layout.
export function readStock(rows: string[][], columns: Column[], key: Code): Stock[] {
  const [headers, ...data] = rows;
  const index = (field: string) => {
    const name = columns.find(c => c.key === field)?.header;
    if (!name || !headers || !headers.includes(name) || headers.indexOf(name) !== headers.lastIndexOf(name))
      throw new Error('The channel export needs a unique ' + field + ' column. Check its column settings.');
    return headers.indexOf(name);
  };
  const id = index(key), qty = index('available');
  if (id === qty || !data.length) throw new Error('No usable mapped stock. Check SKU Mapping for Tata 1mg.');
  const seen = new Set<string>();
  return data.map((row, i) => {
    const code = row[id]?.trim();
    if (row.length !== headers.length || !code || /^['=+@-]/.test(code) || seen.has(code))
      throw new Error('Missing, unsafe or duplicate identifier in channel stock at row ' + (i + 2) + '. Check SKU Mapping.');
    if (!/^\d+$/.test(row[qty]) || !Number.isSafeInteger(Number(row[qty])))
      throw new Error('Invalid sellable quantity for ' + code + '.');
    seen.add(code);
    return { id: code, available: Number(row[qty]) };
  });
}

// Excel caches formula results and encodes TRUE/FALSE as 1/0. Neither is a stock snapshot.
export function stockRows(rows: SheetRow[], line: number, id: number, qty: number) {
  return rows.filter(row => {
    if (row.line < line) return false;
    if (row.nonLiteral?.some(col => col === id || col === qty))
      throw new Error('Row ' + row.line + ' contains a formula, boolean or error in the selected columns. Use plain values.');
    return row.line > line && row.cells.some(c => c?.trim());
  });
}

export function stockPlan(rows: SheetRow[], line: number, id: number, qty: number, stock: Stock[]) {
  const headers = headerOf(rows, line);
  if (!headers[id] || !headers[qty] || id === qty) throw new Error('Choose separate code and quantity columns.');
  const existing = stockRows(rows, line, id, qty);
  if (!existing.length) {
    if (headers.length !== 2) throw new Error('Use a populated seller template to retain the other columns.');
    return stock.map((item, i) => ({ ...item, line: line + 1 + i, before: '' }));
  }
  const quantities = new Map(stock.map(item => [item.id, item.available]));
  const seen = new Set<string>();
  const errors: string[] = [];
  const changes: Change[] = [];
  for (const row of existing) {
    const code = row.cells[id]?.trim();
    const available = quantities.get(code);
    if (!code || seen.has(code) || available == null || row.cells.length > headers.length) {
      errors.push('Row ' + row.line + ' (' + (code || 'blank') + ')');
      continue;
    }
    seen.add(code);
    const before = row.cells[qty] || '';
    if (before.trim() && !/^\d+(?:\.0+)?$/.test(before.trim()))
      throw new Error('Check the quantity column. Row ' + row.line + ' contains a non-whole quantity.');
    changes.push({ line: row.line, id: code, before, available });
  }
  if (errors.length) throw new Error(errors.length + ' unmatched, duplicate or invalid rows. Check ' + errors.slice(0, 5).join(', ') + '. No file produced.');
  return changes;
}
