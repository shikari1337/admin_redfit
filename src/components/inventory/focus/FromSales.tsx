import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Btn, Pagination, SectionCard, downloadCsv } from '@/components/erp';
import InfoTip from '@/components/common/InfoTip';
import { toast } from '@/hooks/use-toast';
import { useAuth } from '@/contexts/AuthContext';
import { useInventoryLock } from '@/hooks/useInventoryLock';
import StockDetailDrawer from '@/components/inventory/StockDetailDrawer';
import {
  CSV_LIMIT, EMPTY_FILTERS, GROUP_INFO, count, cutText, errorText, focusLink, focusParams, readAllRows, readFocus, signalsText,
  useFocusKnobs, windowText, type FocusAnswer, type FocusRow, type FocusSort, type SortDir,
} from '@/lib/inventoryFocus';
import { FocusTable, ChipRow } from './FocusTable';
import FocusDrawer from './FocusDrawer';
import { BUY_CSV, csvName } from './focusCsv';
import DraftFromSales, { useDraftPicks } from './DraftFromSales';
import { canDraftOrders } from './draftPicks';

/**
 * Reorder, From sales: what to buy from what sold, with no reorder point needed. The Product focus groups Reorder now
 * and Wanted, out of stock, with suggested units, and one CSV of both for the distributor. Asks the server only when
 * this view is chosen. RESTOCK-PO-1: ticked products become one draft purchase order per brand (DraftFromSales).
 */
const PAGE_SIZE = 50;
type BuyGroup = 'reorder' | 'wanted_out';

