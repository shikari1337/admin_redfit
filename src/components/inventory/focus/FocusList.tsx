import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Btn, FilterChips, Pagination, SearchInput, TextInput, downloadCsv, type ChipGroup, type ChipOption } from '@/components/erp';
import InfoTip from '@/components/common/InfoTip';
import { toast } from '@/hooks/use-toast';
import { brandsAPI, categoriesAPI } from '@/services/api';
import {
  CSV_LIMIT, EMPTY_FILTERS, FOCUS_GROUPS, FOCUS_SORTS, GROUP_INFO, SORT_LABEL, cutText, readAllRows,
  count, errorText, focusParams, isFocusGroup, isFocusSort, readFocus, signalsText, windowText,
  type FocusAnswer, type FocusFilters, type FocusKnobsState, type FocusRow, type FocusSort,
} from '@/lib/inventoryFocus';
import { FocusTable, ChipRow } from './FocusTable';
import { FOCUS_CSV, csvName } from './focusCsv';

/**
 * Product focus, the list: group chips with their counts, the filters, the table, the CSV. Every filter is in the
 * address, so a link opens the list already filtered (`?group=reorder`). Chips ask at once; the typed boxes ask after
 * a pause; the same question is never asked twice in a row.
 */
const PAGE_SIZE = 50;

function filtersFromUrl(sp: URLSearchParams): FocusFilters {
  const pickOf = <T extends string>(v: string | null, allowed: readonly T[]): T | '' => (allowed.includes(v as T) ? (v as T) : '');
  const g = sp.get('group');
  const s = sp.get('sort');
  return {
    ...EMPTY_FILTERS,
    group: isFocusGroup(g) ? g : '',
    brand_id: sp.get('brand_id') ?? '',
    category_id: sp.get('category_id') ?? '',
    stock: pickOf(sp.get('stock'), ['in', 'low', 'out'] as const),
    sold: pickOf(sp.get('sold'), ['yes', 'no'] as const),
    seen: pickOf(sp.get('seen'), ['yes', 'no'] as const),
    q: (sp.get('q') ?? '').slice(0, 80),
    min_visits: sp.get('min_visits') ?? '',
    sort: isFocusSort(s) ? s : '',
    dir: sp.get('dir') === 'asc' ? 'asc' : 'desc',
  };
}

const firstDir = (s: FocusSort | ''): 'asc' | 'desc' => (s === 'name' || s === 'cover_days' ? 'asc' : 'desc');

const dirLabel = (s: FocusSort | '', d: 'asc' | 'desc'): string => {
  if (s === 'name') return d === 'asc' ? 'A to Z' : 'Z to A';
  if (s === 'last_sold') return d === 'asc' ? 'Oldest first' : 'Newest first';
  return d === 'asc' ? 'Low to high' : 'High to low';
};

const byLabel = (a: ChipOption, b: ChipOption) => a.label.localeCompare(b.label);

