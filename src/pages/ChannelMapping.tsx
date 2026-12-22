import { useEffect, useState } from 'react';
import { channelsAPI } from '../services/api';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { Link, useLocation } from 'react-router-dom';
import { useChannelAccount } from '../hooks/useChannelAccount';
import { channelLink } from '../lib/channelDesk';
import { parseCsv, downloadCsv } from '../lib/csv';
import { ACTIVE_CODE_COLUMN, TATA, activeListCodes, activeListCounts } from '../lib/tata1mg';
import { HEALTHMUG, productListCounts, sheetTable, tableWithColumn } from '../lib/marketFiles';
import { Link2, Save, Trash2, Upload, Download, Info } from 'lucide-react';
import { Page, PageHeader, Pagination } from '@/components/erp';

interface Mapping {
  id: string; channel_id: string; variation_id?: string; external_id: string; external_sku?: string; external_title?: string;
  buffer_qty: number; sync_inventory: boolean; is_active: boolean;
}

// Human label for the external id per platform (ASIN, FSIN, …)
const EXTERNAL_LABEL: Record<string, string> = {
  amazon_in: 'Amazon Seller SKU / ASIN', flipkart: 'Flipkart SKU (FSIN)', meesho: 'Meesho SKU',
  tata_1mg: 'Tata 1mg SKU', healthmug: 'Healthmug SKU',
  google_shopping: 'Google offer ID', facebook_catalog: 'Meta retailer ID', whatsapp_catalog: 'Meta retailer ID',
};

const PAGE_SIZE = 200;

export default function ChannelMapping() {
  return <AccountMappings key={useLocation().search} />;
}

