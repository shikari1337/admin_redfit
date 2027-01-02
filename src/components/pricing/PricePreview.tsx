import { Fragment, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import {
  Btn, EmptyRow, Field, FilterBar, SearchInput, SelectInput, TableShell,
  TBody, Td, Th, THead, Tr, TextInput, inr, inrMinor, num,
} from '@/components/erp';
import InfoTip from '@/components/common/InfoTip';
import { ErrorNote, Loading, useLoad } from '@/pages/panels/erp/shared';
import { formatDay } from '@/utils/date';
import { useAuth } from '@/contexts/AuthContext';
import {
  B2B_SOURCE_WORDS, ORIGIN_WORDS, SOURCE_WORDS, itemSignals, listChanges, previewEngine, wordsOf,
  type EngineRow, type EngineRule, type ItemSignals, type PriceScenario, type RuleChannel,
} from '@/lib/v2/pricing';
import { BUSINESS, buyerScenario, channelName, offMrp, policyUrl, scopeName } from './engineRules';
import type { CatalogItem } from '@/components/common/CatalogItemPicker';

type Picks = Record<string, string>;
type Selection = { picks: Picks; change: (next: Picks) => void };
const skuLabel = (row: EngineRow) => row.sku || row.name || row.id;
const issues: Record<string, string> = {
  cost_unknown: 'Unit cost not known',
  missing_purchase_cost: 'Unit cost not known',
  no_mrp: 'Missing MRP',
  above_mrp: 'Minimum price exceeds MRP',
};
const SIGNALS_TIP = 'Visits that opened this item in the last 30 finished days, every visit counted, automated ones too, and the website and app orders it was in. The percent is orders divided by visits, shown from 100 visits on. Sold, 90 days counts units on every channel.';
const small = 'block text-xs font-normal text-gray-600';
const negative = (pct?: string | null) => pct != null && Number(pct) < 0;

/** The ERP's batch PTS behind an item's unit cost, in short ("PTS, batch X"), else null (COST-1). */
function ptsShort(row: EngineRow): string | null {
  if (row.cost_from === 'pts_lot') return row.cost_batch ? 'PTS, batch ' + row.cost_batch : 'PTS, batch sold next';
  if (row.cost_from === 'pts_newest') return 'PTS, newest batch';
  return null;
}

/** The short words under the Unit cost cell. */
function costShort(row: EngineRow): string | null {
  const pts = ptsShort(row);
  if (pts) return pts;
  if (row.cost_pct_of_mrp == null || row.cost_basis === 'ledger') return null;
  return row.cost_pct_of_mrp + '% of MRP' + (row.cost_basis === 'pts' ? ' (no PTS)' : '');
}

/** Where an item's unit cost comes from, in words. */
function costWords(row: EngineRow): string {
  if (row.cost_from === 'pts_lot') return ptsShort(row) + ": the ERP's price to stockist of the batch sold next";
  if (row.cost_from === 'pts_newest') {
    return ptsShort(row) + (row.cost_batch ? ' (' + row.cost_batch + ')' : '') + ': the batch sold next has no PTS, or no batch is on sale';
  }
  if (row.cost_basis === 'ledger') return "the stock ledger's average cost";
  if (row.cost_pct_of_mrp == null) return 'not known';
  const from = row.cost_pct_from ? ORIGIN_WORDS[row.cost_pct_from] : ORIGIN_WORDS.store;
  const pct = row.cost_pct_of_mrp + '% of MRP, set for ' + from;
  return row.cost_basis === 'pts' ? pct + ' (no PTS: no ERP batch of this item has one)' : pct;
}

/** A margin in rupees and percent, "₹27.40 (12.4%)"; an older server states the percent only. */
function marginWords(pct?: string | null, minor?: number | null): string | null {
  if (pct == null) return null;
  return minor == null ? pct + '%' : inrMinor(minor) + ' (' + pct + '%)';
}

/** "5% off MRP, margin ₹27.40 (12.4%)" under a price. */
function PriceNote({ row, price, margin, minor }: {
  row: EngineRow; price?: number | null; margin?: string | null; minor?: number | null;
}) {
  const off = offMrp(row.mrp_minor, price);
  const parts = [off != null && off + '% off MRP', margin != null && 'margin ' + marginWords(margin, minor)].filter(Boolean);
  if (!parts.length) return null;
  return <span className={small + (negative(margin) ? ' font-medium text-red-800' : '')}>{parts.join(', ')}</span>;
}

/** What Google last said of the price: its suggestion when it gave one, else the average other sellers ask. */
function GoogleCell({ row }: { row: EngineRow }) {
  const said = row.google_suggested ?? row.google_benchmark;
  if (!said) return null;
  const today = row.retail_minor;
  const gap = today != null && said.price_minor > 0
    ? Math.round(((today - said.price_minor) * 1000) / said.price_minor) / 10 : null;
  return <>{inrMinor(said.price_minor)}
    <span className={small}>{row.google_suggested ? 'suggested' : 'average of sellers'}, {formatDay(said.at, '')}</span>
    {gap != null && gap !== 0 && <span className={small}>yours is {Math.abs(gap)}% {gap > 0 ? 'higher' : 'lower'}</span>}
  </>;
}

function History({ id }: { id: string }) {
  const changes = useLoad(() => listChanges({ variation_id: id }, 5, 0), [id]);
  if (changes.error) return <ErrorNote error={changes.error} onRetry={changes.reload} what="Price history"/>;
  if (!changes.data) return <Loading label="Reading price history"/>;
  if (!changes.data.rows.length) return <p className="text-sm text-gray-600">No price change recorded yet.</p>;
  return <ul className="space-y-1 text-sm">
    {changes.data.rows.map(c => <li key={c.id} className="tabular-nums">
      {formatDay(c.at, '')}: {inr(c.price_before)} to {inr(c.price_after)}, {wordsOf(c.source, SOURCE_WORDS).toLowerCase()}
      {c.reason ? <span className="text-gray-600"> ({c.reason})</span> : null}
    </li>)}
    {changes.data.total > changes.data.rows.length && <li className="text-gray-600">{num(changes.data.total)} changes in all</li>}
  </ul>;
}

function PriceDetails({ row }: {row: EngineRow}) {
  const costs = [
    ['Unit cost', row.purchase_minor],
    ['Tax in selling price', row.included_tax_minor],
    ['Growcord fee', row.fee_minor],
    [row.shipping_source === 'estimated' ? 'Shipping estimate' : row.shipping_source === 'fallback' ? 'Shipping fallback' : 'Shipping', row.shipping_minor],
    ['Fixed costs', row.overhead_minor],
    ['Minimum price', row.floor_minor],
    ['Google minimum', row.google_min_minor],
  ] as const;
  return <div className="grid gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
    <div className="space-y-3">
      <p className="text-sm">Unit cost {inrMinor(row.cost_minor)}: {costWords(row)}.
        {ptsShort(row) ? <> The PTS comes from the ERP; the cost setting is in Google &amp; discovery, linked below.</> :
          row.cost_basis !== 'ledger' && <> Change it in Google &amp; discovery, linked below.</>}
      </p>
      <p className="text-sm">B2B price {inrMinor(row.b2b_minor)}: {wordsOf(row.b2b_source ?? 'retail', B2B_SOURCE_WORDS)}.</p>
      {row.scope ? <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {costs.map(([name, amount]) => <div key={name}>
          <dt className="text-xs text-gray-600">{name}</dt>
          <dd className="mt-1 font-semibold tabular-nums">{inrMinor(amount)}</dd>
        </div>)}
      </dl> : <p className="text-sm text-gray-600">No rule applies to this item, so its fees, delivery and minimum price are not worked out. Set a rule to see them.</p>}
      <div className="flex flex-wrap gap-x-5 text-sm font-medium text-gray-700 underline">
        <Link to={'/pricing/changes?variation=' + encodeURIComponent(row.id)}>Full price history</Link>
        <Link to={policyUrl({ scope:'variation', ids:[row.id], names:[skuLabel(row)] })} state={{ label:skuLabel(row) }}>Google &amp; discovery</Link>
        {row.sku && <Link to={'/pricing/discounts?sku=' + encodeURIComponent(row.sku)}>ERP and tier discounts</Link>}
      </div>
    </div>
    <div>
      <h4 className="mb-2 text-sm font-semibold">Recent price changes</h4>
      <History id={row.id}/>
    </div>
  </div>;
}

function PageFigures({ rows }: { rows: EngineRow[] }) {
  const withB2b = rows.filter(r => r.b2b_minor != null && r.retail_minor != null && r.b2b_minor < r.retail_minor).length;
  const retailBelow = rows.filter(r => negative(r.retail_margin_pct)).length;
  const b2bBelow = rows.filter(r => negative(r.b2b_margin_pct)).length;
  const changed = rows.filter(r => (r.changes_30_days ?? 0) > 0).length;
  const sold = rows.reduce((n, r) => n + (r.sold_90_days ?? 0), 0);
  const noCost = rows.filter(r => r.cost_minor == null).length;
  const figure = (label: string, value: number, bad = false) =>
    <span className={'rounded-md border px-2 py-1 ' + (bad && value > 0 ? 'border-red-200 bg-red-50 text-red-900' : 'bg-white')}>
      <b className="tabular-nums">{num(value)}</b> {label}
    </span>;
  return <div className="flex flex-wrap items-center gap-2 text-sm">
    <span className="text-gray-700">On this page:</span>
    {figure('with a B2B price below retail', withB2b)}
    {figure('retail below unit cost', retailBelow, true)}
    {figure('B2B below unit cost', b2bBelow, true)}
    {noCost > 0 && figure('without a unit cost', noCost, true)}
    {figure('changed in 30 days', changed)}
    {figure('units sold in 90 days', sold)}
    <InfoTip text="Margins here are what is left of the price after the unit cost, on the price without its GST, before the Growcord fee and delivery. A rule adds those and keeps every price above its minimum."/>
  </div>;
}

/** Visits of an item and what they led to: undefined while asked for, null when they cannot be read. */
function SignalCell({ seen }: { seen: ItemSignals | null | undefined }) {
  if (!seen) return <span className="text-gray-600">{seen === null ? 'Not known' : 'Loading'}</span>;
  return <>{num(seen.visits ?? 0)}
    <span className={small}>{num(seen.orders)} {seen.orders === 1 ? 'order' : 'orders'}{seen.conversion_rate != null && ', ' + Math.round(seen.conversion_rate * 10) / 10 + '%'}</span>
  </>;
}

function PreviewTable({ rows, selection, signals }: {
  rows: EngineRow[]; selection?: Selection; signals: Map<string, ItemSignals> | null | undefined;
}) {
  const [open, setOpen] = useState<string>();
  const all = !!selection && rows.length > 0 && rows.every(r => selection.picks[r.id]);
  const toggle = (items: EngineRow[], include: boolean) => {
    if (!selection) return;
    const next = { ...selection.picks };
    for (const row of items) {
      if (include) next[row.id] = skuLabel(row);
      else delete next[row.id];
    }
    selection.change(next);
  };
  const check = 'h-4 w-4 accent-brand-700';
  const columns = selection ? 13 : 12;
  return <TableShell maxHeight="34rem">
    <table className="w-full text-sm">
      <caption className="sr-only">Today's prices, B2B prices, unit cost, the engine's price and margin, sales and the last price change. Open a product for its cost breakdown and price history.</caption>
      <THead>
        {selection && <Th className="px-2"><label className="flex min-h-11 w-11 items-center justify-center">
          <input type="checkbox" className={check} checked={all} aria-label="Select this page" onChange={e => toggle(rows, e.target.checked)}/>
        </label></Th>}
        <Th>Product or SKU</Th><Th num>MRP</Th><Th num>Today</Th><Th num>B2B price</Th><Th num>Unit cost</Th>
        <Th num>Engine price</Th><Th num>Margin</Th><Th num>Google's price</Th>
        <Th num><span className="inline-flex items-center gap-1">Visits, 30 days <InfoTip text={SIGNALS_TIP}/></span></Th><Th num>Sold, 90 days</Th><Th>Last change</Th><Th>Rule or issue</Th>
      </THead>
      <TBody>
        {!rows.length && <EmptyRow colSpan={columns}>No matching SKUs. Try another search or brand.</EmptyRow>}
        {rows.map(row => <Fragment key={row.id}>
          <Tr className={selection?.picks[row.id] ? 'bg-brand-50' : undefined}>
            {selection && <Td className="px-2 py-0"><label className="flex min-h-11 w-11 items-center justify-center">
              <input type="checkbox" className={check} aria-label={'Select ' + skuLabel(row)} checked={!!selection.picks[row.id]}
                onChange={e => toggle([row], e.target.checked)}/>
            </label></Td>}
            <Td className="min-w-52 max-w-xs">
              <button type="button" className="flex min-h-11 w-full items-center gap-2 text-left hover:underline"
                aria-expanded={open === row.id} onClick={() => setOpen(open === row.id ? undefined : row.id)}>
                <ChevronDown className={'h-4 w-4 shrink-0 ' + (open === row.id ? 'rotate-180' : '')}/>
                <span className="min-w-0 break-words font-medium">{row.name || skuLabel(row)}
                  <span className={small}>{[row.sku, row.brand].filter(Boolean).join(', ')}</span>
                </span>
              </button>
            </Td>
            <Td num muted>{inrMinor(row.mrp_minor)}</Td>
            <Td num>{inrMinor(row.retail_minor ?? row.current_minor)}<PriceNote row={row} price={row.retail_minor} margin={row.retail_margin_pct} minor={row.retail_margin_minor}/></Td>
            <Td num>{row.b2b_source === 'retail' ? <span className="text-gray-600">Retail</span> : inrMinor(row.b2b_minor)}
              {row.b2b_source !== 'retail' && <PriceNote row={row} price={row.b2b_minor} margin={row.b2b_margin_pct} minor={row.b2b_margin_minor}/>}</Td>
            <Td num>{inrMinor(row.cost_minor)}{costShort(row) && <span className={small}>{costShort(row)}</span>}</Td>
            <Td num className="font-semibold">{inrMinor(row.price_minor)}{!row.scope && <span className={small}>no rule</span>}</Td>
            <Td num>{marginWords(row.margin_pct, row.margin_minor) ?? num(null)}</Td>
            <Td num>{row.google_suggested || row.google_benchmark ? <GoogleCell row={row}/> : <span className="text-gray-600">None</span>}</Td>
            <Td num><SignalCell seen={signals && (signals.get(row.id) ?? null)}/></Td>
            <Td num>{num(row.sold_90_days ?? 0)}</Td>
            <Td className="min-w-32">{row.last_change ? <>
              {formatDay(row.last_change.at, '')}
              <span className={small + ' tabular-nums'}>{inrMinor(row.last_change.before_minor)} to {inrMinor(row.last_change.after_minor)}</span>
              {(row.changes_30_days ?? 0) > 1 && <span className={small}>{num(row.changes_30_days)} changes in 30 days</span>}
            </> : <span className="text-gray-600">None</span>}</Td>
            <Td>{row.issue ? <span className="block min-w-32 text-xs font-medium text-red-800">{wordsOf(row.issue, issues)}</span> :
              <span className="whitespace-nowrap rounded-md bg-brand-50 px-2 py-1 text-xs">{row.scope && scopeName[row.scope] || 'Catalogue'}</span>}
              {row.scope && row.channel && <span className={small}>{channelName[row.channel]}</span>}</Td>
          </Tr>
          {open === row.id && <Tr className="bg-brand-50/40"><Td className="p-5" colSpan={columns}><PriceDetails row={row}/></Td></Tr>}
        </Fragment>)}
      </TBody>
    </table>
  </TableShell>;
}

interface Props {
  rules: EngineRule[];
  tiers: string[];
  filter?: PriceScenario;
  initialSearch?: string;
  brands?: CatalogItem[];
  selection?: Selection;
  review?: (issues: number, sampled: boolean) => ReactNode;
}

export default function PricePreview({rules, tiers, brands, filter, selection, review, initialSearch}: Props) {
  const [params, setParams] = useState<PriceScenario>({q:initialSearch || undefined});
  const [history, setHistory] = useState<string[]>([]);
  const [dirty, setDirty] = useState(false);
  const [issuesOnly, setIssuesOnly] = useState(false);
  const after = history[history.length - 1];
  // A review is mounted for a single immutable proposed revision only.
  const result = useLoad(() => previewEngine(rules, { ...filter, ...params, after }),
    [rules, filter, params, after]);
  const page = result.data;
  const flagged = page?.rows.filter(x => x.issue) || [];
  const next = page?.next;
  const { hasPerm, canAccess, modulesLoaded } = useAuth();
  const maySee = hasPerm('inventory.read') && (!modulesLoaded || canAccess('analytics'));
  const ids = page?.rows.map(r => r.id) ?? [];
  const seen = useLoad(() => itemSignals(ids), [ids.join(',')], maySee && modulesLoaded && ids.length > 0);
  const signals = !maySee || seen.error ? null : seen.loading ? undefined : seen.data ?? undefined;
  return <div className="space-y-4">
    <form onChange={() => setDirty(true)} onSubmit={e => {
      e.preventDefault();
      const values = new FormData(e.currentTarget);
      const read = (name: string) => String(values.get(name) ?? '').trim() || undefined;
      setHistory([]); setDirty(false); setIssuesOnly(false);
      setParams({q: read('q'), brand_id: read('brand_id'), postal_code: read('postal_code'),
        ...(read('channel') ? {channel: read('channel') as RuleChannel} : {}), ...buyerScenario(read('buyer'))});
    }}>
      <FilterBar>
        <Field label="Product or SKU" className="min-w-0 flex-1 basis-44">
          <SearchInput name="q" defaultValue={initialSearch} placeholder="Name or SKU" className="h-11 w-full" maxLength={100}/>
        </Field>
        {brands && <Field label="Brand" className="max-w-full flex-1 basis-40">
          <SelectInput name="brand_id" className="h-11"><option value="">All brands</option>
            {brands.map(b => <option value={b.id} key={b.id}>{b.name}</option>)}
          </SelectInput>
        </Field>}
        <Field label="Engine price for" className="max-w-full flex-1 basis-40">
          <SelectInput name="buyer" className="h-11"><option value="">Retail shopper</option>
            <option value={BUSINESS}>Business buyer (B2B price)</option>
            {tiers.map(t => <option value={t} key={t}>Business buyer, tier {t}</option>)}
          </SelectInput>
        </Field>
        {!filter?.channel && <Field label="Sold on" className="max-w-full flex-1 basis-32">
          <SelectInput name="channel" className="h-11"><option value="">Website</option><option value="app">App</option></SelectInput>
        </Field>}
        <Field label="Destination PIN">
          <TextInput name="postal_code" pattern="[1-9][0-9]{5}" inputMode="numeric" maxLength={6}
            placeholder="Fallback" className="h-11 w-28" title="Use a six-digit PIN or leave blank for the fallback"/>
        </Field>
        <Btn size="lg" variant={dirty ? 'primary' : 'outline'} type="submit">{review ? 'Update preview' : 'Search'}</Btn>
      </FilterBar>
    </form>
    {dirty && <p role="status" className="text-sm font-medium text-amber-800">Apply the new filters to refresh these prices.</p>}
    {result.error ? <ErrorNote error={result.error} onRetry={result.reload} what="Price preview"/> :
      result.loading || !page ? <Loading label="Checking prices"/> : <>
        <PageFigures rows={page.rows}/>
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-gray-600">
          <p>Open a product for its cost breakdown and price history. A dash means unavailable.</p>
          <label className="inline-flex min-h-11 items-center gap-2">
            <input type="checkbox" checked={issuesOnly} onChange={e => setIssuesOnly(e.target.checked)}/>
            Issues on this page ({flagged.length})
          </label>
        </div>
        {issuesOnly && !!review && <p className="text-sm text-gray-700">Show all rows on this page to continue.</p>}
        <PreviewTable key={after} rows={issuesOnly ? flagged : page.rows} selection={selection} signals={signals}/>
        <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-gray-600">
          <span>Page {history.length + 1}, {page.rows.length} SKUs</span>
          <div className="flex gap-2">
            <Btn size="lg" variant="outline" disabled={!after || dirty} onClick={() => setHistory(history.slice(0,-1))}><ChevronLeft/> Previous</Btn>
            <Btn size="lg" variant="outline" disabled={!next || dirty} onClick={() => next && setHistory([...history,next])}>Next <ChevronRight/></Btn>
          </div>
        </div>
        {!dirty && !issuesOnly && page.rows.length > 0 && review?.(flagged.length, !!next || !!after || !!params.q || !!params.tier || !!params.business || !!params.channel || !!params.postal_code)}
      </>}
  </div>;
}
