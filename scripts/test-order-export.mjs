// Run with node --test scripts/test-order-export.mjs from the admin directory.
import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
const result = await build({
  stdin: { contents: "export { collectOrderCsv } from './orderExport'; export { parseCsv } from './csv';", resolveDir: process.cwd() + '/src/lib' },
  bundle: true, write: false, format: 'esm', platform: 'node', minify: true,
  plugins:[{name:'no-ui', setup(b) {
    b.onResolve({filter:/components\/erp\/Money$/}, () => ({path:'money',namespace:'fixture'}));
    b.onLoad({filter:/.*/,namespace:'fixture'}, () => ({contents:'export const inrMinor=String'}));
  }}],
});
const {collectOrderCsv,parseCsv} = await import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].contents).toString('base64'));
const dataset = Array.from({length:2357}, (_,i)=>({
  id:'key-'+i, order_id:'ORD-'+i, invoice_number:i%4 ? String(i).padStart(7,'0') : null,
}));
function setup(lines=false) {
  const calls=[];
  const page=async(offset,limit)=>({rows:dataset.slice(offset,offset+limit),total:dataset.length});
  const csv=async(ids)=>{
    assert.ok(ids.length && ids.length<=100);
    calls.push(ids);
    if(ids[0]==='key-0') await new Promise(r=>setTimeout(r,12));
    const rows=ids.flatMap(id=>{
      const row=dataset[Number(id.slice(4))];
      const common='"'+row.order_id+'","A, ""B""\r\n₹","'+(row.invoice_number??'')+'"';
      return lines ? [common+',"SKU 1"',common+',"SKU 2"'] : [common];
    });
    const head='"Order ID","Customer","Invoice No"'+(lines?',"Item SKU"':'');
    return new Blob(['\uFEFF',head,'\r\n',rows.join('\r\n'),'\r\n']);
  };
  return {page,csv,lines,check:()=>{},progress:()=>{},calls};
}
for(const lines of [false,true]) test('reconcile 2357 orders and exact invoice numbers, item lines '+lines,async()=>{
  const opts=setup(lines);
  const info=await collectOrderCsv(opts);
  const bytes=new Uint8Array(await info.blob.arrayBuffer());
  assert.deepEqual([...bytes.slice(0,3)],[239,187,191]);
  const body=await info.blob.text();
  assert.equal(body.includes('\uFEFF'),false);
  const [head,...rows]=parseCsv(body,{strict:true});
  assert.equal(info.orders,2357);
  assert.equal(info.invoiced,1767);
  assert.equal(info.rows,2357*(lines?2:1));
  assert.equal(rows.length,info.rows);
  assert.equal(head[2],'Invoice No');
  rows.forEach((row,i)=>{
    const order=dataset[Math.floor(i/(lines?2:1))];
    assert.equal(row[0],order.order_id);
    assert.equal(row[1],'A, "B"\r\n₹');
    assert.equal(row[2],order.invoice_number??'');
  });
  assert.equal(new Set(opts.calls.flat()).size,2357);
});
test('only invoiced orders across every page',async()=>{
  const result=await collectOrderCsv({...setup(),invoicedOnly:true});
  assert.equal(result.orders,1767);
  assert.ok(parseCsv(await result.blob.text()).slice(1).every(row=>row[2]));
});
test('selection never reads all orders or widens an empty selection',async()=>{
  const opts={...setup(),page:async()=>assert.fail('unexpected list request')};
  const result=await collectOrderCsv({...opts,selected:[dataset[3],dataset[0]]});
  assert.equal(result.orders,2);assert.equal(result.invoiced,1);
  await assert.rejects(collectOrderCsv({...opts,selected:[]}),/no orders/i);
  assert.deepEqual(opts.calls,[['key-3','key-0']]);
});
test('stop on changing totals, missing identity or unstable page boundaries',async()=>{
  for(const bad of [{rows:[],total:2},{rows:[dataset[0]],total:2},{rows:[dataset[1]],total:3},{rows:[{}],total:2}]) {
    const opts=setup();
    await assert.rejects(collectOrderCsv({...opts,page:async n=>n?bad:{rows:[dataset[0]],total:2}}),/changed/);
    assert.equal(opts.calls.length,0);
  }
});
test('never return a file with a missing order, repeated order, mismatched invoice or invalid columns',async()=>{
  for(const body of ['Order ID,Invoice No\nORD-0,','Order ID,Invoice No\nORD-0,\nORD-0,',
    'Order ID,Invoice No\nORD-0,\nORD-1,WRONG','Order ID,Invoice No\nORD-0,\nOTHER,',
    'Order ID,Wrong\nORD-0,\nORD-1,0000001','Order ID,Invoice No\nORD-0,\nORD-1,"000']) {
    await assert.rejects(collectOrderCsv({...setup(),selected:dataset.slice(0,2),csv:async()=>new Blob([body])}));
  }
});
test('cancel or deny access during a download without saving a partial CSV',async()=>{
  const opts=setup();
  await assert.rejects(collectOrderCsv({...opts,csv:async ids=>{if(ids.includes('key-100'))throw Error('denied');return opts.csv(ids)}}),/denied/);
  let stopped=false;
  await assert.rejects(collectOrderCsv({...setup(),csv:async ids=>{stopped=true;return opts.csv(ids)},check:()=>{if(stopped) throw Error('cancelled')}}),/cancelled/);
});

test('verified new arrivals keep the initial order set complete without duplicating the page boundary', async()=>{
  const opts=setup();
  let rows=dataset;
  const info=await collectOrderCsv({...opts,page:async(offset,limit)=>{
    if(offset===200 || offset===400) rows=[{id:'new-'+offset,order_id:'LATER-'+offset},...rows];
    return {rows:rows.slice(offset,offset+limit),total:rows.length};
  }});
  assert.deepEqual(opts.calls.flat(),dataset.map(o=>o.id));
  assert.equal(info.orders,dataset.length);
});
test('an unrelated mid-list insertion or a disappearing order stops the download',async()=>{
  for (const total of [6,4]) {
    await assert.rejects(collectOrderCsv({...setup(),page:async offset=>offset ?
      {rows:dataset.slice(2,4),total}:{rows:dataset.slice(0,2),total:5}}),/changed/);
  }
});
