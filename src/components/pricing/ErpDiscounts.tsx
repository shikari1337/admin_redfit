import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { v2call } from '@/lib/v2/http';
import { PRICING_PERMS } from '@/lib/v2/pricing';
import { changed, checkRate, groups, heading, price, readSheet, workbook, type Changes, type Matrix, type PriceRow } from './discountSheet';

const path = '/api/v2/commerce/pricing/erp-discounts';
const button = 'rounded-md border bg-white px-3 py-2 text-sm font-medium hover:bg-gray-50 disabled:opacity-40';
const money = new Intl.NumberFormat('en-IN', { style:'currency', currency:'INR' });
const errorText = (e: unknown) => e instanceof Error ? e.message : 'Could not process the discount sheet.';
const pageSize = 25;

async function load(product?: string) {
  let after: string | undefined;
  const rows: PriceRow[] = [];
  for (;;) {
    const page: Matrix = await v2call('GET', path, { params: { product, after } });
    rows.push(...page.rows);
    if (page.rows.length < 1000) return { rows, tiers: page.tiers };
    const last = page.rows[page.rows.length - 1].id;
    if (last === after) throw Error('Could not load the next discount page.');
    after = last;
  }
}

export default function ErpDiscounts({product, variation, onManaged}: {product?: string; variation?: string; onManaged?: (rows: PriceRow[])=>void}) {
  const [params] = useSearchParams();
  const initialQuery = product ? '' : params.get('sku') || '';
  const {hasPerm} = useAuth();
  const canEdit = hasPerm(PRICING_PERMS.manage);
  const [matrix,setMatrix] = useState<Matrix>({rows:[],tiers:{}});
  const [changes,setChanges] = useState<Changes>({});
  const [query,setQuery] = useState('');
  const [preview,setPreview] = useState(false);
  const [page,setPage] = useState(0);
  const [busy,setBusy] = useState(true);
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');
  const [version,refresh] = useState(0);
  useEffect(() => {
    let live = true;
    setBusy(true);
    setChanges({}); setPreview(false); setPage(0); setQuery(initialQuery);
    load(product).then(m => {
      if (!live) return;
      if (variation) m.rows = m.rows.filter(r => r.id === variation);
      setMatrix(m); onManaged?.(m.rows);
    }).catch(e => { if (live) setError(errorText(e)); }).finally(() => { if (live) setBusy(false); });
    return () => { live = false; };
  },[product,variation,version,onManaged,initialQuery]);
  const keys = groups(matrix.tiers);
  const pending = useMemo(() => matrix.rows.filter(r => changes[r.id]),[matrix,changes]);
  const visible = preview ? pending : matrix.rows.filter(r => !query || [r.sku,r.name].join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  const editable = canEdit && !busy && !preview;
  function edit(row: PriceRow,key:string,value:string) {
    setNotice(''); setError('');
    const next = { ...(changes[row.id] ?? row.discounts) };
    if (value === '') delete next[key]; else next[key] = value;
    const draft = {...changes};
    if (changed(row,next,keys)) draft[row.id] = next; else delete draft[row.id];
    setChanges(draft);
  }
  function validate(draft: Changes) {
    const count = Object.keys(draft).length;
    if (!count || count>2000) throw Error('Preview between 1 and 2,000 changed variations at a time.');
    for (const row of matrix.rows) {
      if (!draft[row.id]) continue;
      for (const [key,rate] of Object.entries(draft[row.id])) {
        checkRate(rate);
        if (price(row.mrp,Number(rate))<=0) throw Error(row.sku + ', ' + heading(key) + ' gives a zero price.');
      }
    }
    setChanges(draft); setPreview(true); setPage(0);
  }
  async function act(work:()=>Promise<void>) {
    setBusy(true); setError(''); setNotice('');
    try { await work(); } catch(e) { setError(errorText(e)); } finally { setBusy(false); }
  }
  async function save() {
    const rows = pending.map(({id,sku,revision})=>({id,sku:sku || '',revision,discounts:changes[id]}));
    await v2call('PUT',path,{data:{rows}});
    setNotice('Saved buyer discounts for ' + rows.length + ' variations.');
    refresh(n=>n+1);
  }
  async function download() {
    const buffer = await workbook({...matrix,rows:visible});
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([buffer]));
    link.download = 'ERP-discounts.xlsx'; link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),1000);
  }
  if (product && !matrix.rows.length && !error && !busy) return null;
  return <section className="space-y-3 rounded-xl border bg-white p-4 text-sm">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">{preview ? 'Review changes' : 'Discounts from ERP MRP'}</h3>
      <Link className="font-medium text-blue-700" to="/b2b?tab=tiers">Manage buyer tiers</Link>
    </div>
    <p className="text-gray-600">These are base prices before dynamic rules. Each percentage applies once to the first eligible batch MRP. Leave a cell blank to inherit the original retail discount or buyer tier default. Enter 0 for full MRP.</p>
    {!busy && !Object.keys(matrix.tiers).length && <p className="text-gray-700">No buyer tiers are set up, so only the retail column shows here. Business buyers pay the B2B price set on each product; the Pricing engine tab shows it beside today's retail price, with its margin.</p>}
    {canEdit && <Link className="inline-flex min-h-11 items-center font-medium underline" to={'/pricing/engine' + (query ? '?sku=' + encodeURIComponent(query) : '')}>Preview final prices and margins</Link>}
    {error && <p role="alert" className="text-red-700">{error}</p>}
    {notice && <p role="status" className="text-green-700">{notice}</p>}
    {busy && <p role="status">Working…</p>}
    {!busy && !matrix.rows.length && !error && <p>No variations have synced an ERP MRP yet.</p>}
    {!!matrix.rows.length && <>
      <div className="flex flex-wrap items-center gap-2">
        {!preview && <>
          <input aria-label="Find variation" className="rounded-md border px-3 py-2" placeholder="Search SKU or product" value={query} onChange={e=>{setQuery(e.target.value); setPage(0);}} onKeyDown={e=>{if(e.key==='Enter')e.preventDefault();}} />
          <button type="button" className={button} disabled={busy || !!pending.length || !visible.length} onClick={()=>void act(download)}>Download Excel</button>
          {canEdit && <label className={button + ' cursor-pointer'}>Upload Excel<input type="file" className="sr-only" accept=".xlsx" disabled={busy || !!pending.length} onChange={e=>{
            const file=e.target.files?.[0]; e.target.value='';
            if(file) void act(async()=>{if(file.size>12*1024*1024)throw Error('Maximum file size is 12 MB.'); validate(await readSheet(await file.arrayBuffer(),matrix));});
          }}/></label>}
        </>}
        {!!pending.length && <>
          <button type="button" className={button} disabled={busy} onClick={()=>{setPreview(false); setPage(0); if(!preview)setChanges({}); setError('');}}>{preview?'Back to editing':'Discard edits'}</button>
          <button type="button" disabled={busy || !canEdit} className="rounded-md bg-gray-900 px-3 py-2 text-white" onClick={()=>void act(preview ? save : async()=>validate(changes))}>{preview?'Apply':'Review'} {pending.length} changes</button>
        </>}
      </div>
      <div className="overflow-auto">
        <table className="w-full text-left text-sm">
          <thead className="bg-gray-50"><tr>{['SKU / Product','ERP MRP',...keys.map(heading)].map(k=><th key={k} className="whitespace-nowrap p-3">{k}</th>)}</tr></thead>
          <tbody>{visible.slice(page*pageSize,(page+1)*pageSize).map(row=><tr key={row.id} className="border-t">
            <td className="min-w-40 p-3"><b>{row.sku}</b><div className="text-xs text-gray-500">{row.name}</div></td>
            <td className="p-3 tabular-nums">{money.format(row.mrp)}</td>
            {keys.map(key=>{
              const rate = (changes[row.id] ?? row.discounts)[key] ?? '';
              const fallback = key==='retail' ? row.base : Number(matrix.tiers[key.slice(5)]?.discount_pct ?? 0);
              const old = row.discounts[key] ?? '';
              const dirty = rate !== old;
              return <td key={key} className={'p-3 ' + (dirty?'bg-amber-50':'')}>
                {preview && dirty && <div className="text-xs text-gray-600">Was {old || fallback}%, {money.format(price(row.mrp,Number(old || fallback)))}</div>}
                <input className="w-24 rounded border px-2 py-1" inputMode="decimal" aria-label={row.sku+' '+heading(key)} disabled={!editable} value={rate} placeholder={String(fallback)} onKeyDown={e=>{if(e.key==='Enter')e.preventDefault();}} onChange={e=>edit(row,key,e.target.value)} />
                <div className="mt-1 text-xs tabular-nums">{money.format(price(row.mrp,Number(rate || fallback)))}</div>
              </td>;
            })}
          </tr>)}</tbody>
        </table>
      </div>
      <div className="flex items-center justify-end gap-3"><span>{visible.length} variations · Page {page+1}</span>
        <button className={button} type="button" disabled={!page} onClick={()=>setPage(page-1)}>Previous</button>
        <button className={button} type="button" disabled={(page+1)*pageSize>=visible.length} onClick={()=>setPage(page+1)}>Next</button>
      </div>
    </>}
  </section>;
}
