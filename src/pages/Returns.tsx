import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import {
  RotateCcw, RefreshCw, Camera, Plus,
  AlertTriangle, ExternalLink, Loader2, Store,
} from 'lucide-react';
import { api } from '../services/api';
import { payload } from '@/lib/unwrap';
import { useAuth } from '../contexts/AuthContext';
import { inrMinor, Chip } from '../components/erp';
import { formatDate } from '../utils/date';
import ReturnDetailPanel from '../components/returns/ReturnDetailPanel';
import RaiseReturnModal from '../components/returns/RaiseReturnModal';
import { MARKETPLACE_REFUND, RESOLUTION_META, STATUS_LABEL, STATUS_TONE, refundedByMarketplace } from '../components/returns/returnWords';
import { FilterChip, SearchBox } from '../components/sales/ListChrome';
import { ExportMenu, type CsvColumn } from '@/components/erp';

/**
 * THE RETURNS DESK.
 *
 * The page this replaces listed a status and dumped the `items` JSONB through
 * `JSON.stringify`. It showed no line items, no photos, no exception flags, and
 * had no way to book goods in or decide their condition — so the whole physical
 * half of migration 154 had no screen at all, and the money half (credit note /
 * refund / replacement, migration 167) did not exist yet.
 *
 * The queue is ordered by what needs a human: a return waiting on a decision,
 * then goods waiting to be booked in, then units sitting in quarantine, then
 * money that has not been settled.
 */

const TABS = [
  { key: 'all',       label: 'All' },
  { key: 'pending',   label: 'Needs a decision' },
  { key: 'approved',  label: 'Awaiting the parcel' },
  { key: 'received',  label: 'Goods in' },
  { key: 'completed', label: 'Completed' },
  { key: 'rejected',  label: 'Rejected' },
  { key: 'cancelled', label: 'Withdrawn' },
] as const;

/** The returns board as a file — the columns this page already shows. */
const RETURN_CSV_COLUMNS: CsvColumn<any>[] = [
  { key: 'return_number', label: 'Return' },
  { key: 'order_number', label: 'Order' },
  { key: 'customer_name', label: 'Customer' },
  { key: 'reason', label: 'Reason' },
  { key: 'resolution', label: 'Outcome' },
  { key: 'status', label: 'Status' },
  { key: 'total_value', label: 'Value' },
  { key: 'created_at', label: 'Raised' },
];

const PAGE_SIZE = 50;

/**
 * A day the address names as the list's `from` or `to` take it (YYYY-MM-DD, the store day a return was raised,
 * commerce api/returns ListQuery); anything else is no day (ORDERS-PANEL-2).
 */
const dayIn = (params: URLSearchParams, name: 'from' | 'to'): string => {
  const v = params.get(name);
  return v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '';
};

const DAY_INPUT = 'h-8 rounded-md border border-input bg-surface px-2 text-xs text-ink focus:outline-none focus:ring-2 focus:ring-ring';

