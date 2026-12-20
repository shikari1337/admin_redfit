// Run with node --experimental-strip-types --test src/lib/tata1mg.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { headerOf, orderMappingProblem, readStock, stockPlan } from './tata1mg.ts';

const columns = [{ key: 'sku', header: 'Seller SKU' }, { key: 'available', header: 'Available' }];
const headers = ['Seller SKU', 'Available'];
const stock = readStock([headers, ['002', '5'], ['003', '0']], columns, 'sku');
const sheet = [
  { line: 1, cells: ['Seller export'] },
  { line: 2, cells: ['Quantity', 'Notes', 'Code'] },
  { line: 3, cells: ['6', 'pending', '003'] },
  { line: 4, cells: ['6', 'review', '002'] },
];

test('Tata order mapping requires price, identity, quantity and payment', () => {
  const mapping = { order_ref: 'ID', quantity: 'Qty', payment_method: 'Mode', external_sku: 'Code', line_total: 'Amount' };
  const names = Object.values(mapping);
  assert.equal(orderMappingProblem(mapping, names), '');
  for (const field of Object.keys(mapping)) assert.ok(orderMappingProblem({ ...mapping, [field]: '' }, names));
  assert.ok(orderMappingProblem({ ...mapping, sku: 'Code' }, names));
  assert.ok(orderMappingProblem(mapping, names.slice(1)));
});
test('seller row order survives matching, including zero stock and leading zeroes', () => {
  assert.deepEqual(stockPlan(sheet, 2, 2, 0, stock).map(c => [c.line, c.id, c.available]), [[3,'003',0],[4,'002',5]]);
});
test('cached Excel values are rejected in selected stock fields but allowed in notes', () => {
  const tagged = (col: number) => [sheet[1], { ...sheet[2], nonLiteral: [col] }];
  for (const col of [0, 2]) assert.throws(() => stockPlan(tagged(col), 2, 2, 0, stock), /plain values/);
  assert.equal(stockPlan(tagged(1), 2, 2, 0, stock)[0].available, 0);
});
test('do not partially update ambiguous or missing mappings', () => {
  for (const id of ['3', '', '003']) assert.throws(() => stockPlan([...sheet, { line: 5, cells: ['0','',id] }], 2, 2, 0, stock));
  assert.throws(() => stockPlan(sheet, 2, 2, 2, stock));
  assert.throws(() => headerOf([{ line: 1, cells: ['A',' a '] }], 1));
});
test('invalid and empty stock snapshots must never zero out a template', () => {
  for (const qty of ['', '-1', 'N/A', '0.5','5e3']) assert.throws(() => readStock([headers, ['a',qty]], columns, 'sku'));
  assert.throws(() => readStock([headers], columns, 'sku'));
  assert.throws(() => readStock([headers, ['a','2'], ['a','3']], columns, 'sku'));
  assert.throws(() => readStock([headers, ['a','2']], columns, 'external_sku'));
});
test('only populate blank templates with two mapped fields', () => {
  assert.throws(() => stockPlan([sheet[1]], 2, 2, 0, stock));
  assert.equal(stockPlan([{ line: 1, cells: ['Code','Qty'] }], 1, 0, 1, stock).length, 2);
});

import { billDay, isMarg, margSummary, margHeaders } from './tataMarg.ts';

