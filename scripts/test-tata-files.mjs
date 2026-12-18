// Run with node --test scripts/test-tata-files.mjs from the admin directory.
// Bundle the browser helpers, including the real CSV parser, without a server or seller credentials.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';
const code = await build({
  stdin: { resolveDir: process.cwd() + '/src/lib', contents: [
    'export * from "./tataFiles";', 'export * from "./tataTemplate";',
    'export * from "./tata1mg";', 'export {parseCsv} from "./csv";',
  ].join('\n') },
  bundle: true, format: 'esm', platform: 'browser', write: false, tsconfig: 'tsconfig.json',
  define: { 'process.env.NODE_ENV': '"production"' },
});
const {reviewMarg,margLayout,stockHeaders,sellerFile,stockPlan,verifiedInventory,availability,parseCsv} =
  await import('data:text/javascript;base64,' + Buffer.from(code.outputFiles[0].contents).toString('base64'));

test('register extract signs returns and leaves out private fields', async () => {
  const layout = await margLayout().text();
  const columns = parseCsv(layout)[0];
  assert.equal(columns.length,28);
  const line = kind => columns.map(h => ({
    'Voucher type':kind, 'Order ID':'ORDER1', 'BILL NO.':'B1', 'BILL DATE':'2026-12-01',
    'ITEM ID':'001', 'QTY':'2', 'SALE RATE':'100.25', 'Doctor Name':'PRIVATE', 'CUSTOMER NAME':'PRIVATE',
  })[h] ?? '').join(',');
  const report = reviewMarg(layout + line('SalesOrder') + '\n' + line('SalesReturn'));
  assert.equal(report.totals.net,0);
  assert.doesNotMatch(report.csv(), /PRIVATE/);
  const data = parseCsv(report.csv());
  assert.deepEqual(data[2].slice(-3),['001','-2','-100.25']);
  for (const cells of [columns, data[0]]) assert.throws(() => stockHeaders([{line:1,cells}],1));
});

test('seller CSV preserves quotes, UTF-8, mixed line endings, leading zeroes and ordering',async()=>{
  const raw = '\ufeff"ID","Quantity","Description"\r\n"002","9","line 1\r\nline 2"\n"001",8,"retained"\r\n';
  const input = await sellerFile(new File([raw],'seller.csv'));
  const stock = availability([{line:1,cells:['Item','Available']},{line:2,cells:['001','2']},{line:3,cells:['002','0']}],1,0,1);
  const changes = stockPlan(input.read('CSV').rows,1,0,1,stock);
  const out = await verifiedInventory(input,'CSV',1,0,1,changes);
  assert.equal(Buffer.from(await out.arrayBuffer()).toString(),raw.replace('"9"','"0"').replace(',8,',',2,'));
});
test('blank template supports reversed columns and refuses unsafe output',async()=>{
  const input = await sellerFile(new File(['Count,ID\r\n,\r\n'],'x.csv'));
  const changes = stockPlan(input.read('CSV').rows,1,1,0,[{id:'001',available:0}]);
  const out = await verifiedInventory(input,'CSV',1,1,0,changes);
  assert.deepEqual(parseCsv(await out.text()),[['Count','ID'],['0','001']]);
  await assert.rejects(verifiedInventory(input,'CSV',1,1,0,[{...changes[0],id:'=bad'}]));
});
