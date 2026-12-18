import { useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { fmtMinor } from '../src/lib/money';
import { saveBlob } from '../src/lib/saveBlob';
import { availability, reviewMarg, stockHeaders, verifiedInventory, margLayout } from '../src/lib/tataFiles';
import { stockPlan, type Change } from '../src/lib/tata1mg';
import { sellerFile, type SellerFile } from '../src/lib/tataTemplate';

function fail(e: unknown) { return e instanceof Error ? e.message : 'Check your file and try again.'; }
function Notice({message}: {message: string}) {
  return message ? <p role="alert">{message}</p> : null;
}
function Table({labels, rows}: {labels: string[], rows: (string | number)[][]}) {
  return <div className="scroll"><table><thead><tr>{labels.map(label => <th key={label}>{label}</th>)}</tr></thead>
    <tbody>{rows.slice(0, 100).map((cells, i) => <tr key={i}>{cells.map((v, j) => <td key={j}>{v}</td>)}</tr>)}</tbody>
  </table>{rows.length > 100 && <small>Showing 100 of {rows.length} lines. The download includes all rows.</small>}</div>;
}
function Orders() {
  const [report, setReport] = useState<ReturnType<typeof reviewMarg>>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function load(file: File) {
    setBusy(true); setError(''); setReport(undefined);
    try {
      if (file.size > 12 * 1024 * 1024) throw new Error('Choose a date range under 12 MB.');
      setReport(reviewMarg(new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())));
    } catch (e) { setError(fail(e)); } finally { setBusy(false); }
  }
  return <section>
    <div className="row"><h2>Check billed orders</h2>
      <button className="secondary" onClick={() => saveBlob(margLayout(), '1mg-Marg-layout.csv')}>Download 28-column layout</button>
    </div>
    <p>In 1mg, open All Orders → Export Sales → Marg. Choose the CSV that arrives by email.</p>
    <label>Marg sales CSV<input type="file" accept=".csv" disabled={busy} onChange={e => {
      const file = e.target.files?.[0]; if (file) void load(file);
    }}/></label>
    <Notice message={error}/>
    {report && <>
      <div className="stats">{([['Sales', report.totals.sales], ['Returns', report.totals.returns]] as const).map(([name, t]) =>
        <div key={name}>{name}<strong>{fmtMinor(t.minor)}</strong><small>{t.orders} orders · {t.units} units</small></div>)}
        <div>Net sales<strong>{fmtMinor(report.totals.net)}</strong><small>{report.lines.length} lines</small></div>
      </div>
      <Table labels={['Bill date','Order','Bill','Voucher','SKU','Units','Amount (₹)']} rows={report.lines.map(l => [l.date,l.order,l.bill,l.kind,l.sku,l.units,l.amount])}/>
      <p>This review file subtracts returns once. It excludes customer and doctor details. Keep it for reconciliation only.</p>
      <button onClick={() => saveBlob(new Blob([report.csv()], {type:'text/csv;charset=utf-8'}), '1mg-reconciliation.csv')}>Download review CSV</button>
    </>}
  </section>;
}