const FocusList: React.FC<{
  /** The page's thresholds: reads send `sent` only, words use `knobs`, answers go back through `noteKnobs`. */
  state: FocusKnobsState;
  lotsOn: boolean;
  onOpen: (row: FocusRow) => void;
}> = ({ state, lotsOn, onOpen }) => {
  const { knobs, sent, noteKnobs, rev } = state;
  const [sp, setSp] = useSearchParams();
  const [f, setF] = useState<FocusFilters>(() => filtersFromUrl(sp));
  const [page, setPage] = useState(() => Math.max(1, Math.floor(Number(sp.get('page'))) || 1));
  const [qText, setQText] = useState(f.q);
  const [mvText, setMvText] = useState(f.min_visits);
  const [data, setData] = useState<FocusAnswer | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [csvBusy, setCsvBusy] = useState(false);
  const [csvNote, setCsvNote] = useState('');
  const [brands, setBrands] = useState<ChipOption[]>([]);
  const [cats, setCats] = useState<ChipOption[]>([]);

  const change = (patch: Partial<FocusFilters>) => { setF((p) => ({ ...p, ...patch })); setPage(1); };

  // The typed boxes ask after a pause.
  useEffect(() => {
    if (f.q === qText && f.min_visits === mvText) return undefined;
    const t = setTimeout(() => { setF((p) => ({ ...p, q: qText, min_visits: mvText })); setPage(1); }, 400);
    return () => clearTimeout(t);
  }, [qText, mvText, f.q, f.min_visits]);

  // The address follows the filters (replace: Back leaves the page, not each chip); written only when it changed.
  useEffect(() => {
    const n = new URLSearchParams();
    const tab = sp.get('tab');
    if (tab) n.set('tab', tab);
    const put = (k: string, v: string) => { if (v) n.set(k, v); };
    put('group', f.group); put('brand_id', f.brand_id); put('category_id', f.category_id); put('stock', f.stock);
    put('sold', f.sold); put('seen', f.seen); put('q', f.q.trim()); put('min_visits', f.min_visits.trim());
    if (f.sort) { put('sort', f.sort); put('dir', f.dir); }
    if (page > 1) n.set('page', String(page));
    if (n.toString() !== sp.toString()) setSp(n, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [f, page]);

  // New thresholds (another window, saved numbers) start again at the first page, in the same render, so the list
  // is asked once.
  const knobKey = `${JSON.stringify(sent)}:${rev}`;
  const [seenKnobs, setSeenKnobs] = useState(knobKey);
  if (seenKnobs !== knobKey) { setSeenKnobs(knobKey); if (page !== 1) setPage(1); }

  // What the Brand and Category chips offer, once. A list that comes back empty removes its chip.
  useEffect(() => {
    brandsAPI.list({ active: true }).then((res: any) => {
      const rows: any[] = Array.isArray(res) ? res : (res?.data ?? []);
      setBrands(rows.map((b) => ({ value: String(b.id ?? b._id ?? ''), label: String(b.name ?? '') }))
        .filter((o) => o.value && o.label).sort(byLabel));
    }).catch(() => { /* no Brand chip */ });
    categoriesAPI.list().then((res: any) => {
      const rows: any[] = Array.isArray(res) ? res : (res?.data ?? []);
      const nameOf = new Map(rows.map((c) => [String(c.id ?? c._id ?? ''), String(c.name ?? '')]));
      setCats(rows.map((c) => {
        const parent = c.parent && typeof c.parent === 'object' ? (c.parent.name ?? nameOf.get(String(c.parent.id ?? c.parent._id ?? '')))
          : nameOf.get(String(c.parent ?? c.parent_id ?? ''));
        return { value: String(c.id ?? c._id ?? ''), label: String(c.name ?? ''), hint: parent || undefined };
      }).filter((o) => o.value && o.label).sort(byLabel));
    }).catch(() => { /* no Category chip */ });
  }, []);

  const params = useMemo(() => focusParams(sent, f, PAGE_SIZE, (page - 1) * PAGE_SIZE), [sent, f, page]);
  const key = `${JSON.stringify(params)}:${rev}`;
  const seq = useRef(0);
  useEffect(() => {
    const mine = ++seq.current;
    setLoading(true); setError('');
    readFocus(params)
      .then((a) => { if (mine === seq.current) { setData(a); noteKnobs(a.knobs); } })
      .catch((e) => { if (mine === seq.current) setError(errorText(e, 'Could not read Product focus.')); })
      .finally(() => { if (mine === seq.current) setLoading(false); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const counts = new Map((data?.groups ?? []).map((g) => [g.group, g]));
  const showLots = lotsOn || !!data?.lots;
  const groupsShown = FOCUS_GROUPS.filter((g) => g !== 'expiring' || showLots);
  const all = (data?.groups ?? []).reduce((n, g) => n + (Number(g.skus) || 0), 0);
  const groupChips = [
    { key: '', label: 'All', count: data ? all : undefined },
    ...groupsShown.map((g) => ({
      key: g, label: GROUP_INFO[g].label, tone: GROUP_INFO[g].tone, title: GROUP_INFO[g].help(knobs),
      count: data ? (counts.get(g)?.skus ?? 0) : undefined,
    })),
  ];

  const chipGroups: ChipGroup[] = [
    { key: 'brand', label: 'Brand', value: f.brand_id, onChange: (v: string) => change({ brand_id: v }), options: brands },
    { key: 'category', label: 'Category', value: f.category_id, onChange: (v: string) => change({ category_id: v }), options: cats },
    {
      key: 'stock', label: 'Stock', value: f.stock, onChange: (v: string) => change({ stock: v as FocusFilters['stock'] }),
      help: 'Running low uses your store\'s own low stock line.',
      options: [{ value: 'in', label: 'In stock' }, { value: 'low', label: 'Running low' }, { value: 'out', label: 'Out of stock' }],
    },
    {
      key: 'sold', label: 'Sold', value: f.sold, onChange: (v: string) => change({ sold: v as FocusFilters['sold'] }),
      options: [{ value: 'yes', label: 'Sold in these days' }, { value: 'no', label: 'Not sold in these days' }],
    },
    {
      key: 'seen', label: 'Visited', value: f.seen, onChange: (v: string) => change({ seen: v as FocusFilters['seen'] }),
      options: [{ value: 'yes', label: 'Visited in these days' }, { value: 'no', label: 'Not visited in these days' }],
    },
    {
      key: 'sort', label: 'Sort', value: f.sort,
      onChange: (v: string) => change({ sort: v as FocusSort | '', dir: firstDir(v as FocusSort | '') }),
      help: 'Without a sort, each group keeps the order that fits it.',
      options: FOCUS_SORTS.filter((s) => s !== 'expiring_units' || showLots).map((s) => ({ value: s, label: SORT_LABEL[s] })),
    },
  ];

  const clearAll = () => {
    setQText(''); setMvText('');
    setF((p) => ({ ...EMPTY_FILTERS, group: p.group })); setPage(1);
  };

  const onSort = (s: FocusSort) => {
    if (f.sort === s) change({ dir: f.dir === 'asc' ? 'desc' : 'asc' });
    else change({ sort: s, dir: firstDir(s) });
  };

  const exportCsv = async () => {
    setCsvBusy(true); setCsvNote('');
    try {
      const a = await readAllRows((limit, offset) => readFocus(focusParams(sent, f, limit, offset)), CSV_LIMIT);
      downloadCsv(csvName(`product-focus${f.group ? `-${f.group}` : ''}`), FOCUS_CSV, a.rows);
      if (a.cut) toast({ title: 'File cut at its limit', description: cutText(a.rows.length, a.total, 'products', CSV_LIMIT) });
    } catch (e) {
      setCsvNote(errorText(e, 'Could not build the file.'));
    } finally { setCsvBusy(false); }
  };

  const total = data?.total ?? 0;
  const groupInfo = f.group ? GROUP_INFO[f.group] : null;
  const emptyText = groupInfo ? `No product is in ${groupInfo.label} with these filters.` : 'No product matches these filters.';

  return (
    <div className="space-y-4" data-testid="focus-list">
      <div className="space-y-2">
        <ChipRow label="Focus group" chips={groupChips} value={f.group} onChange={(k) => change({ group: isFocusGroup(k) ? k : '' })} testId="focus-groups" />
        <div className="flex flex-wrap items-center gap-1 text-sm text-gray-600">
          {groupInfo ? groupInfo.help(knobs) : 'Every active product, in the first group that fits it.'}
          <InfoTip text="Each product is in one group: the first that fits, in the order of these chips. The counts follow every filter below." />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <SearchInput placeholder="Name or SKU" aria-label="Search by name or SKU" value={qText} maxLength={80}
          onChange={(e) => setQText(e.target.value)} className="w-full sm:w-64" data-testid="focus-search" />
        <TextInput type="number" inputMode="numeric" min={0} placeholder="Min visits" aria-label="At least this many visits"
          value={mvText} onChange={(e) => setMvText(e.target.value)} className="w-28" />
        <FilterChips groups={chipGroups} onClearAll={clearAll}>
          {f.sort && (
            <Btn variant="ghost" size="sm" onClick={() => change({ dir: f.dir === 'asc' ? 'desc' : 'asc' })}>{dirLabel(f.sort, f.dir)}</Btn>
          )}
        </FilterChips>
        <Btn variant="outline" size="sm" className="ml-auto" onClick={exportCsv} disabled={csvBusy || !data || total === 0}>
          {csvBusy ? 'Preparing file' : 'Download CSV'}
        </Btn>
      </div>
      {csvNote && <div className="text-xs text-amber-800">{csvNote}</div>}

      {error && <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}

      <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs text-gray-500">
        <span className="tabular-nums">{data ? `${count(total)} ${total === 1 ? 'product' : 'products'}` : ''}</span>
        <span>{data ? `${windowText(data.window, knobs.window_days)}.` : ''}{data?.window?.signals_ready ? ` ${signalsText(data.window)}` : ''}</span>
      </div>
      {data && !data.window?.signals_ready && (
        <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{signalsText(data.window)}</div>
      )}

      <div className="rounded-xl border border-gray-200 bg-white">
        <FocusTable rows={data?.rows ?? []} loading={loading} empty={emptyText}
          sort={f.sort} dir={f.dir} onSort={onSort} onOpen={onOpen} testId="focus-table" />
      </div>
      <Pagination page={page} pageSize={PAGE_SIZE} total={total} onPage={setPage} jump />
    </div>
  );
};

export default FocusList;
