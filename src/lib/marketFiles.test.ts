// Run with node --experimental-strip-types --test src/lib/marketFiles.test.ts
// Headers and rows copied from the store's scrubbed files (growcord-rs .runs/MKT-FILES-22DEC/fixtures, no buyer data).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  anyMismatch, channelWords, heldCount, heldOrders, heldSentence, historyCounts, isDay, marketReturns, orderTerms,
  processCounts, productListCounts, sheetLine, sheetMoney, sheetTable, stockGate, stockListSummary, tableWithColumn,
} from './marketFiles.ts';
import { activeListCodes } from './tata1mg.ts';

// 1mg's SKU map "1MG SKU_SM SKU" (fixtures/1mg-sku-map-slice.csv) and inventory report (1mg-inventory-report-edited-slice.csv).
const SKU_MAP = '1mg SKU ID,Vendor SKU ID,SKU name\r\n612968,900640,Prime Health-UK Oleum Santali Mother Tincture Q\r\n612954,900485,Prime Health-UK Solidago PH Drop\r\n';
const INVENTORY = 'Vendor SKU ID,Batch Name,Expiry,Manufacturing Date,MRP,GST Rate,HSN Code,Available Qty\n900640,20OS01,01-01-2028,,3500,5,30049014,0\n900485,21SP10,01-09-2029,,675,5,30049014,0\n';
// These lines hold no quoted cells, so a plain split reads them as lib/csv.ts parseCsv does (csv.ts needs the app's aliases).
const parseCsv = (text: string) => text.trim().split(/\r?\n/).map((line) => line.split(','));

test('the 1mg list step reads our SKU (Vendor SKU ID) from the SKU map and from the inventory report', () => {
  assert.deepEqual(activeListCodes(parseCsv(SKU_MAP)), { codes: ['900640', '900485'], error: '' });
  assert.deepEqual(activeListCodes(parseCsv(INVENTORY)), { codes: ['900640', '900485'], error: '' });
});

test('an XLSX sheet reads as text rows: holes, formulas and booleans are blank', () => {
  const rows = [
    { line: 1, cells: ['1mg SKU ID', 'Vendor SKU ID', 'SKU name'] },
    { line: 2, cells: ['612968', '900640', , 'extra'] as string[] },
    { line: 3, cells: ['612954', '#FORMULA', 'Prime Health-UK Solidago PH Drop'], nonLiteral: [1] },
  ];
  const table = sheetTable(rows);
  assert.deepEqual(table[1], ['612968', '900640', '', 'extra']);
  assert.equal(table[2][1], '');
  assert.deepEqual(activeListCodes(table).codes, ['900640']);
});

test('the sheet with the code column is chosen, else the first', () => {
  const notes = [['Read me'], ['x']];
  const map = parseCsv(SKU_MAP);
  assert.equal(tableWithColumn([notes, map], 'Vendor SKU ID'), map);
  assert.equal(tableWithColumn([notes], 'Vendor SKU ID'), notes);
  assert.deepEqual(tableWithColumn([], 'Vendor SKU ID'), []);
});

test('order terms follow the file config, and a bad or missing start date is not set', () => {
  // Owner correction 22 Dec 17:40 IST: price_source stays "file"; billed_outside marks 1mg and HealthMug.
  assert.deepEqual(orderTerms({ price_source: 'file', billed_outside: true, process_from: '2026-12-22', pack_pattern: null }),
    { billedOutside: true, processFrom: '2026-12-22', packPattern: null });
  assert.equal(orderTerms({ billed_outside: true, process_from: '2026-02-30' }).processFrom, null);
  assert.equal(orderTerms({ billed_outside: true, process_from: '22-12-2026' }).processFrom, null);
  assert.equal(orderTerms({ pack_pattern: '_N' }).packPattern, '_N');
  assert.deepEqual(orderTerms(undefined), { billedOutside: false, processFrom: null, packPattern: null });
  assert.equal(orderTerms({ billed_outside: 'true' }).billedOutside, false);
  assert.ok(isDay('2028-02-29') && !isDay('2026-02-29'));
});

test('the figures of an order are the sheet\'s, with the file check; an absent field shows nothing', () => {
  // HealthMug order OD2612181085672124 (fixture rows 1 and 2): MRP 350 + 255, Price 288 + 225, Net Amount 513.
  assert.deepEqual(sheetMoney({ mrp_total: 605, discount: 92, tax: 24.44, total: 513, file_total: 513, matches: true }),
    { mrp: 605, discount: 92, tax: 24.44, total: 513, fileTotal: 513, matches: true });
  assert.equal(sheetMoney({ total: 512.99, file_total: 513, matches: false }).matches, false);
  assert.deepEqual(sheetMoney({}), { mrp: null, discount: null, tax: null, total: null, fileTotal: null, matches: null });
  assert.equal(anyMismatch({ totals: { matches: true }, orders: [{ matches: true }, { matches: false }] }), true);
  assert.equal(anyMismatch({ totals: { matches: true }, orders: [{ matches: true }, {}] }), false);
  assert.equal(anyMismatch(null), false);
});

