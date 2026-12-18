import { Fragment, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import {
  Btn, EmptyRow, Field, FilterBar, SearchInput, SelectInput, TableShell,
  TBody, Td, Th, THead, Tr, TextInput, inrMinor,
} from '@/components/erp';
import { ErrorNote, Loading, useLoad } from '@/pages/panels/erp/shared';
import { previewEngine, wordsOf, type EngineRow, type EngineRule, type PriceScenario } from '@/lib/v2/pricing';
import { policyUrl, scopeName } from './engineRules';
import type { CatalogItem } from '@/components/common/CatalogItemPicker';

type Picks = Record<string, string>;
type Selection = { picks: Picks; change: (next: Picks) => void };
const skuLabel = (row: EngineRow) => row.sku || row.name || row.id;
const issues: Record<string, string> = {
  cost_unknown: 'Missing purchase cost',
  missing_purchase_cost: 'Missing purchase cost',
  no_mrp: 'Missing MRP',
  above_mrp: 'Minimum price exceeds MRP',
};

function PriceDetails({ row }: {row: EngineRow}) {
  const costs = [
    ['Books purchase', row.purchase_minor],
    ['Tax in selling price', row.included_tax_minor],
    ['Growcord fee', row.fee_minor],
    [row.shipping_source === 'estimated' ? 'Shipping estimate' : row.shipping_source === 'fallback' ? 'Shipping fallback' : 'Shipping', row.shipping_minor],
    ['Fixed costs', row.overhead_minor],
    ['Minimum price', row.floor_minor],
    ['Google minimum', row.google_min_minor],
  ] as const;
  return <div className="space-y-3">
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
      {costs.map(([name, amount]) => <div key={name}>
        <dt className="text-xs text-gray-600">{name}</dt>
        <dd className="mt-1 font-semibold tabular-nums">{inrMinor(amount)}</dd>
      </div>)}
    </dl>
    <div className="flex flex-wrap gap-x-5 text-sm font-medium text-gray-700 underline">
      <Link to={policyUrl({ scope:'variation', ids:[row.id], names:[skuLabel(row)] })} state={{ label:skuLabel(row) }}>Google & discovery</Link>
      <Link to={'/pricing/changes?variation=' + encodeURIComponent(row.id)}>Price history</Link>
      {row.sku && <Link to={'/pricing/discounts?sku=' + encodeURIComponent(row.sku)}>ERP & tier discounts</Link>}
    </div>
  </div>;
}

function PreviewTable({ rows, selection }: { rows: EngineRow[]; selection?: Selection }) {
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
  return <TableShell maxHeight="34rem">
    <table className="w-full text-sm">
      <caption className="sr-only">Unit prices and profit margin. Expand a product for its cost breakdown.</caption>
      <THead>
        {selection && <Th className="px-2"><label className="flex min-h-11 w-11 items-center justify-center">
          <input type="checkbox" className={check} checked={all} aria-label="Select this page" onChange={e => toggle(rows, e.target.checked)}/>
        </label></Th>}
        <Th>Product / SKU</Th><Th num>MRP</Th><Th num>Current</Th><Th num>Engine price</Th>
        <Th num>Margin</Th><Th>Rule / issue</Th>
      </THead>
      <TBody>
        {!rows.length && <EmptyRow colSpan={selection ? 7 : 6}>No matching SKUs. Try another search or brand.</EmptyRow>}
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
                  <span className="block text-xs font-normal text-gray-600">{[row.sku, row.brand].filter(Boolean).join(' · ')}</span>
                </span>
              </button>
            </Td>
            <Td num muted>{inrMinor(row.mrp_minor)}</Td><Td num>{inrMinor(row.current_minor)}</Td>
            <Td num className="font-semibold">{inrMinor(row.price_minor)}</Td>
            <Td num>{row.margin_pct == null ? '—' : row.margin_pct + '%'}</Td>
            <Td>{row.issue ? <span className="block min-w-32 text-xs font-medium text-red-800">{wordsOf(row.issue, issues)}</span> :
              <span className="whitespace-nowrap rounded-md bg-gray-100 px-2 py-1 text-xs">{row.scope && scopeName[row.scope] || 'Catalogue'}</span>}</Td>
          </Tr>
          {open === row.id && <Tr className="bg-gray-50"><Td className="p-5" colSpan={selection ? 7 : 6}><PriceDetails row={row}/></Td></Tr>}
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
  return <div className="space-y-4">
    <form onChange={() => setDirty(true)} onSubmit={e => {
      e.preventDefault();
      const values = new FormData(e.currentTarget);
      const read = (name: string) => String(values.get(name) ?? '').trim() || undefined;
      setHistory([]); setDirty(false); setIssuesOnly(false);
      setParams({q: read('q'), brand_id: read('brand_id'), postal_code: read('postal_code'), tier: read('tier')});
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
        <Field label="Buyer" className="max-w-full flex-1 basis-32">
          <SelectInput name="tier" className="h-11"><option value="">Retail</option>
            {tiers.map(t => <option value={t} key={t}>{t}</option>)}
          </SelectInput>
        </Field>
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
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-gray-600">
          <p>Open a product for costs and the Google minimum. A dash means unavailable.</p>
          <label className="inline-flex min-h-11 items-center gap-2">
            <input type="checkbox" checked={issuesOnly} onChange={e => setIssuesOnly(e.target.checked)}/>
            Issues on this page ({flagged.length})
          </label>
        </div>
        {issuesOnly && !!review && <p className="text-sm text-gray-700">Show all rows on this page to continue.</p>}
        <PreviewTable key={after} rows={issuesOnly ? flagged : page.rows} selection={selection}/>
        <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-gray-600">
          <span>Page {history.length + 1} · {page.rows.length} SKUs</span>
          <div className="flex gap-2">
            <Btn size="lg" variant="outline" disabled={!after || dirty} onClick={() => setHistory(history.slice(0,-1))}><ChevronLeft/> Previous</Btn>
            <Btn size="lg" variant="outline" disabled={!next || dirty} onClick={() => next && setHistory([...history,next])}>Next <ChevronRight/></Btn>
          </div>
        </div>
        {!dirty && !issuesOnly && page.rows.length > 0 && review?.(flagged.length, !!next || !!after || !!params.q || !!params.tier || !!params.postal_code)}
      </>}
  </div>;
}