const Returns: React.FC = () => {
  const { hasPerm } = useAuth();
  const canManage = hasPerm('returns.manage');
  const canAdjustStock = hasPerm('inventory.adjust');
  const canManageStock = hasPerm('inventory.manage');
  const canSettle = canManage && hasPerm('orders.manage');
  const canShip = hasPerm('shipments.manage');

  // The address: `?open=<id>` (one return, below), and `?from=YYYY-MM-DD&to=YYYY-MM-DD`, the days raised (the
  // orders strip's Returns figure links here with its days).
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const [rows, setRows] = useState<any[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [tab, setTab] = useState<string>('all');
  const [search, setSearch] = useState('');
  // What the list is filtered by: the typed text after a short pause, not every keystroke.
  const [searchNow, setSearchNow] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setSearchNow(search), 350);
    return () => clearTimeout(t);
  }, [search]);
  const [resolution, setResolution] = useState('all');
  // The days raised, read from the address on every arrival and written back on every change.
  const [from, setFrom] = useState(() => dayIn(searchParams, 'from'));
  const [to, setTo] = useState(() => dayIn(searchParams, 'to'));
  useEffect(() => {
    // Every arrival (a figure's link, the menu, Back) gives the list exactly the address's days, a missing one
    // cleared. The page's own writes (showDays) say what the list already shows, so for them this changes nothing.
    setFrom(dayIn(searchParams, 'from')); setTo(dayIn(searchParams, 'to'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.key]);
  /** Change the days shown and keep them in the address (replace), so Back and a reload give the same list. */
  const showDays = (d: { from?: string; to?: string }) => {
    if (d.from !== undefined) setFrom(d.from);
    if (d.to !== undefined) setTo(d.to);
    const next = new URLSearchParams(searchParams);
    for (const [k, v] of Object.entries(d)) {
      if (v === undefined) continue;
      if (v) next.set(k, v); else next.delete(k);
    }
    setSearchParams(next, { replace: true });
  };
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [meta, setMeta] = useState<any>(null);
  const [selected, setSelected] = useState<any>(null);
  const [raising, setRaising] = useState(false);

  useEffect(() => {
    api.get('/returns/meta').then((r) => setMeta(payload<any>(r))).catch(() => setMeta(null));
  }, []);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const params: Record<string, any> = { limit: PAGE_SIZE, offset: page * PAGE_SIZE };
      if (tab !== 'all') params.status = tab;
      if (resolution !== 'all') params.resolution = resolution;
      if (searchNow.trim()) params.search = searchNow.trim();
      if (from) params.from = from;
      if (to) params.to = to;
      const res = await api.get('/returns', { params });
      const data = payload<any[]>(res) ?? [];
      setRows(Array.isArray(data) ? data : []);
      // `total` and `counts` ride the envelope as non-enumerable siblings —
      // the admin interceptor preserves them only for ARRAY payloads.
      setTotal(Number((data as any)?.total ?? (res as any)?.data?.total ?? data.length));
      setCounts(((data as any)?.counts ?? {}) as Record<string, number>);
    } catch (e: any) {
      setError(e?.response?.data?.message || 'Could not load returns.');
      setRows([]);
    } finally { setLoading(false); }
  }, [tab, page, searchNow, resolution, from, to]);

  // A tab, search, resolution or days change goes back to the first page and asks ONCE. It used to ask
  // twice from the second page on: the new filter with the old page, then the first page.
  const filterKey = `${tab}|${searchNow}|${resolution}|${from}|${to}`;
  const lastFilterKey = useRef(filterKey);
  useEffect(() => {
    if (lastFilterKey.current !== filterKey) {
      lastFilterKey.current = filterKey;
      if (page !== 0) { setPage(0); return; } // the page change runs this again
    }
    load();
  }, [load]); // eslint-disable-line react-hooks/exhaustive-deps

  const openRow = async (row: any) => {
    try { setSelected(payload<any>(await api.get(`/returns/${row.id}`))); }
    catch { setSelected(row); }
  };

  // `/returns?open=<id>`: the order page's returns link straight to one return (RET-PICKUP-2 §3).
  const openId = searchParams.get('open');
  useEffect(() => {
    if (!openId) return;
    openRow({ id: openId });
    const next = new URLSearchParams(searchParams);
    next.delete('open');
    setSearchParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openId]);

  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  // What needs a person, from the live counts: a decision, then goods in waiting to be finished.
  const toDecide = Number(counts.pending ?? 0);
  const goodsIn = Number(counts.received ?? 0);

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold">Returns</h1>
          <p className="text-muted-foreground mt-1 text-sm">
            What is coming back, what condition it arrived in, and what the customer gets:
            a refund, a replacement, or store credit.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={load} disabled={loading}
                  className="px-3 py-2 text-sm rounded-md border border-border hover:bg-muted inline-flex items-center gap-2 disabled:opacity-50">
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            <span className="hidden sm:inline">Refresh</span>
          </button>
          {canManage && (
            <button onClick={() => setRaising(true)}
                    className="px-3 py-2 text-sm rounded-md bg-primary text-primary-foreground font-medium hover:bg-primary/90 inline-flex items-center gap-2">
              <Plus className="h-4 w-4" /> Raise a return
            </button>
          )}
        </div>
      </div>

      {(toDecide > 0 || goodsIn > 0) && (
        <div className="flex flex-wrap items-center gap-2 text-sm rounded-lg border border-border bg-muted/40 px-3 py-2">
          <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
          <span className="text-muted-foreground">To act on:</span>
          {toDecide > 0 && (
            <button onClick={() => setTab('pending')} className="font-medium text-primary hover:underline">
              {toDecide} need{toDecide === 1 ? 's' : ''} a decision
            </button>
          )}
          {toDecide > 0 && goodsIn > 0 && <span className="text-muted-foreground">and</span>}
          {goodsIn > 0 && (
            <button onClick={() => setTab('received')} className="font-medium text-primary hover:underline">
              {goodsIn} with goods in to check and settle
            </button>
          )}
        </div>
      )}

      {/* Tabs with live counts */}
      <div className="flex gap-1 border-b border-border overflow-x-auto">
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`px-4 py-2 text-sm font-medium border-b-2 whitespace-nowrap transition-colors ${
              tab === t.key ? 'border-primary text-primary'
                            : 'border-transparent text-muted-foreground hover:text-foreground'}`}
          >
            {t.label}
            {counts[t.key === 'all' ? 'all' : t.key] !== undefined && (
              <span className="ml-1.5 text-xs text-muted-foreground">
                ({counts[t.key === 'all' ? 'all' : t.key] ?? 0})
              </span>
            )}
          </button>
        ))}
      </div>

      {/* Toolbar — search, the outcome as chips, and the view as a file */}
      <div className="flex flex-wrap items-center gap-3">
        <SearchBox value={search} onChange={setSearch}
          placeholder="Return number, order, customer or SKU" label="Search returns"
          className="w-full max-w-sm" />
        <div className="flex flex-wrap items-center gap-1.5">
          <FilterChip on={resolution === 'all'} onClick={() => setResolution('all')}>Any outcome</FilterChip>
          <FilterChip on={resolution === 'refund'} onClick={() => setResolution(resolution === 'refund' ? 'all' : 'refund')}>Refund</FilterChip>
          <FilterChip on={resolution === 'replacement'} onClick={() => setResolution(resolution === 'replacement' ? 'all' : 'replacement')}>Replacement</FilterChip>
          <FilterChip on={resolution === 'store_credit'} onClick={() => setResolution(resolution === 'store_credit' ? 'all' : 'store_credit')}>Store credit</FilterChip>
          <FilterChip on={resolution === 'undecided'} tone="warn" onClick={() => setResolution(resolution === 'undecided' ? 'all' : 'undecided')}>Not decided</FilterChip>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-ink-soft">
          <FilterChip on={!from && !to} onClick={() => showDays({ from: '', to: '' })}>Any day</FilterChip>
          <span>Raised</span>
          <input type="date" aria-label="Raised on or after" value={from} max={to || undefined}
            onChange={(e) => showDays({ from: e.target.value })} className={DAY_INPUT} />
          <span>to</span>
          <input type="date" aria-label="Raised on or before" value={to} min={from || undefined}
            onChange={(e) => showDays({ to: e.target.value })} className={DAY_INPUT} />
        </div>
        <span className="ml-auto flex items-center gap-2">
          <span className="text-sm tabular-nums text-ink-soft">{total} return{total === 1 ? '' : 's'}</span>
          <ExportMenu filename="returns" columns={RETURN_CSV_COLUMNS} rows={rows} canExport />
        </span>
      </div>

      {error && (
        <p className="text-sm text-destructive bg-destructive/10 border border-destructive/30 rounded-md px-3 py-2">
          {error}
        </p>
      )}

      {/* Table */}
      <div className="rounded-lg border border-border overflow-hidden bg-background">
        <div className="w-0 min-w-full overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/60 text-xs text-muted-foreground">
              <tr>
                <th className="text-left font-medium px-4 py-3">Return</th>
                <th className="text-left font-medium px-4 py-3">Order</th>
                <th className="text-left font-medium px-4 py-3">Customer</th>
                <th className="text-left font-medium px-4 py-3">Reason</th>
                <th className="text-left font-medium px-4 py-3">Outcome</th>
                <th className="text-left font-medium px-4 py-3">Status</th>
                <th className="text-right font-medium px-4 py-3">Value</th>
                <th className="text-left font-medium px-4 py-3">Raised</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {loading ? (
                <tr><td colSpan={8} className="h-40 text-center">
                  <Loader2 className="h-6 w-6 animate-spin inline text-muted-foreground" />
                </td></tr>
              ) : rows.length === 0 ? (
                <tr><td colSpan={8} className="h-40 text-center text-muted-foreground">
                  <RotateCcw className="h-8 w-8 mx-auto mb-2 opacity-40" />
                  <p className="font-medium">Nothing here</p>
                  <p className="text-xs mt-1">
                    {from || to
                      ? 'No returns raised in these days.'
                      : tab === 'all'
                      ? 'No return requests yet. Customers raise these from their order page.'
                      : `No returns in "${TABS.find((t) => t.key === tab)?.label}".`}
                  </p>
                </td></tr>
              ) : rows.map((r) => {
                const res = RESOLUTION_META[r.resolution] ?? RESOLUTION_META.undecided;
                const ResIcon = res.icon;
                const photoCount = (r.photos?.length ?? 0);
                return (
                  <tr key={r.id}
                      onClick={() => openRow(r)}
                      className="hover:bg-muted/50 cursor-pointer transition-colors">
                    <td className="px-4 py-3">
                      <span className="font-mono font-medium">
                        {r.return_number ?? r.id?.slice(0, 8)}
                      </span>
                      <div className="flex gap-1 mt-1 items-center">
                        {r.is_exception && (
                          <span title={r.exception_reason}>
                            <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                          </span>
                        )}
                        {photoCount > 0 && (
                          <span className="inline-flex items-center gap-0.5 text-xs text-muted-foreground">
                            <Camera className="h-3.5 w-3.5" />{photoCount}
                          </span>
                        )}
                        {r.line_count != null && (
                          <span className="text-xs text-muted-foreground">
                            {r.line_count} item{r.line_count !== 1 ? 's' : ''}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      {r.order_number ? (
                        <Link to={`/orders/${r.order_uuid ?? r.order_number}`}
                              onClick={(e) => e.stopPropagation()}
                              className="text-primary hover:underline font-mono text-xs inline-flex items-center gap-1">
                          {r.order_number}<ExternalLink className="h-3 w-3" />
                        </Link>
                      ) : <span className="text-muted-foreground text-xs">—</span>}
                    </td>
                    <td className="px-4 py-3">
                      <div className="text-sm">{r.customer_name || '—'}</div>
                      <div className="text-xs text-muted-foreground truncate max-w-[180px]">
                        {r.customer_email || ''}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-sm text-muted-foreground max-w-[180px] truncate"
                        title={r.reason ?? ''}>
                      {meta?.returnReasons?.find((x: any) => x.code === r.reason_code)?.label
                        ?? r.reason ?? '—'}
                    </td>
                    <td className="px-4 py-3">
                      {refundedByMarketplace(r) ? (
                        <span title="The marketplace refunds its buyer; nothing is paid from here.">
                          <Chip tone="blue">
                            <Store className="h-3 w-3 mr-1 inline" />{MARKETPLACE_REFUND}
                          </Chip>
                        </span>
                      ) : (
                        <Chip tone={res.tone}>
                          <ResIcon className="h-3 w-3 mr-1 inline" />{res.label}
                        </Chip>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <Chip tone={STATUS_TONE[r.status] ?? 'neutral'}>
                        {STATUS_LABEL[r.status] ?? r.status}
                      </Chip>
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-sm font-medium">
                      {r.eligible_amount_minor != null ? inrMinor(Number(r.eligible_amount_minor)) : '—'}
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground whitespace-nowrap">
                      {r.created_at ? formatDate(r.created_at, 'dd MMM yyyy') : '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {total > PAGE_SIZE && (
          <div className="flex items-center justify-between px-4 py-3 border-t border-border text-sm">
            <span className="text-muted-foreground">
              Showing {page * PAGE_SIZE + 1} to {Math.min((page + 1) * PAGE_SIZE, total)} of {total}
            </span>
            <div className="flex gap-2">
              <button disabled={page === 0} onClick={() => setPage((p) => p - 1)}
                      className="px-3 py-1.5 rounded-md border border-border disabled:opacity-40 hover:bg-muted">
                Previous
              </button>
              <span className="px-2 py-1.5 text-muted-foreground">Page {page + 1} of {pages}</span>
              <button disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)}
                      className="px-3 py-1.5 rounded-md border border-border disabled:opacity-40 hover:bg-muted">
                Next
              </button>
            </div>
          </div>
        )}
      </div>

      {selected && (
        <ReturnDetailPanel
          doc={selected}
          meta={meta}
          canManage={canManage}
          canAdjustStock={canAdjustStock}
          canManageStock={canManageStock}
          canSettle={canSettle}
          hasShipPerm={canShip}
          onClose={() => { setSelected(null); load(); }}
          onChanged={(d) => { setSelected(d); load(); }}
        />
      )}

      {raising && (
        <RaiseReturnModal
          meta={meta}
          onClose={() => setRaising(false)}
          onRaised={(d) => {
            setRaising(false);
            load();
            if (d && typeof d === 'object' && d.id) openRow(d);
          }}
        />
      )}
    </div>
  );
};

export default Returns;