function AccountMappings() {
  const { toast } = useToast();
  const { connections, selected, channelId, setChannelId, pending, issue, retry } = useChannelAccount();
  const [readError,setReadError] = useState(false);
  const [attempt, reload] = useState(0);
  const [rows, setRows] = useState<Mapping[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1); // 1-indexed (matches the shared Pagination component)
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState(''); // debounced value actually queried
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [csv, setCsv] = useState('');
  const [showCsv, setShowCsv] = useState(false);
  const [busyRow, setBusyRow] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  // Debounce the search box, then land on page 1 for the new term.
  useEffect(() => {
    const t = setTimeout(() => { setSearch(searchInput); setPage(1); }, 350);
    return () => clearTimeout(t);
  }, [searchInput]);
  // Switching channel also resets to page 1.
  useEffect(() => { setPage(1); }, [channelId]);

  // A full-catalog channel (e.g. Google/Meta feed after Auto-map) can carry tens
  // of thousands of mapping rows — load one page at a time, not the whole table.
  useEffect(() => {
    if (!channelId) { setRows([]); setTotal(0); return; }
    let cancelled = false;
    setLoading(true); setReadError(false);
    channelsAPI.getMappings({ channelId, search: search || undefined, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE }, true)
      .then(res => { if (!cancelled) { setRows(res.data); setTotal(res.total); } })
      .catch(() => { if (!cancelled) { setRows([]); setTotal(0); setReadError(true); } })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [channelId, page, search, attempt]);

  const platformCode = connections.find((c) => c.id === channelId)?.platform_code || '';
  const idLabel = EXTERNAL_LABEL[platformCode] || 'Marketplace ID';

  const patch = (id: string, key: keyof Mapping, value: any) =>
    setRows((rs) => rs.map((r) => (r.id === id ? { ...r, [key]: value } : r)));

  const failed = (title: string, e: any) =>
    toast({ title, description: e?.response?.data?.message || e?.message || 'Please try again.', variant: 'destructive' });

  const saveRow = async (r: Mapping) => {
    const externalId = (r.external_id || '').trim();
    if (!externalId) { toast({ title: 'The marketplace ID cannot be empty', variant: 'destructive' }); return; }
    setBusyRow(r.id);
    try {
      await channelsAPI.updateMapping(r.id, {
        external_id: externalId, buffer_qty: Math.max(0, Math.round(Number(r.buffer_qty) || 0)), sync_inventory: r.sync_inventory,
      });
      toast({ title: 'Mapping saved', description: r.external_title || r.external_sku || externalId });
    } catch (e: any) { failed('Could not save the mapping', e); } finally { setBusyRow(null); }
  };
  const removeRow = async (r: Mapping) => {
    if (!confirm(`Remove the mapping for ${r.external_sku || r.external_id}? The channel stops getting its stock.`)) return;
    setBusyRow(r.id);
    try {
      await channelsAPI.deleteMapping(r.id);
      setRows((rs) => rs.filter((x) => x.id !== r.id));
      setTotal((t) => Math.max(0, t - 1));
    } catch (e: any) { failed('Could not remove the mapping', e); } finally { setBusyRow(null); }
  };
  const autoMap = async () => {
    if (!confirm('Map every active store SKU to ' + (selected?.display_name || platformCode) + '? This includes products outside your search.')) return;
    setWorking(true);
    try {
      const res = await channelsAPI.autoMap(channelId);
      toast({ title: 'Auto-map complete', description: res?.message });
      reload(a => a + 1);
    } catch (e: any) { failed('Auto-map failed', e); } finally { setWorking(false); }
  };

  // CSV bulk fill: lines of "internalSKU,marketplaceID" set external_id on the matching row.
  // Looks each SKU up via the search endpoint (not the currently-loaded page) since
  // the table only ever holds one page of a channel that can run to 40k+ rows.
  const applyCsv = async () => {
    let updated = 0;
    const missing: string[] = [];
    const errors: string[] = [];
    setWorking(true);
    try {
      const input = parseCsv(csv, {strict:true}).map(row => row.map(v => v.trim()));
      if (input[0]?.[0] === 'internal_sku' && input[0]?.[1] === 'marketplace_id') input.shift();
      if (!input.length || input.some(row => row.length !== 2 || row.some(v => !v || /^['=+@-]/.test(v))) ||
        new Set(input.map(row => row[0])).size !== input.length) {
        throw new Error('Use two non-empty columns and one line per SKU. Remove duplicates and formula-like values.');
      }
      if (!confirm('Apply ' + input.length + ' mappings to ' + (selected?.display_name || platformCode) + '? Only exact SKU matches will be updated.')) return;
      for (const [sku, ext] of input) {
        try {
          const res = await channelsAPI.getMappings({ channelId, search: sku, limit: PAGE_SIZE }, true);
          const matches = res.data.filter((r: Mapping) => r.external_sku === sku && r.channel_id === channelId);
          const row = matches.length === 1 && res.total <= res.data.length ? matches[0] : undefined;
          if (!row) { missing.push(sku); continue; }
          await channelsAPI.updateMapping(row.id, { external_id: ext });
          updated++;
        } catch { errors.push(sku); }
      }
    } catch (e) { failed('Check the mapping CSV',e); return; }
    finally { setWorking(false); }
    const notes = [
      missing.length ? `${missing.length} not mapped yet (${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ', and more' : ''}); run Auto-map first` : '',
      errors.length ? `${errors.length} could not be saved (${errors.slice(0, 5).join(', ')})` : '',
    ].filter(Boolean).join('. ');
    toast({
      title: `${updated} mapping${updated === 1 ? '' : 's'} updated`,
      description: notes || undefined,
      variant: errors.length && !updated ? 'destructive' : undefined,
    });
    if (!errors.length && !missing.length) { setShowCsv(false); setCsv(''); }
    reload(a => a + 1);
  };

  // Pages through the full (possibly search-filtered) result set — the table
  // itself only ever holds PAGE_SIZE rows, so export can't just read `rows`.
  const exportCsv = async () => {
    setExporting(true);
    try {
      const all: Mapping[] = [];
      do {
        const res = await channelsAPI.getMappings({ channelId, search: search || undefined, limit: PAGE_SIZE, offset: all.length }, true);
        if (!res.data.length || res.data.some((r: Mapping) => r.channel_id !== channelId))
          throw new Error('Mappings changed during export. Refresh and try again.');
        all.push(...res.data);
        if (all.length >= res.total) break;
      } while (all.length < total);
      if (all.length !== total || new Set(all.map(r => r.id)).size !== total)
        throw new Error('Mappings changed during export. Refresh and try again.');
      downloadCsv(platformCode + '-mappings', [
        {key:'external_sku',label:'internal_sku'}, {key:'external_id',label:'marketplace_id'},
      ],all);
    } catch (e) { failed('Could not export mappings',e);
    } finally {
      setExporting(false);
    }
  };

  return (
    <Page>
      <PageHeader title="SKU mapping" description="Link store SKUs to marketplace identifiers and set the stock held back for each item."
        actions={channelId && <Button asChild variant="outline"><Link to={channelLink('/channels/allocation',channelId)}>Stock allocation</Link></Button>}/>
      {issue && <p role="alert">{issue} <Button variant="outline" onClick={retry}>Retry</Button></p>}
      <Card><CardContent className="p-4 flex flex-wrap items-end gap-3">
        <div className="w-full sm:w-auto sm:min-w-[240px]">
          <Label>Channel</Label>
          <Select disabled={pending || working || !!busyRow || exporting} value={channelId} onValueChange={setChannelId}>
            <SelectTrigger><SelectValue placeholder="Select a channel" /></SelectTrigger>
            <SelectContent>
              {connections.map((c) => <SelectItem key={c.id} value={c.id}>{c.display_name || c.platform_code}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="w-full sm:w-auto sm:min-w-[200px]">
          <Label>Search</Label>
          <Input value={searchInput} onChange={(e) => setSearchInput(e.target.value)} placeholder="SKU, title, or ID…" className="h-9" disabled={!channelId} />
        </div>
        <Button variant="outline" onClick={autoMap} disabled={!channelId || working}><Link2 className="h-4 w-4 mr-2" /> Auto-map by SKU</Button>
        <Button variant="outline" onClick={() => setShowCsv((s) => !s)} disabled={!channelId}><Upload className="h-4 w-4 mr-2" /> Bulk fill (CSV)</Button>
        <Button variant="outline" onClick={exportCsv} disabled={!total || exporting || loading}>
          <Download className="h-4 w-4 mr-2" /> {exporting ? 'Exporting…' : 'Export'}
        </Button>
      </CardContent></Card>

      {platformCode === TATA && channelId && <ActiveList key={channelId} channelId={channelId} version={attempt} onChanged={() => reload(a => a + 1)} />}
      {platformCode === HEALTHMUG && channelId && <ProductList key={channelId} channelId={channelId} version={attempt} onChanged={() => reload(a => a + 1)} />}

      {showCsv && (
        <Card><CardContent className="p-4 space-y-2">
          <Label>Paste lines of <code>internal_sku,marketplace_id</code></Label>
          <Textarea rows={6} value={csv} onChange={(e) => setCsv(e.target.value)} placeholder={'HM-ARN-30CH-30ML,B0ABCD1234\nHM-BEL-200,B0EFGH5678'} />
          <div className="flex gap-2"><Button onClick={applyCsv} disabled={working || !csv.trim()}>{working ? 'Applying' : 'Apply'}</Button><Button variant="ghost" onClick={() => setShowCsv(false)}>Cancel</Button></div>
        </CardContent></Card>
      )}

      <Card><CardContent className="p-0">
        {readError ? <p role="alert" className="p-4">Could not load mappings. <Button variant="outline" onClick={() => reload(a => a+1)}>Retry</Button></p> : loading ? <p className="p-4 text-sm text-muted-foreground">Loading…</p>
          : !channelId ? <p className="p-4 text-sm text-muted-foreground">{pending ? 'Loading channels…' : connections.length ? 'Choose a channel to view its mappings.' : <Link to="/channels?add=1" className="text-primary underline">Add a channel</Link>}</p>
          : rows.length === 0 ? (
            <p className="p-4 text-sm text-muted-foreground">
              {search ? 'No mappings match your search.' : <>No mappings yet. Click <b>Auto-map by SKU</b> to create a row per product, then fill in the {idLabel}.</>}
            </p>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-left text-muted-foreground border-b bg-gray-50">
                    <tr>
                      <th className="p-3">Product</th>
                      <th className="p-3">Internal SKU</th>
                      <th className="p-3">{idLabel}</th>
                      <th className="p-3 w-24">Buffer</th>
                      <th className="p-3 w-20">Sync</th>
                      <th className="p-3 w-28"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.id} className="border-b last:border-0">
                        <td className="p-3">{r.external_title || <span className="text-muted-foreground">—</span>}</td>
                        <td className="p-3 font-mono text-xs">{r.external_sku}
                          {(r.variation_id || r.external_sku) && <Link className="mt-1 block whitespace-nowrap font-sans text-primary hover:underline"
                            to={channelLink('/channels/allocation',channelId) + '&sku=' + encodeURIComponent(r.variation_id || r.external_sku || '')}>Stock limits</Link>}
                        </td>
                        <td className="p-3"><Input aria-label={idLabel + " for " + r.external_sku} value={r.external_id || ''} onChange={(e) => patch(r.id, 'external_id', e.target.value)} className="h-8" /></td>
                        <td className="p-3"><Input aria-label={"Buffer for " + r.external_sku} type="number" min={0} value={r.buffer_qty ?? 0} onChange={(e) => patch(r.id, 'buffer_qty', e.target.value)} className="h-8 w-20" /></td>
                        <td className="p-3"><Switch aria-label={"Sync stock for " + r.external_sku} checked={r.sync_inventory} onCheckedChange={(v) => patch(r.id, 'sync_inventory', v)} /></td>
                        <td className="p-3 flex gap-1">
                          <Button size="sm" variant="outline" disabled={busyRow === r.id} onClick={() => saveRow(r)} aria-label="Save"><Save className="h-3.5 w-3.5" /></Button>
                          <Button size="sm" variant="ghost" className="text-red-600" disabled={busyRow === r.id} onClick={() => removeRow(r)} aria-label="Remove"><Trash2 className="h-3.5 w-3.5" /></Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pagination page={page} pageSize={PAGE_SIZE} total={total} onPage={setPage} className="border-t px-3 py-3" />
            </>
          )}
      </CardContent></Card>
    </Page>
  );
}

/** How many of the channel's mapped SKUs are active (two counts of one page each); null when the read fails. */
function useListCounts(channelId: string, version: number) {
  const [counts, setCounts] = useState<{ active: number; mapped: number } | null>(null);
  useEffect(() => {
    let cancelled = false;
    Promise.all([
      channelsAPI.getMappings({ channelId, limit: 1 }, true),
      channelsAPI.getMappings({ channelId, is_active: true, limit: 1 }, true),
    ]).then(([all, on]) => { if (!cancelled) setCounts({ mapped: all.total, active: on.total }); })
      .catch(() => { if (!cancelled) setCounts(null); });
    return () => { cancelled = true; };
  }, [channelId, version]);
  return counts;
}

/** 1mg's file as text rows: a CSV as it is, an XLSX through the seller template reader (its sheet with the code column). */
async function listRows(file: File): Promise<string[][]> {
  if (/\.csv$/i.test(file.name)) return parseCsv(await file.text());
  const { sellerFile } = await import('../lib/tataTemplate');
  const book = await sellerFile(file);
  return tableWithColumn(book.sheets.map((s) => sheetTable(book.read(s).rows)), ACTIVE_CODE_COLUMN);
}

/** Which mapped SKUs are active on 1mg, and the action that sets them from 1mg's inventory report or its SKU map. */
function ActiveList({ channelId, version, onChanged }: { channelId: string; version: number; onChanged: () => void }) {
  const { toast } = useToast();
  const counts = useListCounts(channelId, version);
  const [codes, setCodes] = useState<string[]>([]);
  const [fileName, setFileName] = useState('');
  const [problem, setProblem] = useState('');
  const [preview, setPreview] = useState<ReturnType<typeof activeListCounts> | null>(null);
  const [busy, setBusy] = useState(false);

  async function choose(file: File) {
    setPreview(null); setCodes([]); setProblem(''); setFileName(file.name);
    if (!/\.(csv|xlsx)$/i.test(file.name)) { setProblem("Choose 1mg's inventory report or SKU map as a CSV or XLSX file."); return; }
    try {
      const read = activeListCodes(await listRows(file));
      if (read.error) { setProblem(read.error); return; }
      setBusy(true);
      setCodes(read.codes);
      setPreview(activeListCounts(await channelsAPI.setActiveList(channelId, read.codes, true)));
    } catch (e: any) {
      setProblem(e?.response?.data?.message || e?.message || 'Could not read this file.');
    } finally { setBusy(false); }
  }
  async function confirmIt() {
    setBusy(true);
    try {
      const done = activeListCounts(await channelsAPI.setActiveList(channelId, codes, false));
      toast({ title: 'Active list updated', description: done.switchedOn + ' switched on, ' + done.switchedOff + ' switched off.' });
      setPreview(null); setCodes([]); setFileName('');
      onChanged();
    } catch (e: any) {
      toast({ title: 'Could not update the list', description: e?.response?.data?.message || e?.message || 'Please try again.', variant: 'destructive' });
    } finally { setBusy(false); }
  }

  return (
    <Card><CardContent className="p-4 space-y-2 text-sm">
      <div className="font-semibold">SKUs on 1mg</div>
      <p className="text-xs text-muted-foreground">
        {counts ? counts.active.toLocaleString('en-IN') + ' active out of ' + counts.mapped.toLocaleString('en-IN') + ' mapped. ' : ''}
        The inventory file we make carries only the active SKUs. Update the list when 1mg's listing changes.
      </p>
      <label className="block text-xs">Update the list from 1mg's inventory report or SKU map (CSV or XLSX with a "Vendor SKU ID" column)
        <input type="file" accept=".csv,.xlsx" disabled={busy} className="block w-full text-xs mt-1" aria-label="1mg inventory report or SKU map"
          onChange={e => { const f = e.target.files?.[0]; if (f) void choose(f); e.target.value = ''; }} />
      </label>
      {fileName && <p className="text-xs break-all">{fileName}</p>}
      {problem && <p role="alert" className="text-xs text-red-700">{problem}</p>}
      {preview && (
        <div className="space-y-2">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
            {([['Stay active', preview.stayActive], ['Switched on', preview.switchedOn],
              ['Switched off', preview.switchedOff], ['Not mapped', preview.notMapped]] as const).map(([l, v]) => (
              <div key={l} className="rounded-lg border bg-white p-2"><div className="text-gray-500">{l}</div>
                <div className="text-lg font-semibold tabular-nums">{v.toLocaleString('en-IN')}</div></div>
            ))}
          </div>
          {preview.notMappedCodes.length > 0 && (
            <p className="text-xs text-amber-800 break-words"><Info className="h-3 w-3 inline mr-1" />
              Not mapped{preview.notMapped > preview.notMappedCodes.length ? ' (first ' + preview.notMappedCodes.length + ')' : ''}: {preview.notMappedCodes.join(', ')}</p>
          )}
          <p className="text-xs text-muted-foreground">Nothing is deleted. SKUs switched off are kept and can be switched on later.</p>
          <div className="flex gap-2">
            <Button onClick={confirmIt} disabled={busy}>{busy ? 'Updating' : 'Confirm'}</Button>
            <Button variant="ghost" onClick={() => { setPreview(null); setCodes([]); setFileName(''); }} disabled={busy}>Cancel</Button>
          </div>
        </div>
      )}
    </CardContent></Card>
  );
}

/**
 * MKT-FILES-22DEC H1 (CONTRACT 4): HealthMug's SKUs from its own product list. Every row whose base SKU is yours is
 * mapped (a pack "_N" to the base SKU), switched on when HealthMug has it active and not disabled. Preview, then
 * confirm with the same file; nothing is deleted.
 */
function ProductList({ channelId, version, onChanged }: { channelId: string; version: number; onChanged: () => void }) {
  const { toast } = useToast();
  const counts = useListCounts(channelId, version);
  const [file, setFile] = useState<File | null>(null);
  const [problem, setProblem] = useState('');
  const [preview, setPreview] = useState<ReturnType<typeof productListCounts> | null>(null);
  const [busy, setBusy] = useState(false);

  async function choose(f: File) {
    setPreview(null); setFile(null); setProblem('');
    if (!/\.(csv|xlsx)$/i.test(f.name)) { setProblem("Choose HealthMug's product list as a CSV or XLSX file."); return; }
    if (!f.size || f.size > 20 * 1024 * 1024) { setProblem('The product list must be a file of up to 20 MB.'); return; }
    setBusy(true);
    try {
      const p = productListCounts(await channelsAPI.mappingsFromList(channelId, f, true));
      if (p.rows === null) throw new Error('The server did not say what the list would change. Please try again.');
      setFile(f); setPreview(p);
    } catch (e: any) {
      setProblem(e?.response?.data?.message || e?.message || 'Could not read this file.');
    } finally { setBusy(false); }
  }
  async function confirmIt() {
    if (!file) return;
    setBusy(true);
    try {
      const done = productListCounts(await channelsAPI.mappingsFromList(channelId, file, false));
      toast({
        title: 'HealthMug list updated',
        description: `${done.newMappings ?? 0} new, ${done.updated ?? 0} updated, ${done.switchedOn ?? 0} switched on, ${done.switchedOff ?? 0} switched off.`,
      });
      setPreview(null); setFile(null);
      onChanged();
    } catch (e: any) {
      toast({ title: 'Could not update the list', description: e?.response?.data?.message || e?.message || 'Please try again.', variant: 'destructive' });
    } finally { setBusy(false); }
  }

  const tiles: Array<[string, number | null]> = preview ? [
    ['Rows in the list', preview.rows], ['Yours', preview.ours], ['Packs', preview.packs], ['New mappings', preview.newMappings],
    ['Updated', preview.updated], ['Switched on', preview.switchedOn], ['Switched off', preview.switchedOff], ['Not yours', preview.notOurs],
  ] : [];
  return (
    <Card><CardContent className="p-4 space-y-2 text-sm">
      <div className="font-semibold">SKUs on HealthMug</div>
      <p className="text-xs text-muted-foreground">
        {counts ? counts.active.toLocaleString('en-IN') + ' active out of ' + counts.mapped.toLocaleString('en-IN') + ' mapped. ' : ''}
        Every row of the list whose SKU is yours is mapped; a pack (SKU ending "_2", "_3" and so on) is mapped to your single SKU.
        It is active when HealthMug shows it active and not disabled.
      </p>
      <label className="block text-xs">Update the list from HealthMug&apos;s product list (CSV or XLSX)
        <input type="file" accept=".csv,.xlsx" disabled={busy} className="block w-full text-xs mt-1" aria-label="HealthMug product list"
          onChange={e => { const f = e.target.files?.[0]; if (f) void choose(f); e.target.value = ''; }} />
      </label>
      {file && <p className="text-xs break-all">{file.name}</p>}
      {problem && <p role="alert" className="text-xs text-red-700">{problem}</p>}
      {preview && (
        <div className="space-y-2">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
            {tiles.filter(([, v]) => v !== null).map(([l, v]) => (
              <div key={l} className="rounded-lg border bg-white p-2"><div className="text-gray-500">{l}</div>
                <div className="text-lg font-semibold tabular-nums">{(v as number).toLocaleString('en-IN')}</div></div>
            ))}
          </div>
          {preview.notOursCodes.length > 0 && (
            <p className="text-xs text-amber-800 break-words"><Info className="h-3 w-3 inline mr-1" />
              Not yours{(preview.notOurs ?? 0) > preview.notOursCodes.length ? ' (first ' + preview.notOursCodes.length + ')' : ''}: {preview.notOursCodes.join(', ')}</p>
          )}
          <p className="text-xs text-muted-foreground">Nothing is deleted. SKUs switched off are kept and can be switched on later.</p>
          <div className="flex gap-2">
            <Button onClick={confirmIt} disabled={busy}>{busy ? 'Updating' : 'Confirm'}</Button>
            <Button variant="ghost" onClick={() => { setPreview(null); setFile(null); }} disabled={busy}>Cancel</Button>
          </div>
        </div>
      )}
    </CardContent></Card>
  );
}
