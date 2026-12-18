import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Pagination } from '@/components/erp/Pagination';
import { stockHeaders, verifiedInventory } from '../lib/tataFiles';
import { parseCsv } from '../lib/csv';
import { saveBlob } from '../lib/saveBlob';
import { channelsAPI } from '../services/api';
import { codes, readStock, stockPlan, type Code, type Column, type Change } from '../lib/tata1mg';
import { sellerFile, type SellerFile, type SellerSheet } from '../lib/tataTemplate';

const labels = { sku: 'Growcord SKU', external_sku: 'Marketplace SKU', external_id: 'Listing ID' };
const failed = (e: unknown) => e instanceof Error ? e.message : 'Could not prepare the seller file.';
const select = 'block w-full border rounded p-2 mt-1 bg-white';

export default function TataInventory({ id, columns, buffer }: { id: string; columns: Column[]; buffer: number }) {
  // Account navigation remounts this panel. A late response from the previous seller
  // must not start a download while a different seller is on screen.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const [book, setBook] = useState<SellerFile>();
  const [sheet, setSheet] = useState<SellerSheet>();
  const [tab, setTab] = useState('');
  const [line, setLine] = useState(1);
  const [key, setKey] = useState<Code>(() => codes.find(k => columns.some(c => c.key === k)) ?? 'sku');
  const [code, setCode] = useState(-1);
  const [qty, setQty] = useState(-1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [plan, setPlan] = useState<Change[]>();
  const [omitted, setOmitted] = useState(0);
  const [page, setPage] = useState(1);
  const pageSize = 100;
  const reset = () => { setPlan(undefined); setError(''); };
  function open(b: SellerFile, name: string) {
    reset(); setTab(name); setSheet(undefined); setCode(-1); setQty(-1);
    try {
      const s = b.read(name);
      const first = s.rows.find(r => r.cells.filter(Boolean).length >= 2);
      if (!first) throw new Error('Choose a worksheet with at least two named columns.');
      setSheet(s); setLine(first.line);
    } catch (e) { setError(failed(e)); }
  }
  async function choose(file: File) {
    reset(); setBook(undefined); setSheet(undefined); setBusy(true);
    try {
      const b = await sellerFile(file);
      setBook(b); open(b, b.sheets[0]);
    } catch (e) { setError(failed(e)); }
    finally { setBusy(false); }
  }
  async function run(download: boolean) {
    if (!sheet || !book || busy) return;
    setBusy(true); setError('');
    try {
      const csv = await channelsAPI.mappedStock(id);
      const stock = readStock(parseCsv(csv, { strict: true }), columns, key);
      const next = stockPlan(sheet.rows, line, code, qty, stock);
      const missing = stock.length - next.length;
      if (!download || !plan || missing !== omitted || JSON.stringify(plan) !== JSON.stringify(next)) {
        setPage(1);
        setPlan(next);
        setOmitted(missing);
        if (download) setError('Stock changed. Review the new quantities and download again.');
        return;
      }
      const out = await verifiedInventory(book, tab, line, code, qty, next);
      if (mounted.current) saveBlob(out, book.name);
    } catch (e) { setPlan(undefined); setError(failed(e)); }
    finally { setBusy(false); }
  }
  let headers: string[] = [], problem = '';
  try { if (sheet) headers = stockHeaders(sheet.rows, line); }
  catch (e) { problem = failed(e); }
  const lookup = (label: string, value: number, set: (n: number) => void) => (
    <label>{label}<select className={select} value={value} onChange={e => { reset(); set(Number(e.target.value)); }}>
      <option value={-1}>Select a column</option>
      {headers.map((h, i) => <option key={i} value={i}>{h}</option>)}
    </select></label>
  );
  return <fieldset className="space-y-3 text-sm" disabled={busy}>
    <legend className="font-semibold text-base">Tata 1mg inventory</legend>
    <p>Choose the seller panel’s inventory file. Only quantities change. For an empty template use two columns, product code and quantity.</p>
    <p className="text-xs text-gray-600">Uses mapped products after reservations, channel limits and the {buffer}% buffer. Includes zero stock. The template stays in this browser.</p>
    <input type="file" aria-label="Seller inventory template" accept=".csv,.xlsx" className="w-full text-xs"
      onChange={e => { const f = e.target.files?.[0]; if (f) void choose(f); e.target.value = ''; }} />
    {book && <p className="break-all">{book.name}</p>}
    {book && book.sheets.length > 1 && <label className="block">Sheet<select className={select} value={tab}
      onChange={e => open(book, e.target.value)}>{book.sheets.map(t => <option key={t}>{t}</option>)}</select></label>}
    {sheet && <div className="grid gap-3">
      <label>Header row<input type="number" min={1} value={line} className={select} onChange={e => {
        reset(); setLine(Number(e.target.value)); setCode(-1); setQty(-1);
      }} /></label>
      <label>Match against<select className={select} value={key} onChange={e => { reset(); setKey(e.target.value as Code); }}>
        {codes.map(k => <option key={k} value={k} disabled={!columns.some(c => c.key === k)}>{labels[k]}</option>)}
      </select></label>
      {lookup('Seller file product code', code, setCode)}
      {lookup('Quantity to update', qty, setQty)}
      <Button disabled={busy || !!problem || code < 0 || qty < 0 || code === qty} onClick={() => run(false)}>
        {busy ? 'Checking stock…' : 'Preview inventory'}
      </Button>
    </div>}
    {plan && <div className="space-y-2">
      <p>{plan.length} matched · {plan.filter(c => c.available === 0).length} out of stock</p>
      {omitted > 0 && <p role="status" className="text-amber-800">{omitted} mapped products have no row in this template. The upload will omit them.</p>}
      <div key={page} className="max-h-56 overflow-auto"><table className="w-full text-left text-xs">
        <thead><tr><th>Code</th><th>Before</th><th>Available</th></tr></thead>
        <tbody>{plan.slice((page - 1) * pageSize, page * pageSize).map(c => <tr key={c.line}><td>{c.id}</td><td>{c.before || '—'}</td><td>{c.available}</td></tr>)}</tbody>
      </table></div>
      <Pagination total={plan.length} page={page} pageSize={pageSize} onPage={setPage} />
      <Button onClick={() => run(true)} disabled={busy}>Download updated inventory</Button>
    </div>}
    {(error || problem) && <p role="alert" className="text-red-700">{error || problem}</p>}
  </fieldset>;
}
