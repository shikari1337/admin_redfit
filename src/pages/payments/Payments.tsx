/**
 * PAYMENTS — every online payment that reached the store's own gateway account, from any Growcord product,
 * with what the gateway kept (fee incl. GST, the GST part), what reached the bank (net), under which
 * settlement/UTR, and anything wrong (PAY-0 §2, §5; lane ADMIN-PAY-1).
 *
 * Filters live in the URL, so "12 not paid out" on Payment analytics opens exactly that list, and `?id=`
 * opens one payment's drawer (the order page links here). Pages by cursor ("Show more").
 *
 * Above the list, the dates' money in (ADMIN-BUILD-1 L8 PAYMENTS-1, PLAN 3.1): collected online, gateway fees and
 * refunds from the insights payments panel, each against the previous period of the same length; COD still to come
 * from the two places that own it (the orders panel's COD outstanding, Ship's COD summary); and what customers paid
 * by method. Each figure opens the rows behind it, here or on COD payouts; a figure no list can open says why.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ClipboardList, CreditCard, Landmark, LineChart, Loader2, Truck } from 'lucide-react';
import { INTENTS_LINK } from './intentsData';
import {
  Page, PageHeader, Btn, FilterBar, Field, SearchInput, FilterChips, ExportMenu, DrillLink, CARD, type ChipGroup,
} from '@/components/erp';
import InfoTip from '@/components/common/InfoTip';
import { AreaFigures, useAreaPanel, type AreaFigure } from '@/components/panelAnalytics/AreaFigures';
import { usePanelStats } from '@/components/panelAnalytics/usePanelStats';
import { SplitBar, type SplitRow } from '@/components/panelAnalytics/Kit';
import {
  AREA_ORDERS_LIST, areaFigureOf, areaGroupOf, areaLink, areaListAt, areaTile, storeMoneyOf, type AreaPanelAnswer,
  type AreaPanelFigure, type AreaTile,
} from '@/components/panelAnalytics/areaPanel';
import { paymentColor } from '@/components/dashboard/shared';
import { addDays, daysBetween } from '@/components/dashboard/periods';
import { useAuth } from '@/contexts/AuthContext';
import { fmtRupees } from '@/lib/money';
import { minorToMajor } from '@/lib/v2/money';
import { todayIso } from '@/utils/date';
import {
  LINK, METHOD_LABEL, RECON_LABEL, SOURCE_LABEL, STATUS_LABEL, codPayoutsAPI, failureOf, feePct, label, money,
  storePaymentsAPI, type CodSummary, type LoadFailure, type Summary, type Transaction,
} from './data';
import {
  DEFAULT_FROM, DEFAULT_TO, FailureNotice, NoPayments, RangeFields, TXN_CSV, TxnDrawer, TxnTable,
  useDrawerParam, useUrlFilters,
} from './common';

const KEYS = ['from', 'to', 'status', 'recon_status', 'method', 'source', 'q'] as const;
const PAGE = 50;
/** The ledger summary covers at most this many days after `from` (payments api/store.rs `period`). */
const SUMMARY_DAYS = 366;

const opts = (m: Record<string, string>) => Object.entries(m).map(([value, l]) => ({ value, label: l }));
const count = (n: number) => n.toLocaleString('en-IN');
const plural = (n: number, one: string, many: string) => `${count(n)} ${n === 1 ? one : many}`;

/* Reads for the figures. */

/**
 * The ledger's own summary of the dates (the list's route and permission), one row per day or per method. `data` is
 * the last answer, kept while the next one is read; `fresh` says it answers these dates (an old answer never draws
 * under new figures).
 */
