// 1mg Odin → All Orders → Export Sales → Marg. Preserve the three GST header spaces in examples.
export const margHeaders = [
  'Voucher type', 'Order ID', 'BILL NO.', 'BILL DATE', 'CUSTOMER NAME', 'CUSTOMER ADDRESS',
  'CUSTOMER CITY', 'CUSTOMER STATE', 'CUSTOMER PIN CODE', 'Contact Number', 'Doctor Name',
  'ITEM ID', 'ITEM NAME', 'Product MRP', 'Batch MRP', 'Manufacturer Name', 'Brand Name',
  'Pack Form', 'Pack Size', 'BATCH', 'QTY', 'HSN', 'EXPIRY', 'SGST% ', 'CGST% ', 'IGST% ',
  'SALE RATE', 'CUSTOMER GST NO',
];
export const margMapping = {
  order_ref: 'Order ID', order_date: 'BILL DATE', sku: 'ITEM ID', quantity: 'QTY', amount: 'SALE RATE',
};
export function isMarg(headers: string[]) {
  return headers.some(h => /^(voucher type|bill no\.?|bill date|sale rate)$/i.test(h.trim()));
}

export function margSummary([head, ...rows]: string[][]) {
  const keys = head?.map(h => h.trim());
  if (!keys || keys.length !== margHeaders.length || !margHeaders.every(h => keys.includes(h.trim())) || !rows.length)
    throw new Error('Choose the original 28-column Marg sales CSV with at least one line.');
  const totals = () => ({ orders: 0, lines: 0, units: 0, minor: 0 });
  const sales = totals(), returns = totals();
  const orders = new Map<string, string>(), bills = new Map<string, string>(), lines = new Set<string>();
  rows.forEach((row, i) => {
    const value = (key: string) => row[keys.indexOf(key)]?.trim() ?? '';
    const kind = value('Voucher type'), order = value('Order ID'), bill = value('BILL NO.'), date = value('BILL DATE');
    const item = value('ITEM ID'), qty = value('QTY'), rate = value('SALE RATE');
    const group = kind === 'SalesOrder' ? sales : kind === 'SalesReturn' ? returns : null;
    const day = new Date(date + 'T00:00:00Z');
    if (!group || row.length !== keys.length || !order || !bill || !item ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(day.valueOf()) || day.toISOString().slice(0, 10) !== date ||
      !/^\d+$/.test(qty) || Number(qty) < 1 || Number(qty) > 4294967295 ||
      !/^\d+(\.\d{1,2})?$/.test(rate) || Number(rate) >= 4294967296)
      throw new Error('Check voucher, identifiers, bill date, quantity and SALE RATE on line ' + (i + 2) + '.');
    const ref = JSON.stringify([kind, order]), document = JSON.stringify([kind, bill, date]);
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