const FromSales: React.FC = () => {
  const { canAccess, hasPerm } = useAuth();
  const lotsOn = canAccess('batches');
  // Nothing is changed in this view, so nothing is sent: the server uses the store's saved thresholds and says which.
  const knobState = useFocusKnobs();
  const { knobs, sent, noteKnobs } = knobState;
  const lock = useInventoryLock();
  const fromErp = lock.locked && String(lock.state?.source ?? '').startsWith('erp:');
  const [group, setGroup] = useState<BuyGroup>('reorder');
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<FocusSort | ''>('');
  const [dir, setDir] = useState<SortDir>('desc');
  const [data, setData] = useState<FocusAnswer | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [csvBusy, setCsvBusy] = useState(false);
  const [csvNote, setCsvNote] = useState('');
  const [open, setOpen] = useState<FocusRow | null>(null);
  const [stockFor, setStockFor] = useState<string | null>(null);
  // RESTOCK-PO-1: the ticked products, kept across both groups and every page. Row ticks only for staff who may make
  // the draft orders (the button's own gate); everyone else sees the table as before.
  const picks = useDraftPicks();
  const canDraft = canDraftOrders(hasPerm, canAccess);

  const filters = { ...EMPTY_FILTERS, group, sort, dir };
  const key = JSON.stringify(focusParams(sent, filters, PAGE_SIZE, (page - 1) * PAGE_SIZE));
  const seq = useRef(0);
  useEffect(() => {
    const mine = ++seq.current;
    setLoading(true); setError('');
    readFocus(focusParams(sent, filters, PAGE_SIZE, (page - 1) * PAGE_SIZE))
      .then((a) => { if (mine === seq.current) { setData(a); noteKnobs(a.knobs); } })
      .catch((e) => { if (mine === seq.current) setError(errorText(e, 'Could not read what sold.')); })
      .finally(() => { if (mine === seq.current) setLoading(false); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const counts = new Map((data?.groups ?? []).map((g) => [g.group, g.skus]));
  const chips = (['reorder', 'wanted_out'] as const).map((g) => ({
    key: g, label: GROUP_INFO[g].label, tone: GROUP_INFO[g].tone, title: GROUP_INFO[g].help(knobs),
    count: data ? (counts.get(g) ?? 0) : undefined,
  }));

  const onSort = (s: FocusSort) => {
    if (sort === s) setDir(dir === 'asc' ? 'desc' : 'asc');
    else { setSort(s); setDir(s === 'name' || s === 'cover_days' ? 'asc' : 'desc'); }
    setPage(1);
  };

  /** Both groups in one file: what to order, product by product. */
  const exportCsv = async () => {
    setCsvBusy(true); setCsvNote('');
    try {
      // One group after the other, each in pages of 200.
      const pages = (g: BuyGroup) => readAllRows((limit, offset) =>
        readFocus(focusParams(sent, { ...EMPTY_FILTERS, group: g }, limit, offset)), CSV_LIMIT);
      const a = await pages('reorder');
      const b = await pages('wanted_out');
      downloadCsv(csvName('reorder-from-sales'), BUY_CSV, [...a.rows, ...b.rows]);
      if (a.cut || b.cut) {
        toast({
          title: 'File cut at its limit',
          description: cutText(a.rows.length + b.rows.length, a.total + b.total, 'products', CSV_LIMIT, 'each group'),
        });
      }
    } catch (e) {
      setCsvNote(errorText(e, 'Could not build the file.'));
    } finally { setCsvBusy(false); }
  };

  const total = data?.total ?? 0;

  return (
    <SectionCard
      title="From sales"
      description={<>
        What to buy from what sold, without reorder points. Suggested units buy {knobs.target_days === undefined ? 'the days of sales set in the thresholds' : `${count(knobs.target_days)} days of sales`}, less the stock you have.
        {fromErp ? ' Stock comes from your ERP every hour.' : ''}
      </>}
      action={(
        <div className="flex flex-wrap items-center gap-2">
          <Btn variant="ghost" size="sm" asChild><Link to={focusLink(group)}>Open in Product focus</Link></Btn>
          <Btn variant="success" size="sm" onClick={exportCsv} disabled={csvBusy || !data}>
            {csvBusy ? 'Preparing file' : 'Download for your distributor (CSV)'}
          </Btn>
        </div>
      )}
    >
      <div className="space-y-3" data-testid="reorder-from-sales">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <ChipRow label="What to buy" chips={chips} value={group} onChange={(k) => { setGroup(k as BuyGroup); setPage(1); }} />
          <span className="flex items-center gap-1 text-xs text-gray-500">
            {data ? windowText(data.window, knobs.window_days) : ''}
            <InfoTip text={`${GROUP_INFO[group].help(knobs)} The file holds both groups. Thresholds are set on Product focus.`} />
          </span>
        </div>
        {csvNote && <div className="text-xs text-amber-800">{csvNote}</div>}
        {error && <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
        {data && !data.window?.signals_ready && group === 'wanted_out' && (
          <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{signalsText(data.window)}</div>
        )}
        <DraftFromSales picks={picks} sent={sent} filters={filters} total={total} ready={!!data && !loading} />
        <div className="rounded-xl border border-gray-200 bg-white">
          <FocusTable rows={data?.rows ?? []} variant="buy" loading={loading}
            empty={group === 'reorder'
              ? (knobs.cover_days === undefined ? 'Nothing to reorder.' : `Nothing is out of stock or sells out within ${count(knobs.cover_days)} days.`)
              : 'No product shoppers asked for is out of stock.'}
            sort={sort} dir={dir} onSort={onSort} onOpen={setOpen} testId="reorder-from-sales-table" pick={canDraft ? picks : undefined} />
        </div>
        <Pagination page={page} pageSize={PAGE_SIZE} total={total} onPage={setPage} />
      </div>

      <FocusDrawer sku={open?.sku ?? null} row={open} state={knobState} lotsOn={lotsOn}
        onClose={() => setOpen(null)} onStock={(id) => { setOpen(null); setStockFor(id); }} />
      <StockDetailDrawer variationId={stockFor} onClose={() => setStockFor(null)} lockedWhy={lock.why} />
    </SectionCard>
  );
};

export default FromSales;