function useLedgerSummary(from: string, to: string, group: 'day' | 'method', enabled: boolean) {
  const key = `${from}|${to}|${group}`;
  const [st, setSt] = useState<{ key: string; data: Summary | null }>({ key: '', data: null });
  useEffect(() => {
    if (!enabled) { setSt({ key: '', data: null }); return undefined; }
    let live = true;
    storePaymentsAPI.summary({ from, to, group })
      .then((r) => { if (live) setSt({ key, data: r }); })
      .catch(() => { if (live) setSt({ key, data: null }); });
    return () => { live = false; };
  }, [key, from, to, group, enabled]);
  return { data: enabled ? st.data : null, fresh: enabled && st.key === key };
}

/** Ship's COD summary of the dates (orders by their delivery day), as COD payouts reads it. */
function useCodSummary(from: string, to: string, enabled: boolean) {
  const [st, setSt] = useState<{ data: CodSummary | null; fail: LoadFailure | null; loading: boolean }>(
    { data: null, fail: null, loading: false });
  useEffect(() => {
    if (!enabled) { setSt({ data: null, fail: null, loading: false }); return undefined; }
    let live = true;
    setSt({ data: null, fail: null, loading: true });
    codPayoutsAPI.summary({ from, to })
      .then((data) => { if (live) setSt({ data, fail: null, loading: false }); })
      .catch((e) => { if (live) setSt({ data: null, fail: failureOf(e, 'the COD summary could not be read'), loading: false }); });
    return () => { live = false; };
  }, [from, to, enabled]);
  return st;
}

/* The dates' money in. */

/** A tile with its name and an (i); the link's spoken name follows the name. */
const tipped = (t: AreaTile, name: string, tip: string): AreaFigure => ({
  ...t, label: <>{name} <InfoTip text={tip} /></>, linkLabel: t.to ? `${name}: open the list` : undefined,
});

/**
 * The figures of the page's own dates, the same days the list below holds: the last 30 days unless the address says
 * otherwise, and an empty from or to is no limit there and here (all time). Money is the server's; the screen works
 * out only the fee share, the shares by method and each change.
 */