test('history and the returns block read as sent; nothing when absent', () => {
  assert.deepEqual(historyCounts({ bills: 3, lines: 4 }), { bills: 3, lines: 4 });
  assert.equal(historyCounts({ bills: 3 }), null);
  assert.equal(historyCounts(null), null);
  assert.equal(marketReturns(undefined), null);
  // The 1mg sheet of 19 Dec: 12 SalesReturn lines, 11 of orders sold before the sheet, 1 of an order in it.
  const r = marketReturns({
    lines: 12, units: 13,
    linked: { returns: 1, lines: 1, units: 1, file_amount: 170 },
    unlinked: { lines: 11, units: 12, file_amount: 2310.5 },
    items: [
      { order_ref: 'PO00000000000003', bill_no: 'C000000000000003', linked: false, return_id: null, return_number: null,
        units: 2, mrp: 210, unit_price: 210, file_amount: 420, problem: 'Order not processed here' },
      { order_ref: 'PO35126455534649', bill_no: 'C010292600050509', linked: true, return_id: 'a1', return_number: 'RET/26-27/00101',
        units: 1, mrp: 185, unit_price: 170, file_amount: 170, problem: null },
      { bill_no: 'no order ref' },
      { order_ref: '', linked: false, units: 0, mrp: null, unit_price: null, file_amount: null,
        problem: 'Row 40: the return line has no order number.' },
    ],
  });
  assert.ok(r);
  assert.equal(r.lines, 12);
  assert.deepEqual(r.linked, { returns: 1, lines: 1, units: 1, fileAmount: 170 });
  assert.deepEqual(r.unlinked, { lines: 11, units: 12, fileAmount: 2310.5 });
  assert.equal(r.items.length, 3);
  assert.deepEqual([r.items[2].orderRef, r.items[2].problem], ['', 'Row 40: the return line has no order number.']);
  assert.equal(r.items[0].linked, false);
  assert.equal(r.items[1].returnNumber, 'RET/26-27/00101');
  assert.deepEqual([r.items[1].mrp, r.items[1].unitPrice, r.items[1].fileAmount], [185, 170, 170]);
});

test('a file with only returns can still be processed; history alone cannot', () => {
  assert.deepEqual(processCounts({ totals: { orders: 0 }, returns: { lines: 2 } }), { orders: 0, returns: 2 });
  assert.deepEqual(processCounts({ totals: { orders: 114 }, history: { bills: 1, lines: 1 } }), { orders: 114, returns: 0 });
  assert.deepEqual(processCounts(null), { orders: 0, returns: 0 });
});

test('the list step and the stock summary read the contract fields; a missing count is null', () => {
  const list = productListCounts({ dry_run: true, rows: 2697, ours: 2600, packs: 400, new_mappings: 2600, updated: 0,
    switched_on: 1300, switched_off: 0, not_ours: 97, not_ours_codes: ['999001', 7, ''] });
  assert.equal(list.dryRun, true);
  assert.equal(list.newMappings, 2600);
  assert.deepEqual(list.notOursCodes, ['999001']);
  assert.equal(productListCounts({}).rows, null);
  const s = stockListSummary({ rows: 2697, ours: 2600, not_ours: 97, zero_rows: 900, packs: 400, price_above_mrp: 2,
    price_above_mrp_codes: ['300896_2', '334957'], share_pct: 50 });
  assert.deepEqual([s.rows, s.zeroRows, s.priceAboveMrp, s.sharePct], [2697, 900, 2, 50]);
  assert.deepEqual(s.priceAboveMrpCodes, ['300896_2', '334957']);
  assert.equal(stockListSummary({ share_pct: 'x' }).sharePct, null);
});

test('the channel is named plainly, with its own words for its order and its bill', () => {
  assert.deepEqual(channelWords('tata_1mg', 'Tata 1mg Homeomed'), { name: '1mg', orderNo: '1mg order no.', billNo: '1mg bill no.' });
  assert.deepEqual(channelWords('healthmug'), { name: 'HealthMug', orderNo: 'HealthMug order no.', billNo: 'HealthMug invoice no.' });
  assert.equal(channelWords('custom', 'Clinic orders').name, 'Clinic orders');
  assert.equal(channelWords(undefined).name, 'Marketplace');
});