type Pick = {book: SellerFile; tab: string; line: number; code: number; qty: number};
function selectTab(book: SellerFile, tab: string): Pick {
  const line = book.read(tab).rows.find(r => r.cells.filter(c => c?.trim()).length >= 2)?.line ?? 1;
  return {book,tab,line,code:-1,qty:-1};
}
function Source({label, value, onChange}: {label: string; value?: Pick; onChange: (p?: Pick) => void}) {
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  async function load(file: File) {
    onChange(); setError(''); setBusy(true);
    try {
      const book = await sellerFile(file);
      onChange(selectTab(book,book.sheets[0]));
    } catch(e) { setError(fail(e)); } finally { setBusy(false); }
  }
  const fields = useMemo(() => {
    if (!value) return {headers:[], issue:''};
    try { return { headers:stockHeaders(value.book.read(value.tab).rows, value.line), issue:'' }; }
    catch (e) { return {headers:[], issue:fail(e)}; }
  }, [value]);
  return <div className="source">
    <label>{label}<input type="file" accept=".csv,.xlsx" disabled={busy} onChange={e => {
      const file = e.target.files?.[0]; if (file) void load(file);
    }}/></label>
    {value && <>
      {value.book.sheets.length > 1 && <label>Worksheet<select value={value.tab} onChange={e => {
        const tab = e.target.value; setError('');
        try { onChange(selectTab(value.book, tab)); }
        catch (err) { onChange({...value, tab,code:-1,qty:-1}); setError(fail(err)); }
      }}>{value.book.sheets.map(t => <option key={t}>{t}</option>)}</select></label>}
      <label>Header row<input type="number" min="1" value={value.line || ''} onChange={e => onChange({...value,line:Number(e.target.value),code:-1,qty:-1})}/></label>
      {fields.headers.length > 0 && (['code','qty'] as const).map(k => <label key={k}>
        {k === 'code' ? 'Item identifier' : 'Available quantity'}
        <select value={value[k]} onChange={e => onChange({...value,[k]:Number(e.target.value)})}>
          <option value={-1}>Choose a column</option>
          {fields.headers.map((h,i) => <option value={i} key={i}>{h}</option>)}
        </select>
      </label>)}
    </>}
    <Notice message={error || fields.issue}/>
  </div>;
}
function Inventory() {
  const [source,setSource] = useState<Pick>();
  const [target,setTarget] = useState<Pick>();
  const [plan,setPlan] = useState<Change[]>();
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const [extra,setExtra] = useState(0);
  const [done,setDone] = useState(false);
  function reset() { setPlan(undefined); setError(''); setDone(false); }
  function preview() {
    if (!source || !target) return;
    reset();
    try {
      const stock = availability(source.book.read(source.tab).rows, source.line, source.code, source.qty);
      const rows = target.book.read(target.tab).rows;
      stockHeaders(rows,target.line);
      const updates = stockPlan(rows,target.line,target.code,target.qty,stock);
      setExtra(stock.length - updates.length); setPlan(updates);
    } catch (e) { setError(fail(e)); }
  }
  async function download() {
    if (!target || !plan) return;
    setBusy(true); setDone(false); setError('');
    try {
      const out = await verifiedInventory(target.book,target.tab,target.line,target.code,target.qty,plan);
      saveBlob(out,target.book.name); setDone(true);
    } catch (e) { setError(fail(e)); } finally { setBusy(false); }
  }
  const ready = (pick?: Pick) => pick && pick.code >= 0 && pick.qty >= 0 && pick.code !== pick.qty;
  return <section>
    <h2>Prepare the inventory upload</h2>
    <p>Use current sellable quantities after reservations, limits and buffers. Match the same identifier in both files. Only use a template downloaded from your 1mg seller account.</p>
    <fieldset disabled={busy}>
      <div className="pair">
        <Source label="1 · Growcord availability" value={source} onChange={v => {reset(); setSource(v);}}/>
        <Source label="2 · 1mg inventory template" value={target} onChange={v => {reset(); setTarget(v);}}/>
      </div>
      <p>Use CSV or XLSX. A blank layout needs just code and quantity. For additional columns, use a populated inventory export.</p>
      <button className="secondary" onClick={preview} disabled={!ready(source) || !ready(target)}>Preview quantities</button>
      <Notice message={error}/>
      {plan && <>
        <div className="stats"><div>Matched<strong>{plan.length}</strong></div>
          <div>Zero stock<strong>{plan.filter(r => !r.available).length}</strong></div>
          <div>Outside template<strong>{extra}</strong></div></div>
        {extra > 0 && <p>{extra} source items have no row in the seller template and will be omitted.</p>}
        <Table labels={['Product code','Previous','Available']} rows={plan.map(r => [r.id,r.before || '—',r.available])}/>
        <p>Check every zero before uploading. The output uses your template’s filename and format.</p>
        <button disabled={busy} onClick={download}>{busy ? 'Checking file…' : 'Download inventory file'}</button>
        {done && <p role="status">File checked locally. Confirm acceptance in the seller panel before publishing stock.</p>}
      </>}
    </fieldset>
  </section>;
}

function App() {
  const [inventory,setInventory] = useState(false);
  return <main>
    <header><b>Growcord Books</b><span>Offline · Files stay on this device</span></header>
    <h1>Tata 1mg files</h1>
    <nav aria-label="File type">{['Orders & returns','Inventory'].map((label,i) =>
      <button key={i} aria-pressed={inventory === !!i} onClick={() => setInventory(!!i)}>{label}</button>)}</nav>
    <div hidden={inventory}><Orders/></div><div hidden={!inventory}><Inventory/></div>
    <footer>No orders, invoices or stock are posted. Refresh to clear the loaded files.</footer>
  </main>;
}
createRoot(document.getElementById('app')!).render(<App/>);