const MoneyIn: React.FC<{ from: string; to: string }> = ({ from, to }) => {
  const { hasPerm, canAccess } = useAuth();
  const range = useMemo(() => ({ ...(from ? { from } : {}), ...(to ? { to } : {}) }), [from, to]);
  const dated = !!from && !!to;
  const inDays = dated ? ' in these days' : '';
  // The ledger summary and Ship's COD summary each take both days and at most a year.
  const span = dated ? daysBetween(from, to) : -1;
  const inSummary = span >= 0 && span <= SUMMARY_DAYS;

  const panel = useAreaPanel<AreaPanelAnswer>('payments', range);
  const orders = usePanelStats<any>('orders', range);
  const cod = useCodSummary(from, to, inSummary && hasPerm('shipments.read') && canAccess('shipping'));
  const daySummary = useLedgerSummary(from, to, 'day', inSummary);
  const days = daySummary.fresh ? daySummary.data : null;

  // The trend under collected and fees: the ledger's own day sums (failed payments left out, store days, the
  // panel's rule), every day of the range, only while the dates hold one currency (the figure is the store's).
  const trend = useMemo(() => {
    if (!days || days.currencies.length > 1) return null;
    const by = new Map(days.rows.map((r) => [r.key, r]));
    const list: string[] = [];
    for (let d = from; d <= to && list.length <= SUMMARY_DAYS; d = addDays(d, 1)) list.push(d);
    return {
      paid: list.map((d) => by.get(d)?.gross_minor ?? 0),
      fee: list.map((d) => by.get(d)?.fee_minor ?? 0),
      feeUnknown: days.totals?.fee_unknown_count ?? 0,
    };
  }, [days, from, to]);

  const now = panel.now;
  const failed = areaGroupOf(now, 'by_status')?.figures.find((x) => x.key === 'failed')?.count ?? 0;
  const failedNote = ` The list also shows the ${plural(failed, 'payment', 'payments')} that failed${inDays}, which this figure leaves out.`;

  const paidFig = areaFigureOf(now, 'collected');
  const paid = areaTile(now, panel.before, 'collected', {
    label: 'Collected online',
    sub: paidFig ? plural(paidFig.count, 'payment', 'payments') : undefined,
    spark: trend?.paid,
  });
  const fees = areaTile(now, panel.before, 'fees', {
    label: 'Gateway fees', goodWhen: 'neutral', spark: trend?.fee,
    sub: feeShare(areaFigureOf(now, 'fees'), paidFig),
  });
  const refundFig = areaFigureOf(now, 'refunded');
  // REFUNDS-LINK-1: the refund queue reads status, from and to from the address, so the figure opens its refunds.
  const refunded = areaTile(now, panel.before, 'refunded', {
    label: 'Refunded', goodWhen: 'down',
    sub: refundFig ? plural(refundFig.count, 'refund', 'refunds') : undefined,
  });
  const feeUnknown = trend?.feeUnknown ?? 0;

  const os = orders.error ? null : orders.data?.summary;
  const codOrders = os ? Number(os.cod_orders_pending) : NaN;
  const codHidden = !!cod.fail && (cod.fail.gap || cod.fail.forbidden);
  const codOn = inSummary && hasPerm('shipments.read') && canAccess('shipping') && !codHidden;
  const codPending = cod.data?.pending_minor;

  const figures: AreaFigure[] = [
    tipped(paid, 'Collected online',
      `Every online payment captured${inDays} that did not fail: what customers paid, before the gateway's fee.`
      + (paid.to && !paid.exact ? failedNote : '')),
    tipped(fees, 'Gateway fees',
      'What the payment gateway kept from these payments, GST on its fee included, as the gateway reported it.'
      + (feeUnknown > 0 ? ` The gateway has not reported the fee for ${plural(feeUnknown, 'payment', 'payments')} yet, so this sum is partial.` : '')
      + (fees.to ? ' Opens the payments it was taken from.' : '')
      + (fees.to && !fees.exact ? failedNote : '')),
    tipped(refunded, 'Refunded',
      `Money sent back to customers on refund requests raised${inDays}.`
      + (refunded.to ? ' Opens those refunds.' : '')),
    {
      key: 'cod_outstanding',
      label: <>COD outstanding <InfoTip text={`Cash still to come at the door on COD orders placed${inDays} that are not delivered, cancelled or returned yet. Opens the cash on delivery orders${inDays} still unpaid. The list also shows the delivered, cancelled, completed and returned ones among them and orders brought in from an earlier system, which this figure leaves out.`} /></>,
      linkLabel: 'COD outstanding: open the unpaid cash on delivery orders',
      // ORDERS-PANEL-2: the orders list's own words, cod and payment pending, for the same days placed.
      to: areaListAt(AREA_ORDERS_LIST, range, [
        { name: 'payment_method', value: 'cod' }, { name: 'payment_status', value: 'pending' },
      ]),
      value: os?.cod_value_pending, kind: 'money',
      sub: Number.isFinite(codOrders) ? plural(codOrders, 'undelivered COD order', 'undelivered COD orders') : undefined,
      // Its own read (the orders panel) failed: say so, never a tile that looks like nothing is due.
      unavailable: orders.error ? 'Could not be read just now' : undefined,
    },
    ...(codOn ? [{
      key: 'cod_couriers',
      label: <>COD with couriers <InfoTip text="Cash on COD orders delivered in these days that no courier payout covers yet: what the couriers still owe you. Opens COD payouts for these dates, where Pending is this figure, beside every payout and what each courier still holds." /></>,
      linkLabel: 'COD with couriers: open COD payouts',
      value: codPending === null || codPending === undefined || !cod.data ? null : minorToMajor(codPending, cod.data.currency),
      kind: 'money' as const,
      to: `${LINK.cod}?${new URLSearchParams({ from, to }).toString()}`,
      sub: cod.data ? `on ${plural(cod.data.delivered_cod_count, 'delivered COD order', 'delivered COD orders')}` : undefined,
      // Ship answered with a failure (a 500, or 422 when the payouts hold more than one currency).
      unavailable: cod.fail ? 'Could not be read' : undefined,
    }] : []),
  ];

  // What customers paid by method: the server's own methods, each opening its payments.
  const methods = areaGroupOf(now, 'by_method')?.figures ?? [];
  const methodRows: SplitRow[] = methods.map((m) => {
    const to = areaLink(m.opens);
    const unset = m.key === 'unset';
    const name = unset ? 'Method not recorded' : label(METHOD_LABEL, m.key);
    const n = plural(m.count, 'payment', 'payments');
    const tip = m.opens?.exact === false
      ? (unset
        ? `The list cannot pick out payments with no method recorded, so this opens every payment${inDays}.`
        : 'The list also shows the payments by this method that failed, which are not counted here.')
      : null;
    return {
      key: m.key, name, value: storeMoneyOf(m) ?? 0, color: paymentColor(m.key),
      detail: (
        <span className="inline-flex items-center gap-1">
          {to ? <DrillLink to={to} title={`Open the ${name} payments`}>{n}</DrillLink> : n}
          {tip && <InfoTip text={tip} />}
        </span>
      ),
    };
  });

  return (
    <section className="space-y-4" aria-label="Money in for these dates">
      <AreaFigures testId="payments-figures" range={range} figures={figures}
        loading={panel.loading || orders.loading || cod.loading} error={panel.error} status={panel.status} />
      {!panel.error && methodRows.length > 0 && (
        <div className={`${CARD} p-4 transition-opacity duration-200 ${panel.loading ? 'opacity-50' : ''}`} data-testid="payments-by-method"
          aria-busy={panel.loading || undefined}>
          <h2 className="mb-3 flex items-center gap-1 text-sm font-semibold text-gray-700">
            Paid online, by method
            <InfoTip text={`What customers paid online${inDays}, by how they paid, failed payments left out. Each count opens those payments.`} />
          </h2>
          <SplitBar label="Paid online, by method" rows={methodRows} format={(v) => fmtRupees(v)} />
        </div>
      )}
    </section>
  );
};