const invoice = (changes: Record<string, string> = {}) => {
  const cells: Record<string, string> = {
    'Voucher type': 'SalesOrder', 'Order ID': 'TEST-1', 'BILL NO.': 'B-1', 'BILL DATE': '2026-12-16',
    'ITEM ID': '0001', 'QTY': '2', 'SALE RATE': '120.05', ...changes,
  };
  return margHeaders.map(h => cells[h] ?? '');
};
test('Marg reads line totals once and subtracts returns without merging with sales', () => {
  assert.equal(isMarg(['BILL NO.']), true);
  assert.equal(isMarg(['Order ID', 'QTY']), false);
  const result = margSummary([margHeaders, invoice(), invoice({ 'ITEM ID': '0002', 'SALE RATE': '1.5' }),
    invoice({ 'Voucher type': 'SalesReturn', 'SALE RATE': '60', 'QTY': '1' })]);
  assert.deepEqual(result.sales, { orders: 1, lines: 2, units: 4, minor: 12155 });
  assert.deepEqual(result.returns, { orders: 1, lines: 1, units: 1, minor: 6000 });
  assert.equal(result.net, 6155);
});
test('Marg rejects incomplete layouts, invalid lines, duplicate items and inconsistent bills', () => {
  assert.throws(() => margSummary([margHeaders]));
  assert.throws(() => margSummary([margHeaders.slice(1), invoice()]));
  assert.throws(() => margSummary([margHeaders, invoice().slice(1)]));
  for (const [k, v] of [['Voucher type','Cancelled'], ['BILL NO.',''], ['BILL DATE','2026-02-29'],
    ['QTY','-1'], ['QTY','3.5'], ['ITEM ID',''], ['SALE RATE','-10'], ['SALE RATE','2.123']])
    assert.throws(() => margSummary([margHeaders, invoice({ [k]: v })]));
  assert.throws(() => margSummary([margHeaders, invoice(), invoice()]));
  assert.throws(() => margSummary([margHeaders, invoice(), invoice({ 'ITEM ID': '0002', 'BILL NO.': 'B-2' })]));
  assert.throws(() => margSummary([margHeaders, invoice(), invoice({ 'Order ID': 'TEST-2' })]));
});
// The sheet 1mg gives from 19 Dec 2026: 27 columns (no CUSTOMER CITY), bill dates "19 12 2026". Made-up values.
const sheet27 = margHeaders.filter(h => h !== 'CUSTOMER CITY');
const line27 = (changes: Record<string, string> = {}) => {
  const cells: Record<string, string> = {
    'Voucher type': 'SalesOrder', 'Order ID': 'TEST-1', 'BILL NO.': 'B-1', 'BILL DATE': '19 12 2026',
    'ITEM ID': '0001', 'QTY': '2', 'SALE RATE': '126', ...changes,
  };
  return sheet27.map(h => cells[h] ?? '');
};
test('Marg takes the 27 column sheet without CUSTOMER CITY and day first dates', () => {
  assert.equal(sheet27.length, 27);
  const result = margSummary([sheet27, line27(), line27({ 'ITEM ID': '0002', 'BILL DATE': '19/12/2026' }),
    line27({ 'Voucher type': 'SalesReturn', 'BILL DATE': '19-12-2026', 'QTY': '1' })]);
  assert.deepEqual(result.sales, { orders: 1, lines: 2, units: 4, minor: 25200 });
  assert.deepEqual(result.returns, { orders: 1, lines: 1, units: 1, minor: 12600 });
  assert.throws(() => margSummary([[...sheet27, 'EXTRA'], [...line27(), '']]), /CUSTOMER CITY may be missing/);
  assert.throws(() => margSummary([[...sheet27, 'QTY'], [...line27(), '2']]));
  assert.throws(() => margSummary([sheet27.filter(h => h !== 'CUSTOMER STATE'), line27().slice(1)]));
  assert.throws(() => margSummary([sheet27, line27({ 'BILL DATE': '12 19 2026' })]), /BILL DATE on line 2 is not a real day/);
  assert.throws(() => margSummary([sheet27, line27(), line27({ 'ITEM ID': '0002', 'BILL DATE': '20 12 2026' })]),
    /conflicting bill/);
});
test('bill dates read exactly as the server reads them, never guessed', () => {
  assert.equal(billDay('2026-07-25'), '2026-07-25');
  assert.equal(billDay('19 12 2026'), '2026-12-19');
  assert.equal(billDay('19/12/2026'), '2026-12-19');
  assert.equal(billDay('19-12-2026'), '2026-12-19');
  assert.equal(billDay('1/2/2026'), '2026-02-01');
  assert.equal(billDay('29/02/2028'), '2028-02-29');
  for (const bad of ['12 19 2026', '31/02/2026', '2026/12/19', '19 12 26', '19 12-2026', '', '19122026', 'Dec 19 2026',
    '2026-7-25', '29/02/2026', '19  12 2026', '0/12/2026'])
    assert.equal(billDay(bad), null, bad);
});

import { activeListCodes, activeListCounts, stockFileCounts } from './tata1mg.ts';
const report = 'Vendor SKU ID,Batch Name,Expiry,Manufacturing Date,MRP,GST Rate,HSN Code,Available Qty\nTEST001,TB2601,01/09/2029,,675,5,30049014,12\nTEST002,TB2512,01/01/2028,,3500,5,30049014,0\nTEST001,TB2601,01/09/2029,,675,5,30049014,3\n';
test('active list reads Vendor SKU ID, trimmed and without repeats', () => {
  const rows = report.split('\n').filter(Boolean).map(l => l.split(','));
  assert.deepEqual(activeListCodes(rows), { codes: ['TEST001', 'TEST002'], error: '' });
  assert.deepEqual(activeListCodes([['\uFEFFvendor sku id'], [' A ']]).codes, ['A']);
});
test('active list refuses a file without the column or without codes', () => {
  assert.match(activeListCodes([['SKU'], ['A']]).error, /Vendor SKU ID/);
  assert.match(activeListCodes([['Vendor SKU ID'], [''], [' ']]).error, /no codes/);
  assert.ok(activeListCodes([]).error);
});
test('active list and stock file counts tolerate missing fields', () => {
  assert.deepEqual(activeListCounts({ stay_active: 3, not_mapped_codes: ['X'] }),
    { listed: 0, stayActive: 3, switchedOn: 0, switchedOff: 0, notMapped: 0, notMappedCodes: ['X'] });
  assert.equal(activeListCounts(undefined).switchedOff, 0);
  assert.equal(stockFileCounts(undefined), null);
  assert.equal(stockFileCounts({ batch_wise: false, rows: 5 }), null);
  assert.deepEqual(stockFileCounts({ batch_wise: true, rows: 10, zero_rows: 2, left_out_no_batch: 1, left_out_codes: ['Z'] }),
    { rows: 10, zeroRows: 2, leftOut: 1, leftOutCodes: ['Z'], noGstRate: 0 });
});
