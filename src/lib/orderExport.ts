import { parseCsv } from './csv';
import { runPooled } from './runPooled';

export type ExportOrder = {
  id?: string; _id?: string; order_number?: string; order_id?: string; orderId?: string;
  invoice_number?: string | null; invoiceNumber?: string | null;
};
type Reference = { id: string; number: string; invoice: string };
type Options = {
  selected?: ExportOrder[];
  lines?: boolean;
  invoicedOnly?: boolean;
  page: (offset: number, limit: number) => Promise<{ rows: ExportOrder[]; total: number }>;
  csv: (ids: string[]) => Promise<Blob>;
  check: () => void;
  progress: (phase: 'Checking orders' | 'Preparing CSV', done: number, total: number) => void;
};
const changed = 'The order list changed during export. Refresh and try again.';
const incomplete = 'Some order rows are missing or repeated. No file was downloaded. Refresh and try again.';
const invalid = 'The CSV format was unexpected. No file was downloaded.';

// Keep the original server header, cell quoting, newlines inside cells and spreadsheet protections.
function verify(text: string, batch: Reference[], lines: boolean) {
  const raw = text.replace(/^\uFEFF/, '').replace(/[\r\n]+$/, '');
  let end = 0;
  const [head, ...rows] = parseCsv(raw, {
    strict: true, keepBlank: true,
    onCell: (line, _column, _start, stop) => { if (line === 1) end = stop; },
  });
  const invoice = head?.indexOf('Invoice No');
  if (head?.[0] !== 'Order ID' || invoice < 1 || head.lastIndexOf('Invoice No') !== invoice ||
      head.includes('Item SKU') !== lines || !rows.length) throw new Error(invalid);
  const wanted = new Map(batch.map(o => [o.number, o.invoice]));
  const found = new Set<string>();
  for (const row of rows) {
    if (row.length !== head.length) throw new Error(invalid);
    // The Commerce serializer protects formula-like text with a leading apostrophe.
    const number = wanted.has(row[0]) ? row[0] : row[0].replace(/^'(?=[=+@-])/, '');
    if (!wanted.has(number) || (!lines && found.has(number))) throw new Error(incomplete);
    const expected = wanted.get(number)!;
    if (row[invoice] !== expected && !(/^[=+@-]/.test(expected) && row[invoice] === "'" + expected))
      throw new Error('An invoice number changed or did not match the order. Refresh and export again.');
    found.add(number);
  }
  if (found.size !== batch.length) throw new Error(incomplete);
  return { header: raw.slice(0, end), body: raw.slice(end).replace(/^(?:\r\n|\n|\r)/, ''), count: rows.length };
}

/** The server CSV is capped at 2,000 orders. Freeze a lightweight list of permitted
 * order IDs first, then request short batches by ID. A failed batch never produces a file. */
export async function collectOrderCsv(options: Options) {
  const { check, progress, selected, invoicedOnly } = options;
  const ids = new Set<string>(), numbers = new Set<string>();
  const manifest: Reference[] = [];
  function add(o: ExportOrder) {
    const id = o?.id ?? o?._id;
    const number = o?.order_number ?? o?.order_id ?? o?.orderId;
    const invoice = o?.invoice_number ?? o?.invoiceNumber ?? '';
    if (!id || typeof id !== 'string' || id.includes(',') || !number || typeof number !== 'string' ||
        typeof invoice !== 'string' || ids.has(id) || numbers.has(number)) throw new Error(changed);
    ids.add(id); numbers.add(number);
    if (!invoicedOnly || invoice.trim()) manifest.push({ id, number, invoice });
  }
  check();
  if (selected) {
    selected.forEach(add);
  } else {
    let expected: number | undefined;
    // Newest first. If new orders arrive at the top, the next offset will
    // repeat exactly the previous page's tail. Accept only that provable overlap.
    let arrivals = 0;
    let previous: ExportOrder[] = [];
    do {
      check();
      const { rows, total } = await options.page(ids.size + arrivals, 200);
      check();
      expected ??= total;
      const overlap = total - expected - arrivals;
      if (!Number.isSafeInteger(total) || total < 0 || !Array.isArray(rows) ||
          overlap < 0 || overlap > previous.length || (rows.length <= overlap && total > 0) ||
          ids.size + rows.length - overlap > expected) throw new Error(changed);
      for (let i = 0; i < overlap; i++) {
        const prior = previous[previous.length - overlap + i];
        if ((rows[i]?.id ?? rows[i]?._id) !== (prior.id ?? prior._id)) throw new Error(changed);
      }
      arrivals += overlap;
      rows.slice(overlap).forEach(add);
      previous = rows;
      progress('Checking orders', ids.size, expected);
    } while (ids.size < expected);
  }
  if (!manifest.length) throw new Error(invoicedOnly ? 'No matching orders have an invoice number.' : 'There are no orders to export.');

  // Under 4 KB of UUIDs per query, including encoded separators. Store finished
  // batches as blobs, not one giant JavaScript string. Responses may finish out of order.
  const chunks: Blob[] = [];
  const offsets = Array.from({ length: Math.ceil(manifest.length / 100) }, (_, i) => i * 100);
  let header = '', done = 0, count = 0;
  progress('Preparing CSV', 0, manifest.length);
  await runPooled(offsets, 2, async (start) => {
    check();
    const batch = manifest.slice(start, start + 100);
    const response = await options.csv(batch.map(row => row.id));
    check();
    const text = await response.text();
    check();
    const part = verify(text, batch, !!options.lines);
    if (header && header !== part.header) throw new Error(invalid);
    header = part.header;
    chunks[start / 100] = new Blob(['\r\n', part.body]);
    count += part.count;
    return batch.length;
  }, size => { done += size; progress('Preparing CSV', done, manifest.length); });
  check();
  if (done !== manifest.length) throw new Error(incomplete);
  return {
    blob: new Blob(['\uFEFF', header, ...chunks], { type: 'text/csv;charset=utf-8' }),
    orders: done, rows: count, invoiced: manifest.filter(o => o.invoice.trim()).length,
  };
}