test('held orders are listed with the server words; the count follows the totals; processing is not blocked', () => {
  const plan = {
    totals: { orders: 3, held: { orders: 2, lines: 3 }, matches: true },
    problems: [],
    held: [
      { channel_order_no: 'PO1', bill_no: 'B1', bill_date: '2026-12-18', rows: [2, 3], lines: 2, file_total: 513,
        problems: [{ row: 2, field: null, message: 'PO1 carries two bills on the sheet. One order is one bill.' }] },
      { channel_order_no: 'PO2', bill_no: null, bill_date: null, rows: [5], lines: 1, file_total: null,
        problems: [{ row: 5, message: 'SKU 999 is not in your catalogue.' }, { row: 5 }] },
      { bill_no: 'no order number' },
    ],
  };
  const held = heldOrders(plan.held);
  assert.equal(held.length, 2);
  assert.deepEqual([held[0].channelOrderNo, held[0].billNo, held[0].fileTotal, held[0].rows], ['PO1', 'B1', 513, [2, 3]]);
  assert.deepEqual(held[1].problems, ['SKU 999 is not in your catalogue.']);
  assert.deepEqual(heldCount(plan), { orders: 2, lines: 3 });
  assert.deepEqual(heldCount({ held: plan.held }), { orders: 2, lines: 3 });
  assert.deepEqual(heldCount(null), { orders: 0, lines: 0 });
  assert.equal(anyMismatch(plan), false);
  assert.deepEqual(processCounts(plan), { orders: 3, returns: 0 });
  assert.equal(heldSentence(2), '2 orders held, nothing created for them. Fix them and upload the sheet again.');
  assert.equal(heldSentence(1), '1 order held, nothing created for it. Fix it and upload the sheet again.');
  assert.equal(heldSentence(0), '');
});

test('a pack line reads per pack as the sheet does; Price x Quantity is the Amount when no further discount', () => {
  // HealthMug 300896_2: MRP 700 a pack of 2, price 576, 3 packs, amount 1728; the server sends per piece.
  const pack = sheetLine({ row: 4, mrp: 350, unit_price: 288, quantity: 3, units: 6, pack_size: 2, discount: 372, line_total: 1728 });
  assert.deepEqual(pack, { mrp: 700, price: 576, quantity: 3, packSize: 2, units: 6, discount: 372, amount: 1728 });
  assert.equal(paiseOf(pack.price! * pack.quantity!), paiseOf(pack.amount!));
  // An odd pack price: 171.01 for a pack of 2 is 85.51 a piece (rounded up); the pack reads 171.01 again.
  const odd = sheetLine({ mrp: 100, unit_price: 85.51, quantity: 1, units: 2, pack_size: 2, discount: 28.99, line_total: 171.01 });
  assert.deepEqual([odd.mrp, odd.price], [200, 171.01]);
  // A further discount after the price: the price stays the sheet's (per piece times 2), the Amount is lower.
  const less = sheetLine({ mrp: 350, unit_price: 288, quantity: 1, units: 2, pack_size: 2, discount: 174, line_total: 526 });
  assert.deepEqual([less.mrp, less.price, less.amount], [700, 576, 526]);
  // A single is left as the server sends it.
  const one = sheetLine({ mrp: 350, unit_price: 288, quantity: 1, units: 1, pack_size: 1, discount: 62, line_total: 288 });
  assert.deepEqual([one.mrp, one.price, one.packSize, one.units], [350, 288, 1, 1]);
  assert.deepEqual(sheetLine(null), { mrp: null, price: null, quantity: null, packSize: 1, units: null, discount: null, amount: null });
});

test('the stock file is locked only when the server says it is required and not available', () => {
  const locked = { required: true, available: false, code: 'orders_waiting', message: '3 orders wait to be confirmed.', waiting_orders: 3 };
  assert.deepEqual(stockGate(locked), { locked: true, message: '3 orders wait to be confirmed.' });
  assert.deepEqual(stockGate({ ...locked, available: true }), { locked: false, message: null });
  assert.deepEqual(stockGate({ ...locked, required: false }), { locked: false, message: null });
  assert.deepEqual(stockGate({ required: true, available: false }), { locked: true, message: null });
  // An older server sends no stock_file: no gate.
  assert.deepEqual(stockGate(undefined), { locked: false, message: null });
  assert.deepEqual(stockGate(null), { locked: false, message: null });
});

function paiseOf(v: number) { return Math.round(v * 100); }
