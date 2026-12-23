import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Btn, Pagination, SearchInput, TextInput, THead, Th, TBody, Tr, Td, EmptyRow, StatusChip, TableSkeleton, downloadCsv } from '@/components/erp';
import InfoTip from '@/components/common/InfoTip';
import { toast } from '@/hooks/use-toast';
import {
  SEARCH_CSV_LIMIT, SEARCH_GROUPS, SEARCH_GROUP_INFO, cutText, readAllRows,
  count, errorText, isSearchGroup, pctText, readSearchDemand, searchParams, signalsText, windowText,
  type FocusKnobsState, type SearchDemandAnswer, type SearchDemandRow, type SearchFilters,
} from '@/lib/inventoryFocus';
import { ChipRow } from './FocusTable';
import { SEARCH_CSV, csvName } from './focusCsv';

/**
 * Product focus, the search tab: what shoppers search for, how often they were shown nothing, and how often they
 * opened a result. Asks the server only while this tab is on screen. A product under a search opens its drawer.
 */
const PAGE_SIZE = 50;

const SearchDemand: React.FC<{
  /** The page's thresholds: reads send `sent` only, words use `knobs`, answers go back through `noteKnobs`. */
  state: FocusKnobsState;
  onOpenSku: (sku: string) => void;
}> = ({ state, onOpenSku }) => {
  const { knobs, sent, noteKnobs, rev } = state;
  const [sp, setSp] = useSearchParams();
  const [f, setF] = useState<SearchFilters>(() => {
    const g = sp.get('group');
    return { group: isSearchGroup(g) ? g : '', q: (sp.get('q') ?? '').slice(0, 80), min_visits: sp.get('min_visits') ?? '2' };
  });
  const [page, setPage] = useState(1);
  const [qText, setQText] = useState(f.q);
  const [mvText, setMvText] = useState(f.min_visits);
  const [data, setData] = useState<SearchDemandAnswer | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [csvBusy, setCsvBusy] = useState(false);
  const [csvNote, setCsvNote] = useState('');

  useEffect(() => {
    if (f.q === qText && f.min_visits === mvText) return undefined;
    const t = setTimeout(() => { setF((p) => ({ ...p, q: qText, min_visits: mvText })); setPage(1); }, 400);
    return () => clearTimeout(t);
  }, [qText, mvText, f.q, f.min_visits]);

  // The address follows the filters, written only when it changed.
  useEffect(() => {
    const n = new URLSearchParams();
    n.set('tab', sp.get('tab') ?? 'search');
    if (f.group) n.set('group', f.group);
    if (f.q.trim()) n.set('q', f.q.trim());
    // An empty box is kept as `min_visits=` (every word), so a reload does not put the starting 2 back.
    if (f.min_visits.trim() !== '2') n.set('min_visits', f.min_visits.trim());
    if (n.toString() !== sp.toString()) setSp(n, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [f]);

  // New thresholds of this tab (days counted, rarely opened share) start again at the first page, in the same
  // render, so the list is asked once.
  const knobKey = `${sent.window_days ?? ''}:${sent.open_below_pct ?? ''}:${rev}`;
  const [seenKnobs, setSeenKnobs] = useState(knobKey);
  if (seenKnobs !== knobKey) { setSeenKnobs(knobKey); if (page !== 1) setPage(1); }

  const params = useMemo(() => searchParams(sent, f, PAGE_SIZE, (page - 1) * PAGE_SIZE), [sent, f, page]);
  const key = `${JSON.stringify(params)}:${rev}`;
  const seq = useRef(0);
  useEffect(() => {
    const mine = ++seq.current;
    setLoading(true); setError('');
    readSearchDemand(params)
      .then((a) => { if (mine === seq.current) { setData(a); noteKnobs(a.knobs); } })
      .catch((e) => { if (mine === seq.current) setError(errorText(e, 'Could not read search demand.')); })
      .finally(() => { if (mine === seq.current) setLoading(false); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const counts = new Map((data?.groups ?? []).map((g) => [g.group, g]));
  const all = (data?.groups ?? []).reduce((n, g) => n + (Number(g.queries) || 0), 0);
  const chips = [
    { key: '', label: 'All', count: data ? all : undefined },
    ...SEARCH_GROUPS.map((g) => ({
      key: g, label: SEARCH_GROUP_INFO[g].label, tone: SEARCH_GROUP_INFO[g].tone, title: SEARCH_GROUP_INFO[g].help(knobs),
      count: data ? (counts.get(g)?.queries ?? 0) : undefined,
    })),
  ];

  const exportCsv = async () => {
    setCsvBusy(true); setCsvNote('');
    try {
      const a = await readAllRows((limit, offset) => readSearchDemand(searchParams(sent, f, limit, offset)), SEARCH_CSV_LIMIT);
      downloadCsv(csvName(`search-demand${f.group ? `-${f.group}` : ''}`), SEARCH_CSV, a.rows);
      if (a.cut) toast({ title: 'File cut at its limit', description: cutText(a.rows.length, a.total, 'search words', SEARCH_CSV_LIMIT) });
    } catch (e) {
      setCsvNote(errorText(e, 'Could not build the file.'));
    } finally { setCsvBusy(false); }
  };

  const t = data?.totals;
  const total = data?.total ?? 0;
  const rows: SearchDemandRow[] = data?.rows ?? [];
  const groupInfo = f.group ? SEARCH_GROUP_INFO[f.group] : null;

  const products = (r: SearchDemandRow) => (r.products.length === 0
    ? <span className="text-xs text-gray-400">None opened</span>
    : (
      <div className="flex flex-wrap gap-1.5">
        {r.products.map((p) => (
          <button key={p.sku} type="button" onClick={() => onOpenSku(p.sku)} title={`${p.name}, SKU ${p.sku}`}
            className="inline-flex max-w-[14rem] items-center gap-1 rounded-md border border-gray-200 bg-white px-2 py-0.5 text-xs text-gray-700 hover:border-gray-300">
            <span className="truncate">{p.name}</span>
            <span className="shrink-0 tabular-nums text-gray-400">{count(p.visits)}</span>
            {p.stock <= 0 && <span className="shrink-0 font-medium text-red-700">out of stock</span>}
          </button>
        ))}
      </div>
    ));

  return (
    <div className="space-y-4" data-testid="focus-search-demand">
      <div className="space-y-2">
        <ChipRow label="Search group" chips={chips} value={f.group} onChange={(k) => { setF((p) => ({ ...p, group: isSearchGroup(k) ? k : '' })); setPage(1); }} />
        <div className="flex flex-wrap items-center gap-1 text-sm text-gray-600">
          {groupInfo ? groupInfo.help(knobs) : 'What shoppers searched for, and whether they found and opened a product.'}
          <InfoTip text="A search counts once per visit. Typing on the way to a longer search in the same visit is not counted. A result is opened when the visit opens a product it showed within 30 minutes." />
        </div>
      </div>

      {t && (
        <div className="text-sm tabular-nums text-gray-700">
          {count(t.queries)} search words, searched in {count(t.visits)} visits. {count(t.zero_visits)} were shown nothing,
          {' '}{count(t.opened_visits)} opened a result.
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <SearchInput placeholder="Search words" aria-label="Find search words" value={qText} maxLength={80}
          onChange={(e) => setQText(e.target.value)} className="w-full sm:w-64" />
        <label className="flex items-center gap-2 text-xs text-gray-600">
          At least
          <TextInput type="number" inputMode="numeric" min={0} value={mvText} onChange={(e) => setMvText(e.target.value)}
            className="w-20" aria-label="At least this many visits" />
          visits
        </label>
        <Btn variant="outline" size="sm" className="ml-auto" onClick={exportCsv} disabled={csvBusy || !data || total === 0}>
          {csvBusy ? 'Preparing file' : 'Download CSV'}
        </Btn>
      </div>
      {csvNote && <div className="text-xs text-amber-800">{csvNote}</div>}
      {error && <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}

      <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs text-gray-500">
        <span className="tabular-nums">{data ? `${count(total)} search ${total === 1 ? 'word' : 'words'}` : ''}</span>
        <span>{data ? `${windowText(data.window, knobs.window_days)}.` : ''}{data?.window?.signals_ready ? ` ${signalsText(data.window)}` : ''}</span>
      </div>
      {data && !data.window?.signals_ready && (
        <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{signalsText(data.window)}</div>
      )}

      <div className="rounded-xl border border-gray-200 bg-white">
        <div className="hidden overflow-x-auto md:block">
          <table className="w-full text-sm">
            <THead sticky={false}>
              <Th>Search words</Th>
              <Th>Group</Th>
              <Th num>Visits</Th>
              <Th num>Shown nothing</Th>
              <Th num>Opened a result</Th>
              <Th>Products opened <InfoTip text="The products opened most for these words, with how many visits opened each." className="ml-1" /></Th>
            </THead>
            {loading && rows.length === 0 ? <TableSkeleton rows={8} cols={6} /> : (
              <TBody className={loading ? 'opacity-60' : undefined}>
                {rows.length === 0 && <EmptyRow colSpan={6}>No search words match.</EmptyRow>}
                {rows.map((r) => (
                  <Tr key={r.query}>
                    <Td className="max-w-[16rem]"><div className="truncate font-medium text-gray-900" title={r.query}>{r.query}</div></Td>
                    <Td><StatusChip status={r.group} tone={SEARCH_GROUP_INFO[r.group]?.tone} label={SEARCH_GROUP_INFO[r.group]?.label ?? r.group} className="whitespace-nowrap" /></Td>
                    <Td num>{count(r.visits)}</Td>
                    <Td num className={r.zero_visits > 0 ? 'text-red-700' : undefined}>{count(r.zero_visits)}</Td>
                    <Td num>{count(r.opened_visits)}<div className="text-xs text-gray-500">{pctText(r.open_rate)}</div></Td>
                    <Td className="max-w-[28rem]">{products(r)}</Td>
                  </Tr>
                ))}
              </TBody>
            )}
          </table>
        </div>
        <ul className={`divide-y divide-gray-100 md:hidden ${loading ? 'opacity-60' : ''}`}>
          {rows.length === 0 && <li className="px-4 py-8 text-center text-sm text-gray-500">{loading ? 'Loading' : 'No search words match.'}</li>}
          {rows.map((r) => (
            <li key={r.query} className="space-y-1.5 px-4 py-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 break-words font-medium text-gray-900">{r.query}</div>
                <StatusChip status={r.group} tone={SEARCH_GROUP_INFO[r.group]?.tone} label={SEARCH_GROUP_INFO[r.group]?.label ?? r.group} className="shrink-0 whitespace-nowrap" />
              </div>
              <div className="text-xs tabular-nums text-gray-600">
                {count(r.visits)} visits, {count(r.zero_visits)} shown nothing, {count(r.opened_visits)} opened{pctText(r.open_rate) ? ` (${pctText(r.open_rate)})` : ''}
              </div>
              {products(r)}
            </li>
          ))}
        </ul>
      </div>
      <Pagination page={page} pageSize={PAGE_SIZE} total={total} onPage={setPage} />
    </div>
  );
};

export default SearchDemand;