/** "1.98% of what customers paid": the fee as a share of collected, both the server's sums. */
function feeShare(fee: AreaPanelFigure | null, paid: AreaPanelFigure | null): string | undefined {
  const f = storeMoneyOf(fee);
  const p = storeMoneyOf(paid);
  if (f === null || p === null || p <= 0) return undefined;
  return `${feePct(f, p)} of what customers paid`;
}

const Payments: React.FC = () => {
  const defaults = useMemo(() => ({ from: DEFAULT_FROM(), to: DEFAULT_TO() }), []);
  const [f, setF] = useUrlFilters(KEYS, defaults);
  const [drawer, setDrawer] = useDrawerParam();
  const { hasPerm, canAccess, modulesLoaded } = useAuth();
  // The figures read the insights panels (orders.read, the analytics module), as the dashboard's Headline does.
  const figuresOn = hasPerm('orders.read') && modulesLoaded && canAccess('analytics');

  const [rows, setRows] = useState<Transaction[] | null>(null);

  // The Method chip offers every method of the payments of these dates, failed ones and every currency included: the
  // payments panel's `methods` (ORDERS-PANEL-2; the same read as the figures above, kept once for both), never a typed
  // list. Without the figures, or when that read failed, the ledger's own summary of the dates (failed ones left out,
  // one currency; for a range longer than it takes, or no limit, the last year of it). Then the methods of the
  // payments on screen, and always the one picked, so a method a figure opened shows by name.
  const panelRange = useMemo(() => ({ ...(f.from ? { from: f.from } : {}), ...(f.to ? { to: f.to } : {}) }), [f.from, f.to]);
  const methodPanel = usePanelStats<AreaPanelAnswer>('payments', panelRange, figuresOn);
  const panelMethods = methodPanel.error ? null : areaGroupOf(methodPanel.data, 'methods');
  const methodTo = f.to || todayIso();
  const methodFrom = !f.from || daysBetween(f.from, methodTo) > SUMMARY_DAYS ? addDays(methodTo, -SUMMARY_DAYS) : f.from;
  const byMethod = useLedgerSummary(methodFrom, methodTo, 'method', methodFrom <= methodTo && (!figuresOn || !!methodPanel.error));
  const methodOptions = useMemo(() => {
    const keys: string[] = [];
    const add = (k: string | null | undefined) => { if (k && k !== 'unknown' && k !== 'unset' && !keys.includes(k)) keys.push(k); };
    (panelMethods?.figures ?? []).forEach((m) => add(m.key));
    (byMethod.data?.rows ?? []).forEach((r) => add(r.key));
    (rows ?? []).forEach((t) => add(t.method));
    add(f.method);
    return keys.map((k) => ({ value: k, label: label(METHOD_LABEL, k) }));
  }, [panelMethods, byMethod.data, rows, f.method]);

  const [cursor, setCursor] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [fail, setFail] = useState<LoadFailure | null>(null);
  const [q, setQ] = useState(f.q);
  useEffect(() => { setQ(f.q); }, [f.q]);

  const seq = useRef(0);
  const query = useMemo(() => ({
    from: f.from, to: f.to, status: f.status, recon_status: f.recon_status, method: f.method, source: f.source, q: f.q,
  }), [f.from, f.to, f.status, f.recon_status, f.method, f.source, f.q]);

  const load = useCallback(() => {
    const n = ++seq.current;
    setRows(null); setFail(null); setCursor(null);
    storePaymentsAPI.transactions({ ...query, limit: PAGE })
      .then((r) => { if (n === seq.current) { setRows(r.items); setCursor(r.next_cursor); } })
      .catch((e) => { if (n === seq.current) { setRows([]); setFail(failureOf(e, 'the payments could not be read')); } });
  }, [query]);
  useEffect(() => { load(); }, [load]);

  const loadMore = async () => {
    if (!cursor) return;
    setMore(true);
    try {
      const r = await storePaymentsAPI.transactions({ ...query, cursor, limit: PAGE });
      setRows((prev) => [...(prev ?? []), ...r.items]);
      setCursor(r.next_cursor);
    } catch (e) { setFail(failureOf(e, 'more payments could not be read')); }
    finally { setMore(false); }
  };

  // Search on Enter or after a short pause, not on every key.
  useEffect(() => {
    if (q === f.q) return undefined;
    const t = setTimeout(() => setF({ q: q.trim() }), 450);
    return () => clearTimeout(t);
  }, [q, f.q, setF]);

  const chips: ChipGroup[] = [
    { key: 'recon_status', label: 'Bank', value: f.recon_status, onChange: (v) => setF({ recon_status: v }), options: opts(RECON_LABEL), help: 'Has the money reached your bank, and does it agree with the order?' },
    { key: 'status', label: 'Status', value: f.status, onChange: (v) => setF({ status: v }), options: opts(STATUS_LABEL) },
    { key: 'method', label: 'Method', value: f.method, onChange: (v) => setF({ method: v }), options: methodOptions },
    { key: 'source', label: 'From', value: f.source, onChange: (v) => setF({ source: v }), options: opts(SOURCE_LABEL), help: 'Which Growcord product took the payment.' },
  ];
  const filtered = !!(f.status || f.recon_status || f.method || f.source || f.q);
  const clearAll = () => setF({ status: '', recon_status: '', method: '', source: '', q: '' });

  // The visible rows' sums, per currency (never a float sum: minor integers).
  const sums = useMemo(() => {
    const by = new Map<string, { n: number; gross: number; fee: number; net: number; unknown: number }>();
    for (const t of rows ?? []) {
      const s = by.get(t.currency) ?? { n: 0, gross: 0, fee: 0, net: 0, unknown: 0 };
      s.n += 1; s.gross += t.amount_minor ?? 0;
      if (t.fee_minor === null) s.unknown += 1; else { s.fee += t.fee_minor; s.net += t.net_minor ?? 0; }
      by.set(t.currency, s);
    }
    return [...by.entries()];
  }, [rows]);

  return (
    <Page>
      <PageHeader
        title="Payments"
        icon={CreditCard}
        description="Every online payment into your gateway account: what the customer paid, what the gateway kept, and what reached your bank."
        actions={(
          <>
            <Link to={LINK.analytics} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3.5 text-sm text-gray-700 shadow-sm hover:bg-gray-50"><LineChart className="h-4 w-4" />Analytics</Link>
            <Link to={LINK.settlements} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3.5 text-sm text-gray-700 shadow-sm hover:bg-gray-50"><Landmark className="h-4 w-4" />Settlements</Link>
            {/* Cash on delivery reaches the bank from the couriers, not the gateway: its payouts are recorded there. */}
            <Link to={LINK.cod} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3.5 text-sm text-gray-700 shadow-sm hover:bg-gray-50" title="Cash the couriers collected on delivery, and their payouts"><Truck className="h-4 w-4" />COD payouts</Link>
            <Link to={INTENTS_LINK} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3.5 text-sm text-gray-700 shadow-sm hover:bg-gray-50"><ClipboardList className="h-4 w-4" />Requests</Link>
            <ExportMenu filename={`payments-${f.from}-to-${f.to}`} columns={TXN_CSV} rows={rows ?? []} disabled={!rows?.length} />
          </>
        )}
      />

      <FilterBar>
        <RangeFields from={f.from} to={f.to} onChange={(r) => setF(r)} />
        <Field label="Search" className="min-w-[16rem] flex-1">
          <form role="search" onSubmit={(e) => { e.preventDefault(); setF({ q: q.trim() }); }}>
            <SearchInput value={q} onChange={(e) => setQ(e.target.value)} placeholder="Order number, pay_… or UTR" aria-label="Search by order number, payment id or UTR" />
          </form>
        </Field>
      </FilterBar>
      {figuresOn && <MoneyIn from={f.from} to={f.to} />}
      <FilterChips groups={chips} onClearAll={clearAll} />

      {fail && <FailureNotice failure={fail} what="This server does not keep the store's payment ledger yet. Payments still show on each order." onRetry={load} />}

      {rows && rows.length > 0 && (
        <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm tabular-nums text-gray-600" aria-live="polite">
          {sums.map(([cur, s]) => (
            <span key={cur}>
              Showing <strong className="text-gray-900">{s.n}{cursor ? '+' : ''}</strong> payments, paid <strong className="text-gray-900">{money(s.gross, cur)}</strong>
              {', '}fees <strong className="text-gray-900">{money(s.fee, cur)}</strong>, net <strong className="text-gray-900">{money(s.net, cur)}</strong>
              {s.unknown > 0 && <span className="text-gray-500">, {s.unknown} fee{s.unknown === 1 ? '' : 's'} not known yet</span>}
            </span>
          ))}
        </div>
      )}

      <TxnTable rows={fail && !rows?.length ? [] : rows} onOpen={(id) => setDrawer(id)}
        empty={fail ? 'Nothing to show.' : <NoPayments filtered={filtered} onClear={clearAll} />} />

      {cursor && (
        <div className="flex justify-center">
          <Btn variant="outline" onClick={loadMore} disabled={more}>{more && <Loader2 className="h-4 w-4 animate-spin" />}Show more</Btn>
        </div>
      )}

      <TxnDrawer id={drawer} onClose={() => setDrawer(null)} />
    </Page>
  );
};

export default Payments;
