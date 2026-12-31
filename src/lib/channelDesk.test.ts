import { test } from 'node:test';
import assert from 'node:assert/strict';
import { channelKind, channelLink, matchesChannel, detailKey, selectedAccount, setupError, stockLimit, joinCsvParts } from './channelDesk.ts';

const accounts = [
  { id: 'alpha', display_name: 'Warehouse A', platform_code: 'tata_1mg', is_active: true },
  { id: 'beta', display_name: 'Warehouse B', platform_code: 'tata_1mg', is_active: false },
];
test('a missing or stale account never resolves to an unrelated seller', () => {
  assert.equal(selectedAccount(accounts, 'beta'), 'beta');
  assert.equal(selectedAccount(accounts, null), '');
  assert.equal(selectedAccount(accounts.slice(0,1), null), 'alpha');
  assert.equal(selectedAccount(accounts.slice(0,1), 'stale'), '');
});
test('account context only follows channel pages', () => {
  for (const path of ['/channels','/channels/mapping','/channels/daily','/channels/allocation','/channels/import'])
    assert.equal(channelLink(path,'one/two'), path+'?channel=one%2Ftwo');
  assert.equal(channelLink('/orders','alpha'), '/orders');
  assert.equal(channelLink('/channels-other','alpha'), '/channels-other');
});
test('built-in, file, stock and catalog workflows stay distinct', () => {
  for (const code of ['online_store','books','offline']) assert.equal(channelKind(code),'Store');
  for (const code of ['tata_1mg','healthmug','custom']) assert.equal(channelKind(code),'File');
  assert.equal(channelKind('seller',{file_based:true}),'File');
  assert.equal(channelKind('portal',undefined,{file_channel:{file_based:true}}),'File');
  assert.equal(channelKind('online_store',undefined,{file_channel:{file_based:true}}),'Store');
  assert.equal(channelKind('google_shopping'),'Catalog');
  assert.equal(channelKind('amazon_in'),'Marketplace');
  assert.equal(matchesChannel('Tata 1MG','tata_1mg'),true);
});
test('require an identifiable account and an integer percentage without silently clamping', () => {
  assert.ok(setupError(' ',0,accounts));
  assert.ok(setupError(' warehouse a ',0,accounts));
  assert.equal(setupError('Warehouse A',0,accounts,'alpha'),'');
  assert.equal(setupError('Warehouse C','100',accounts),'');
  for (const n of ['',-1,101,2.5,NaN]) assert.ok(setupError('Warehouse C',n,accounts));
});

test('stock limits reject missing and invalid quantities and retain real zeroes', () => {
  for (const mode of ['units', 'pct'] as const) {
    for (const v of ['', ' ', 'NaN', '1e2', '-1', '0.001']) assert.equal(stockLimit(mode, v), null);
  }
  assert.equal(stockLimit('units','1.5'),null);
  assert.equal(stockLimit('units','10000001'),null);
  assert.equal(stockLimit('pct','100.01'),null);
  assert.deepEqual(stockLimit('units','0'),{active:true,cap_units:0,cap_pct:null});
  assert.deepEqual(stockLimit('pct','12.34'),{active:true,cap_units:null,cap_pct:12.34});
  assert.deepEqual(stockLimit('none','5'),{active:false,cap_units:null,cap_pct:null});
});

test('a channel detail key comes from its label and never clashes', () => {
  assert.equal(detailKey('Tracking number (AWB)', []), 'tracking_number_awb');
  assert.equal(detailKey('2nd courier', []), 'nd_courier');
  assert.equal(detailKey('???', []), 'detail');
  assert.equal(detailKey('Courier', ['courier']), 'courier_2');
  assert.equal(detailKey('Confirmed', []), 'confirmed_2');
  assert.equal(detailKey('Carrier code', []), 'carrier_code_2');
  assert.equal(detailKey('Invoice by', []), 'invoice_by_2');
  const long = 'a'.repeat(50);
  assert.equal(detailKey(long, []).length, 32);
  assert.equal(detailKey(long, ['a'.repeat(32)]), 'a'.repeat(30) + '_2');
});

test('the parts of a split stock file read as one CSV with one header', () => {
  assert.equal(joinCsvParts(['sku,qty\r\nA,1', 'sku,qty\r\nB,2\r\n']), 'sku,qty\r\nA,1\r\nB,2\r\n');
  assert.equal(joinCsvParts(['sku,qty\nA,1\n']), 'sku,qty\nA,1\n');
});
