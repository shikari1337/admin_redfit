// 1mg Odin → All Orders → Export Sales → Marg. Preserve the three GST header spaces in examples.
export const margHeaders = [
  'Voucher type', 'Order ID', 'BILL NO.', 'BILL DATE', 'CUSTOMER NAME', 'CUSTOMER ADDRESS',
  'CUSTOMER CITY', 'CUSTOMER STATE', 'CUSTOMER PIN CODE', 'Contact Number', 'Doctor Name',
  'ITEM ID', 'ITEM NAME', 'Product MRP', 'Batch MRP', 'Manufacturer Name', 'Brand Name',
  'Pack Form', 'Pack Size', 'BATCH', 'QTY', 'HSN', 'EXPIRY', 'SGST% ', 'CGST% ', 'IGST% ',
  'SALE RATE', 'CUSTOMER GST NO',
];
// Columns of the export a sheet may leave out. 1mg's sheet of 19 Dec 2026 has 27 columns, no CUSTOMER CITY.
// Same list as MARG_OPTIONAL in growcord-rs apps/commerce/core/src/domain/channels/tata_files.rs.
export const margOptional = ['CUSTOMER CITY'];
export const margMapping = {
  order_ref: 'Order ID', order_date: 'BILL DATE', sku: 'ITEM ID', quantity: 'QTY', amount: 'SALE RATE',
};
export function isMarg(headers: string[]) {
  return headers.some(h => /^(voucher type|bill no\.?|bill date|sale rate)$/i.test(h.trim()));
}

// 1mg's bill date as YYYY-MM-DD, read exactly as the server's bill_day (growcord-rs tata_files.rs):
// YYYY-MM-DD, or day, month and year joined by one space, "/" or "-" ("19 12 2026"). Day first only,
// never swapped; a day that is not on the calendar is null.
export function billDay(text: string): string | null {
  const digits = (p: string, min: number, max: number) =>
    p.length >= min && p.length <= max && /^[0-9]*$/.test(p);
  const sep = [...text].find(c => !/^[0-9]$/.test(c));
  if (sep !== ' ' && sep !== '/' && sep !== '-') return null;
  const parts = text.split(sep);
  if (parts.length !== 3) return null;
  const [a, b, c] = parts;
  let y: string, m: string, d: string;
  if (sep === '-' && digits(a, 4, 4) && digits(b, 2, 2) && digits(c, 2, 2)) [y, m, d] = [a, b, c];
  else if (digits(a, 1, 2) && digits(b, 1, 2) && digits(c, 4, 4)) [y, m, d] = [c, b, a];
  else return null;
  const year = Number(y), month = Number(m), day = Number(d);
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const last = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
  if (!last || day < 1 || day > last) return null;
  return [String(year).padStart(4, '0'), String(month).padStart(2, '0'), String(day).padStart(2, '0')].join('-');
}

export function margSummary([head, ...rows]: string[][]) {
  const keys = head?.map(h => h.trim());
  const known = margHeaders.map(h => h.trim());
  // Same rule as the server: every column is one of the export's, none repeated, and only CUSTOMER CITY may be missing.
  if (!keys || new Set(keys).size !== keys.length || !keys.every(k => known.includes(k)) ||
    !known.every(h => margOptional.includes(h) || keys.includes(h)) || !rows.length)
    throw new Error('Choose the original Marg sales CSV from 1mg with at least one line. It must have the export\'s own columns only; CUSTOMER CITY may be missing.');
  const totals = () => ({ orders: 0, lines: 0, units: 0, minor: 0 });
  const sales = totals(), returns = totals();
  const orders = new Map<string, string>(), bills = new Map<string, string>(), lines = new Set<string>();
  rows.forEach((row, i) => {
    const value = (key: string) => row[keys.indexOf(key)]?.trim() ?? '';
    const kind = value('Voucher type'), order = value('Order ID'), bill = value('BILL NO.'), date = value('BILL DATE');
    const item = value('ITEM ID'), qty = value('QTY'), rate = value('SALE RATE');
    const group = kind === 'SalesOrder' ? sales : kind === 'SalesReturn' ? returns : null;
    if (!group || row.length !== keys.length || !order || !bill || !item ||
      !/^\d+$/.test(qty) || Number(qty) < 1 || Number(qty) > 4294967295 ||
      !/^\d+(\.\d{1,2})?$/.test(rate) || Number(rate) >= 4294967296)
      throw new Error('Check voucher, identifiers, quantity and SALE RATE on line ' + (i + 2) + '.');
    const day = billDay(date);
    if (!day)
      throw new Error('BILL DATE on line ' + (i + 2) + ' is not a real day. Write the day first, as 19 12 2026, 19/12/2026 or 19-12-2026, or as 2026-12-19.');
    const ref = JSON.stringify([kind, order]), document = JSON.stringify([kind, bill, day]);
    const line = JSON.stringify([ref, item]), billKey = JSON.stringify([kind, bill]);
    if (lines.has(line) || (orders.has(ref) && orders.get(ref) !== document) || (bills.has(billKey) && bills.get(billKey) !== ref))
      throw new Error('Repeated item or conflicting bill on line ' + (i + 2) + '. Check the original export.');
    if (!orders.has(ref)) group.orders++;
    orders.set(ref, document); bills.set(billKey, ref); lines.add(line);
    group.lines++;
    group.units += Number(qty);
    const [whole, fraction = ''] = rate.split('.');
    group.minor += Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
    if (!Number.isSafeInteger(group.minor)) throw new Error('Split this export into shorter date ranges.');
  });
  return { sales, returns, lines: rows.length, net: sales.minor - returns.minor };
}
