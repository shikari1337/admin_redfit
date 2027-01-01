import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { saveBlob } from '../lib/saveBlob';
import { getTenantApiKey, ordersAPI, shippingAPI } from '../services/api';
import { formatDate } from '../utils/date';
import { fmtRupees, fmtCurrencyMinor } from '../lib/money';
import { FaTruck, FaEye, FaDownload, FaPlus, FaSearchDollar, FaFileExcel, FaWhatsapp } from 'react-icons/fa';
import RecoverPaymentModal from '../components/order/RecoverPaymentModal';
import ErpExportModal from '../components/order/ErpExportModal';
import { getStatusColorClass } from '../components/order/StatusBadge';
import RepeatBadge from '../components/common/RepeatBadge';
import { saveOrderNav } from '../lib/orderNav';
import { FilterChip, MenuChip, SegmentTabs, SearchBox, ListHeader, SavedViewBar, useSavedViews } from '../components/sales/ListChrome';
import type { SegmentTab } from '../components/sales/ListChrome';
import { Columns3 as FaTableColumns, ChevronDown, FileUp } from 'lucide-react';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useListControls } from '../hooks/useListControls';
import { DASHBOARD_PRESETS, useDateRange } from '../components/panelAnalytics/DateRangeBar';
import { AreaFigures, useAreaPanel, type AreaFigure } from '../components/panelAnalytics/AreaFigures';
import { rangeLabel } from '../components/dashboard/periods';
import InfoTip from '../components/common/InfoTip';
import { AREA_ORDERS_LIST as ORDERS_LIST, AREA_RETURNS_LIST, areaListAt } from '../components/panelAnalytics/areaPanel';
import { paymentLabel } from '../components/dashboard/shared';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useToast } from "@/hooks/use-toast"; // Assuming useToast is available, fallback to alert if not
import { FaCheckCircle } from 'react-icons/fa';
import OrderBulkBar from '../components/order/OrderBulkBar';
import { ErrorNotice } from '@/components/messaging/common';
import BooksInvoices from '../components/order/BooksInvoices';
import { Pagination } from '@/components/erp';
import { confirmWaitsForPayment, isOnApprovedCredit } from '@/lib/orderPayment';
import { channelWords, isDay } from '../lib/marketFiles';
import { periodByKey } from '../components/dashboard/periods';
import { COUNTRIES_FALLBACK } from '../lib/countries';

/**
 * THE OPTIONAL COLUMNS.
 *
 * The list showed seven columns — order, customer, amount, payment, status,
 * date, actions — while the row it renders already carries the GST, the
 * discount, the refund, the invoice number, the channel, the salesperson and
 * (since the list decoration) how many lines and units it holds and how many of
 * them have shipped. None of that was reachable without opening each order.
 *
 * ⚠️ ONE REGISTRY, so the header and the body can never drift apart — the same
 * mistake `OrderItems` fixed in #215 by deriving every span from one object
 * instead of keeping two hand-maintained lists in step. `cell` renders the body,
 * the key renders the head, and `visibleCols` counts from the same array the
 * empty/loading rows span.
 */
interface OptionalColumn {
  key: string;
  label: string;
  /** On for a store that has never touched the picker. */
  defaultOn: boolean;
  align?: 'right' | 'center';
  title?: string;
  cell: (o: any) => React.ReactNode;
}

const num = (v: any) => Number(v) || 0;

/** "2nd", "3rd", "11th": the plural rules are the browser's own (Intl), only the four endings are English. */
const ORDINAL_RULES = new Intl.PluralRules('en-IN', { type: 'ordinal' });
const ORDINAL_ENDING: Record<string, string> = { one: 'st', two: 'nd', few: 'rd', other: 'th' };
const ordinal = (n: number) => `${n}${ORDINAL_ENDING[ORDINAL_RULES.select(n)] ?? 'th'}`;

const OPTIONAL_COLUMNS: OptionalColumn[] = [
  {
    key: 'items', label: 'Items', defaultOn: true, align: 'center',
    title: 'Lines and units on the order',
    cell: (o) => {
      const lines = num(o.lineCount ?? o.line_count);
      const units = num(o.unitCount ?? o.unit_count);
      const cancelled = num(o.cancelledUnits ?? o.cancelled_units);
      if (!lines && !units) return <span className="text-muted-foreground">—</span>;
      return (
        <div className="leading-tight">
          <div className="font-medium tabular-nums">{units}<span className="text-muted-foreground"> u</span></div>
          <div className="text-[11px] text-muted-foreground tabular-nums">{lines} line{lines === 1 ? '' : 's'}</div>
          {cancelled > 0 && (
            <div className="text-[11px] font-semibold text-rose-600 tabular-nums">{cancelled} cancelled</div>
          )}
        </div>
      );
    },
  },
  {
    key: 'fulfilment', label: 'Fulfilment', defaultOn: true, align: 'center',
    title: 'How much of the order has actually gone out',
    cell: (o) => {
      const state = o.fulfilment ?? o.fulfillment_state;
      const shipped = num(o.shippedUnits ?? o.shipped_units);
      const left = num(o.unshippedUnits ?? o.unshipped_units);
      const parcels = num(o.shipmentCount ?? o.shipment_count);
      if (!state || state === 'none') return <span className="text-muted-foreground">—</span>;
      const tone = state === 'shipped' ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
        : state === 'partial' ? 'border-blue-300 bg-blue-50 text-blue-700'
        : 'border-amber-300 bg-amber-50 text-amber-800';
      return (
        <div className="leading-tight">
          <Badge variant="outline" className={`px-1.5 py-0 text-[11px] font-semibold ${tone}`}>
            {state === 'shipped' ? 'Shipped' : state === 'partial' ? 'Part' : 'To ship'}
          </Badge>
          {state === 'partial' && (
            <div className="mt-0.5 text-[11px] tabular-nums text-muted-foreground">{shipped} out, {left} left</div>
          )}
          {parcels > 1 && <div className="text-[11px] text-muted-foreground">{parcels} parcels</div>}
        </div>
      );
    },
  },
  {
    key: 'invoice', label: 'Invoice', defaultOn: false,
    title: 'Tax invoice number, once one has been issued',
    cell: (o) => {
      const n = o.invoiceNumber ?? o.invoice_number;
      return n
        ? <span className="font-mono text-xs">{n}</span>
        : <span className="text-[11px] text-muted-foreground">not issued</span>;
    },
  },
  {
    key: 'gst', label: 'GST', defaultOn: false, align: 'right',
    title: 'Tax inside the order total',
    cell: (o) => num(o.tax) > 0
      ? <span className="tabular-nums">{fmtRupees(num(o.tax))}</span>
      : <span className="text-muted-foreground">—</span>,
  },
  {
    key: 'discount', label: 'Discount', defaultOn: false, align: 'right',
    cell: (o) => num(o.discount) > 0
      ? <span className="tabular-nums text-emerald-700">-{fmtRupees(num(o.discount))}</span>
      : <span className="text-muted-foreground">—</span>,
  },
  {
    key: 'refunded', label: 'Refunded', defaultOn: false, align: 'right',
    title: 'Money already sent back on this order',
    cell: (o) => num(o.refundedAmount ?? o.refunded_amount) > 0
      ? <span className="tabular-nums font-medium text-rose-700">{fmtRupees(num(o.refundedAmount ?? o.refunded_amount))}</span>
      : <span className="text-muted-foreground">—</span>,
  },
  {
    key: 'cod', label: 'COD', defaultOn: false, align: 'right',
    title: 'What the courier was told to collect, against what the customer owes',
    cell: (o) => {
      const sent = o.codSent ?? o.cod_sent;
      const due = num(o.codDue ?? o.cod_due);
      const over = num(o.codOver ?? o.cod_over);
      const basis = o.codSentBasis ?? o.cod_sent_basis;
      if (sent == null && !due) return <span className="text-muted-foreground">-</span>;
      return (
        <div className="leading-tight">
          <div className="whitespace-nowrap font-medium tabular-nums">{sent == null ? 'Not booked' : fmtRupees(num(sent))}</div>
          <div className="whitespace-nowrap text-[11px] tabular-nums text-muted-foreground">due {fmtRupees(due)}</div>
          {over > 0 && <div className="whitespace-nowrap text-[11px] font-semibold tabular-nums text-rose-700">{fmtRupees(over)} too much</div>}
          {sent != null && basis !== 'recorded' && <div className="text-[11px] text-muted-foreground">estimated</div>}
        </div>
      );
    },
  },
  {
    key: 'salesperson', label: 'Sold by', defaultOn: false,
    cell: (o) => {
      const who = o.salesAgentName ?? o.sales_agent_name ?? o.salesperson;
      return who ? <span className="text-xs">{who}</span> : <span className="text-muted-foreground">—</span>;
    },
  },
  {
    key: 'delivery', label: 'Delivered', defaultOn: false,
    title: 'When it arrived, and when its return window closes',
    cell: (o) => {
      const d = o.deliveredAt ?? o.delivered_at;
      const rd = o.returnDeadline ?? o.return_deadline;
      if (!d) return <span className="text-muted-foreground">—</span>;
      return (
        <div className="leading-tight text-xs">
          <div>{formatDate(d, 'MMM dd', '—')}</div>
          {rd && <div className="text-[11px] text-muted-foreground">window {formatDate(rd, 'MMM dd', '')}</div>}
        </div>
      );
    },
  },
];

const COLUMN_PREF_KEY = 'orders.columns.v1';

/** Rows per page the order list offers. */
const PAGE_SIZES = [25, 50, 100];
const PAGE_SIZE_KEY = 'admin_orders_page_size';

/** The price books an order is taken at (`order_type`): the Retail and B2B tabs, and the chip when B2B is off. */
const PRICE_BOOK = [['retail', 'Retail'], ['b2b', 'B2B']] as const;

/** A list word as the server takes it (a status, a payment state or method): lower case letters and underscores. */
const isWord = (v: string | null): v is string => !!v && /^[a-z_]+$/.test(v);
/** A channel code in the address, as the server reads one: lower case, anything else becomes one underscore. */
const channelWord = (v: string | null): string =>
  (v ?? '').trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'all';

/** The country mark beside an amount: '' for India or none, else the country's code, else the word as stored. */
function countryMark(stored: unknown): string {
  const name = String(stored ?? '').trim();
  const low = name.toLowerCase();
  if (!name || ['in', 'ind', 'india', 'bharat'].includes(low)) return '';
  const known = COUNTRIES_FALLBACK.find((c) => c.code.toLowerCase() === low || c.name.toLowerCase() === low);
  return known?.code ?? name;
}

/** The newer list filters as the page names them, for the line that says the server did not apply one. */
const NEWER_FILTER_WORDS: Record<string, string> = {
  customer_po: 'Has a customer PO', fulfilment: 'Fulfilment', exclude_cancelled: 'Cancelled left out',
};

type FlagChoice = 'all' | 'flagged' | 'po';
type FulfilChoice = 'all' | 'to_ship' | 'partial' | 'shipped';

/** The one string that changes when the list's question changes (the page then starts again at 1). */
const filterKeyOf = (f: LinkFilters & { channel: string; pageSize: number }): string => JSON.stringify([
  f.status, f.type, f.channel, f.payment, f.method, f.assignedTo, f.codOver, f.flag, f.fulfil, f.repeat,
  f.noCancelled, f.search, f.from, f.to, f.pageSize,
]);

/** A person's id as `assigned_to` takes it. */
const isUuid = (v: string | null): v is string => !!v && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

interface LinkFilters {
  status: string; from: string; to: string; type: 'all' | 'retail' | 'b2b';
  /** `payment_status` ('all': any), `payment_method` and `assigned_to` ('' : any). */
  payment: string; method: string; assignedTo: string;
  /** The rest of what Back from an order must bring back: search, the flag chips, fulfilment and the page. */
  search: string; flag: FlagChoice; fulfil: FulfilChoice; codOver: boolean; repeat: boolean; noCancelled: boolean;
  page: number;
}

/** The search text kept in this history entry's state: never in the address, so a name or phone reaches no server. */
const searchOfState = (state: unknown): string => {
  const text = (state as { orderSearch?: unknown } | null)?.orderSearch;
  return typeof text === 'string' ? text : '';
};

/**
 * The filters a link opens the list with (ADMIN-BUILD-1 L4): `status`, `from`, `to` and `order_type` (retail or b2b,
 * the price book tab), beside the `channel` the page already keeps in its address; and (ORDERS-PANEL-2)
 * `payment_status`, `payment_method` (the order's own word, cod or prepaid) and `assigned_to` (one person's desk). A
 * figure that counts orders (this page's strip, the Order desk, another area's tile, Sales and Team) links here with
 * exactly its filters, so the list then holds exactly its rows. `status=all` names every status. The page also writes
 * `flagged`, `customer_po`, `fulfilment`, `cod_over`, `repeat_customer` and `page` there, so Back gives the same
 * list; the search text travels in the history state instead. The COD figure links with `exclude_cancelled=true`.
 * Null when the address and the state carry none of them.
 */
function linkFilters(params: URLSearchParams, state: unknown): LinkFilters | null {
  const status = params.get('status');
  const from = params.get('from');
  const to = params.get('to');
  const type = params.get('order_type');
  const payment = params.get('payment_status');
  const method = params.get('payment_method');
  const assigned = params.get('assigned_to');
  const search = searchOfState(state) || null;
  const fulfil = params.get('fulfilment');
  const page = params.get('page');
  const flags = ['flagged', 'customer_po', 'cod_over', 'repeat_customer', 'exclude_cancelled'].map((k) => params.get(k));
  if ([status, from, to, type, payment, method, assigned, search, fulfil, page, ...flags].every((v) => v === null)) return null;
  const [flagged, po, codOver, repeat, noCancelled] = flags.map((v) => v === 'true');
  return {
    status: isWord(status) ? status : 'all',
    from: isDay(from) ? from : '',
    to: isDay(to) ? to : '',
    type: type === 'retail' || type === 'b2b' ? type : 'all',
    payment: isWord(payment) ? payment : 'all',
    method: isWord(method) ? method : '',
    assignedTo: isUuid(assigned) ? assigned : '',
    search: search ?? '',
    flag: flagged ? 'flagged' : po ? 'po' : 'all',
    fulfil: fulfil === 'to_ship' || fulfil === 'partial' || fulfil === 'shipped' ? fulfil : 'all',
    codOver, repeat, noCancelled,
    page: Math.max(1, Math.floor(Number(page)) || 1),
  };
}

/** No filter from the address: every order. */
const NO_LINK: LinkFilters = {
  status: 'all', from: '', to: '', type: 'all', payment: 'all', method: '', assignedTo: '',
  search: '', flag: 'all', fulfil: 'all', codOver: false, repeat: false, noCancelled: false, page: 1,
};

/**
 * The orders area's figures (ADMIN-BUILD-1 L4, PLAN 3.1): the insights orders panel for the strip's own days, each
 * figure against the period of the same length before it, each opening this list filtered to exactly its rows
 * (`status=all` names every status, so a figure of every order also clears a status chosen here). Money is the panel's
 * own sum; the screen works out only the average and the COD share (the panel's figures over the same orders) and the
 * change. Value, average and COD share are over the sales (ORDERS-PANEL-2: the panel's net_orders, net_value and
 * cod_orders, Commerce's one sale rule): the list has no word for a sale, so their links say what else it shows.
 *
 * The figures follow the list's tabs (MKT-RULES-30DEC, owner 30 Dec 2026): the chosen channel and price book go to the
 * panel and into every link to this list, each only when it is not `all`. The title names the choice with the tabs' own
 * words. The returns list cannot be filtered by either, so the Returns figure has no link while one is chosen.
 */
const OrderFigures: React.FC<{ channel: string; channelLabel: string; priceBook: LinkFilters['type'] }> = ({ channel, channelLabel, priceBook }) => {
  const dates = useDateRange('30d');
  const scope = {
    channel: channel !== 'all' ? channel : undefined,
    order_type: priceBook !== 'all' ? priceBook : undefined,
  };
  const scopeWords = [scope.channel ? channelLabel : '', PRICE_BOOK.find(([k]) => k === priceBook)?.[1] ?? '']
    .filter(Boolean).join(', ');
  const scopeFilter = [
    ...(scope.channel ? [{ name: 'channel', value: scope.channel }] : []),
    ...(scope.order_type ? [{ name: 'order_type', value: scope.order_type }] : []),
  ];
  const panel = useAreaPanel<any>('orders', dates.range, true, scope);
  /** This list at these days, the chosen tabs and the figure's own words. */
  const listAt = (name: string, value: string) => areaListAt(ORDERS_LIST, dates.range, [...scopeFilter, { name, value }]);
  // The shared read keeps its last answer while the next one loads. Each answer is marked with the tabs it was read
  // for, and another tab's figures are never shown under this one's name (no `key=`: the date range must stay).
  const scopeKey = `${channel}|${priceBook}`;
  const shown = useRef({ data: panel.now, key: scopeKey });
  if (shown.current.data !== panel.now) shown.current = { data: panel.now, key: scopeKey };
  const stale = !!panel.now && shown.current.key !== scopeKey;
  const s = stale ? undefined : panel.now?.summary;
  const b = stale ? undefined : panel.before?.summary;
  /** `part` over the sales (`net_orders`) of one answer, times `scale`; null when there are none. */
  const over = (x: any, part: unknown, scale = 1): number | null => {
    const n = Number(x?.net_orders);
    const v = Number(part);
    return x && part !== undefined && part !== null && Number.isFinite(n) && Number.isFinite(v) && n > 0 ? (v / n) * scale : null;
  };
  const every = listAt('status', 'all');
  // The figure leaves cancelled orders out, so its list does too.
  const codList = listAt('payment_method', 'cod');
  const sales = 'Orders placed in these days that were not cancelled and are not replacements.';
  const listAlso = 'The list also shows the cancelled orders and replacements of these days, which this figure leaves out.';
  const rate = Number(s?.cancellation_rate);
  const codOrders = Number(s?.cod_orders);
  const figures: AreaFigure[] = [
    { key: 'orders', label: 'Orders', value: s?.total_orders, previous: b?.total_orders, to: every },
    {
      key: 'value', label: <>Order value <InfoTip text={`${sales} The amount is their order total. ${listAlso}`} /></>,
      linkLabel: 'Order value: open the list', value: s?.net_value, previous: b?.net_value, kind: 'money', to: every,
    },
    {
      key: 'average', label: <>Average order <InfoTip text={`Order value divided by those orders. ${sales} ${listAlso}`} /></>,
      linkLabel: 'Average order: open the list', value: over(s, s?.net_value), previous: over(b, b?.net_value), kind: 'money', to: every,
    },
    {
      key: 'cod_share',
      label: <>COD share <InfoTip text={`Cash on delivery orders among the orders not cancelled and not replacements placed in these days. Opens the cash on delivery orders of these days that were not cancelled. The list also shows any replacements of these days, which this figure leaves out.`} /></>,
      linkLabel: 'COD share: open the cash on delivery orders', kind: 'percent', goodWhen: 'neutral',
      value: over(s, s?.cod_orders, 100), previous: over(b, b?.cod_orders, 100),
      to: codList && `${codList}&exclude_cancelled=true`,
      sub: s && Number.isFinite(codOrders) ? `${codOrders.toLocaleString('en-IN')} COD ${codOrders === 1 ? 'order' : 'orders'}` : undefined,
    },
    {
      key: 'cancelled', label: 'Cancellations', value: s?.cancelled, previous: b?.cancelled, goodWhen: 'down',
      to: listAt('status', 'cancelled'), sub: s && Number.isFinite(rate) ? `${rate.toFixed(1)}% of orders` : undefined,
    },
    {
      key: 'returns',
      label: <>Returns <InfoTip text={scopeWords
        ? 'Return requests raised in these days on the chosen orders, whatever their status. The returns list cannot be filtered this way, so there is no link.'
        : 'Return requests raised in these days, whatever their status. Opens those returns.'} /></>,
      linkLabel: 'Returns: open the returns raised in these days',
      value: s?.returns, previous: b?.returns, goodWhen: 'down',
      to: scopeWords ? undefined : areaListAt(AREA_RETURNS_LIST, dates.range, []),
    },
  ];
  return (
    <AreaFigures title={scopeWords ? `Order figures: ${scopeWords}` : 'Order figures'} dates={dates} figures={figures} loading={panel.loading || stale} error={panel.error}
      status={panel.status} testId="orders-figures" />
  );
};

/** The rows per page this browser picked last time (25 when none or not allowed). */
function rememberedPageSize(): number {
  try {
    const n = Number(localStorage.getItem(PAGE_SIZE_KEY));
    return PAGE_SIZES.includes(n) ? n : PAGE_SIZES[0];
  } catch {
    return PAGE_SIZES[0];
  }
}

const Orders: React.FC = () => {
  const { canAccess, hasPerm, modulesLoaded } = useAuth();
  // The figures need the insights orders panel: orders.read and the Analytics product (the dashboard's own gate).
  const showFigures = hasPerm('orders.read') && modulesLoaded && canAccess('analytics');
  // Backend (routes/orders.ts): status change / manual order create / payment
  // mark-paid all require orders.manage. Send-to-Shiprocket is a DIFFERENT
  // permission (routes/shipping.ts POST /create-shipment -> shipments.manage) —
  // this page previously gated it only on canAccess('shipping'), a module-
  // enabled flag, not an actual permission (same class of gap already fixed on
  // OrderDetail.tsx 2026-08-28). This page had ZERO hasPerm gating before.
  const canManageOrders = hasPerm('orders.manage');
  const canSeeChannels = hasPerm('channels.read') && canAccess('channel_sync');
  const canManageShipments = hasPerm('shipments.manage');
  const [orders, setOrders] = useState<any[]>([]);
  // `?status=`, `?from=`, `?to=` and `?order_type=` open the list already filtered: the dashboard's "orders to confirm /
  // to pack / on hold" lines and the area figures link here that way. The address is the first state (linkFilters).
  const location = useLocation();
  const [opened] = useState(() => {
    try { return linkFilters(new URLSearchParams(window.location.search), location.state); } catch { return null; }
  });
  /** The newer filters an older server did not know, so the list is shown without them. */
  const [ignoredFilters, setIgnoredFilters] = useState<string[]>([]);
  /**
   * Which optional columns are on. Remembered per browser — a packing desk and
   * an accounts desk want different columns off the same list, and neither
   * should have to re-pick them every morning. A malformed/blocked localStorage
   * simply falls back to the defaults (never throws on read).
   */
  const [visibleCols, setVisibleCols] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(COLUMN_PREF_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed.filter((k) => OPTIONAL_COLUMNS.some((c) => c.key === k));
      }
    } catch { /* fall through to defaults */ }
    return OPTIONAL_COLUMNS.filter((c) => c.defaultOn).map((c) => c.key);
  });
  const [showColumnPicker, setShowColumnPicker] = useState(false);
  /** Every order whose courier was told to collect more than the buyer owes: a SERVER filter. */
  const [codOver, setCodOver] = useState(() => opened?.codOver ?? false);
  /**
   * GT-1058: only orders whose buyer had ordered from this store before (the same customer or
   * phone as the order page's buyer history): a SERVER filter (`repeat_customer`), so the count
   * and the export follow it.
   */
  const [repeatOnly, setRepeatOnly] = useState(() => opened?.repeat ?? false);
  /** Set by the COD figure's link; shown as a chip while on. */
  const [excludeCancelled, setExcludeCancelled] = useState(() => opened?.noCancelled ?? false);
  const activeCols = OPTIONAL_COLUMNS.filter((c) => visibleCols.includes(c.key) || (codOver && c.key === 'cod'));
  const columnCount = 11 + activeCols.length;
  const toggleCol = (key: string) => {
    setVisibleCols((cur) => {
      const next = cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key];
      try { localStorage.setItem(COLUMN_PREF_KEY, JSON.stringify(next)); } catch { /* private mode */ }
      return next;
    });
  };
  const [loading, setLoading] = useState(true);
  /** The last list request failed: the list says so, never "no orders". It stays set while the next one loads. */
  const [loadFailed, setLoadFailed] = useState(false);
  const [statusFilter, setStatusFilter] = useState(() => opened?.status ?? 'all');
  // Retail vs B2B tab — only meaningful (and only shown) when the B2B module is on.
  const [typeFilter, setTypeFilter] = useState<'all' | 'retail' | 'b2b'>(() => opened?.type ?? 'all');
  // WHERE the sale came from (migration 162) — a POS bill, the website, a manual
  // entry, the bulk portal. Distinct from the retail/B2B tab above, which is the
  // PRICE SCOPE: a counter sale to a wholesale customer is both `pos` and `b2b`.
  const [orderParams, setOrderParams] = useSearchParams();
  /**
   * Every address write of this page goes through here, with replace, and is marked as the page's own: the link
   * intake (below) then leaves the filters alone for it (review 1 S3). One write per turn; two in one turn would undo
   * each other.
   */
  const ownWrite = useRef(false);
  /** The search asked now. A ref, so a handler made in an earlier render (the memoised tabs) never stores an old one. */
  const searchNow = useRef('');
  const writeAddress = (next: URLSearchParams) => {
    ownWrite.current = true;
    setOrderParams(next, { replace: true, state: searchNow.current ? { orderSearch: searchNow.current } : null });
  };
  const channelFilter = channelWord(orderParams.get('channel'));
  const setChannelFilter = (code: string) => {
    const next = new URLSearchParams(orderParams);
    if (!code || code === 'all') next.delete('channel'); else next.set('channel', code);
    writeAddress(next);
  };
  const [channels, setChannels] = useState<Array<{ code: string; label: string; description?: string }>>([]);
  // Channels this user is scoped to. EMPTY = every channel; when it is not empty
  // the page says so, because "there are no orders" and "you cannot see them"
  // must never look the same.
  const [channelAccess, setChannelAccess] = useState<string[] | null>(null);
  // Wait for the channel scope even for a direct link. An empty scope grants all channels.
  const showBooksInvoices = channelFilter === 'books' && channelAccess !== null
    && (!channelAccess.length || channelAccess.includes('books')) && channels.some(c => c.code === 'books')
    && modulesLoaded && canAccess('billing') && hasPerm('accounting.read');
  // Free-text search (order #, SKU, name, email, phone) — debounced the same
  // way Customers.tsx does (plain useState + setTimeout), not useListControls.
  const [search, setSearch] = useState(() => opened?.search ?? '');
  const [debouncedSearch, setDebouncedSearch] = useState(() => opened?.search ?? '');
  searchNow.current = debouncedSearch;
  /**
   * PAYMENT and the two flags. All three are things the desk asks for every
   * day — "what is unpaid", "what did somebody flag", "which of these are
   * against a customer PO" — and none of them had a control, so the answer was
   * to read 100 rows. All of them are SERVER filters: the count, the pages and
   * the export follow them.
   */
  /** Payment is a SERVER filter (`payment_status`), which the route has always taken. A link may open it (ORDERS-PANEL-2). */
  const [paymentFilter, setPaymentFilter] = useState<string>(() => opened?.payment ?? 'all');
  /**
   * ORDERS-PANEL-2: two SERVER filters only a link sets, `payment_method` (a figure of cash on delivery orders) and
   * `assigned_to` (Sales and Team's "See everything on their desk"). Each shows as a chip while on, and is cleared
   * there; '' is any.
   */
  const [methodFilter, setMethodFilter] = useState<string>(() => opened?.method ?? '');
  const [assignedTo, setAssignedTo] = useState<string>(() => opened?.assignedTo ?? '');
  const [fulfilFilter, setFulfilFilter] = useState<FulfilChoice>(() => opened?.fulfil ?? 'all');
  /**
   * The date window. State is `useListControls` (the one list state hook) and the
   * presets are DateRangeBar's own — no new date component (Prompt 9 §5.2).
   */
  const dates = useListControls({ from: opened?.from, to: opened?.to });
  /** A preset key, 'all', or 'custom' (days a link opened the list with, shown as those days). */
  const [datePreset, setDatePreset] = useState<string>(() => (opened?.from || opened?.to ? 'custom' : 'all'));
  const [flagFilter, setFlagFilter] = useState<FlagChoice>(() => opened?.flag ?? 'all');
  const flaggedOnly = flagFilter === 'flagged';
  // One screen of the desk. The API pages by this exact limit (its cap is 200). The person picks
  // 25, 50 or 100 rows (owner, 24 Nov 2026: "option to show upto 100 orders per page and directly
  // go to page number"); the choice is remembered on this browser.
  const [page, setPage] = useState(() => opened?.page ?? 1);
  const [total, setTotal] = useState(0);
  const [pageSize, setPageSize] = useState<number>(rememberedPageSize);
  const changePageSize = (n: number) => {
    if (!PAGE_SIZES.includes(n)) return;
    try { localStorage.setItem(PAGE_SIZE_KEY, String(n)); } catch { /* private mode: this visit only */ }
    setPageSize(n);
  };
  const b2bEnabled = canAccess('b2b');
  const [sendingToShiprocket, setSendingToShiprocket] = useState<string | null>(null);
  const [confirmingOrder, setConfirmingOrder] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [exportProgress, setExportProgress] = useState('');
  const exportJob = useRef<AbortController | null>(null);
  // People the bulk bar may hand orders to. Loaded once — the list is small and
  // the bar needs it the moment a row is ticked.
  const [assignableStaff, setAssignableStaff] = useState<Array<{ id: string; name: string | null; role: string }>>([]);
  const [showRecoverPayment, setShowRecoverPayment] = useState(false);
  // ERP hand-off: the legacy "Order Items Export" workbook the store's ERP
  // imports (since-last-export watermark or a custom date range).
  const [showErpExport, setShowErpExport] = useState(false);

  // Try to use toast, fallback to window.alert if not available
  let toast: any;
  try {
    const hook = useToast();
    toast = hook.toast;
  } catch (e) {
    toast = ({ title, description }: any) => window.alert(`${title ? title + ': ' : ''}${description}`);
  }

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(t);
  }, [search]);

  // Best-effort: the bulk bar drops its Assign picker rather than blocking if
  // this fails (a desk role may not be allowed to read the staff list).
  // The staff list serves only the bulk bar's Assign picker, which is on screen only while rows
  // are ticked: asked for at the first tick, not with every visit to the list (owner, 21 Nov 2026).
  const staffAsked = useRef(false);
  const anySelected = selectedIds.length > 0;
  useEffect(() => {
    if (!canManageOrders || !anySelected || staffAsked.current) return;
    staffAsked.current = true;
    ordersAPI.assignableStaff().then(setAssignableStaff).catch(() => setAssignableStaff([]));
  }, [canManageOrders, anySelected]);

  /** Every filter as one object — what a saved view is. */
  // Days a link opened the list with (datePreset 'custom') travel with a saved view; a preset is worked out again.
  const currentView = {
    statusFilter, typeFilter, channelFilter, paymentFilter, flagFilter, fulfilFilter, datePreset, search, codOver, repeatOnly,
    dateFrom: datePreset === 'custom' ? dates.from : '', dateTo: datePreset === 'custom' ? dates.to : '',
    paymentMethod: methodFilter, assignedTo, excludeCancelled,
  };
  const { views, save: saveView, remove: removeView } = useSavedViews<typeof currentView>('orders');
  const applyView = (v: typeof currentView) => {
    const status = v.statusFilter ?? 'all';
    setStatusFilter(status);
    setTypeFilter((v.typeFilter ?? 'all') as any);
    const payment = v.paymentFilter ?? 'all';
    setPaymentFilter(payment);
    setMethodFilter(v.paymentMethod ?? '');
    setAssignedTo(v.assignedTo ?? '');
    setFlagFilter((v.flagFilter ?? 'all') as any);
    setFulfilFilter((v.fulfilFilter ?? 'all') as any);
    setCodOver(!!v.codOver);
    setRepeatOnly(!!v.repeatOnly);
    setExcludeCancelled(!!v.excludeCancelled);
    let days: { from: string; to: string };
    if (v.datePreset === 'custom' && (v.dateFrom || v.dateTo)) {
      setDatePreset('custom');
      days = { from: v.dateFrom ?? '', to: v.dateTo ?? '' };
      dates.setRange(days.from, days.to);
    } else {
      days = pickDate(v.datePreset === 'custom' ? 'all' : v.datePreset ?? 'all');
    }
    // ONE address write for the channel, the price book, the status and the days (two writes in one turn would undo
    // each other).
    keepInAddress({
      status, ...days, channel: v.channelFilter ?? 'all', type: v.typeFilter ?? 'all',
      payment, method: v.paymentMethod ?? '', assigned: v.assignedTo ?? '',
    });
    setSearch(v.search ?? '');
    setPage(1);
  };
  const clearFilters = () => applyView({
    statusFilter: 'all', typeFilter: 'all', channelFilter: 'all',
    paymentFilter: 'all', flagFilter: 'all', fulfilFilter: 'all', datePreset: 'all', search: '', codOver: false, repeatOnly: false,
    dateFrom: '', dateTo: '', paymentMethod: '', assignedTo: '', excludeCancelled: false,
  } as any);

  /**
   * The status, the days and the price book the list shows stay in the address (review 1 S2), as `?status=` always
   * did: Back from an order gives the same list again. A change of the Status or Date chip, the Retail or B2B tab (or a
   * saved view) writes them back with replace, so the address always says what the list shows and Back never steps
   * through filter changes. Only the words given are written; the others stay as they are. It writes through
   * writeAddress, so the link intake knows the write is the page's own and leaves the other filters alone.
   */
  const keepInAddress = (w: {
    status?: string; from?: string; to?: string; channel?: string; type?: string; payment?: string; method?: string; assigned?: string;
  }) => {
    const next = new URLSearchParams(orderParams);
    const put = (k: string, v: string | undefined, none: string) => {
      if (v === undefined) return;
      if (v && v !== none) next.set(k, v); else next.delete(k);
    };
    put('status', w.status, 'all');
    put('from', w.from, '');
    put('to', w.to, '');
    put('channel', w.channel, 'all');
    put('order_type', w.type, 'all');
    put('payment_status', w.payment, 'all');
    put('payment_method', w.method, '');
    put('assigned_to', w.assigned, '');
    writeAddress(next);
  };
  /** The question last asked (filterKeyOf); an arriving address sets it, so its page number is kept. */
  const lastFilterKey = useRef<string | null>(null);
  /**
   * Set while the filters in state have not caught up with an arriving address: the channel is read from the address at
   * once, the rest one render later. It holds the question and page of the render the address arrived in; nothing is
   * asked or reset while both are still those, and the first change of either ends the wait, whatever it changed to.
   */
  const arriving = useRef<{ key: string; page: number } | null>(null);
  /** The Payment chip, and the two link-only chips (ORDERS-PANEL-2): state and address together. */
  const pickPayment = (payment: string) => {
    setPaymentFilter(payment);
    keepInAddress({ payment });
  };
  const pickMethod = (method: string) => {
    setMethodFilter(method);
    keepInAddress({ method });
  };
  const pickAssigned = (assigned: string) => {
    setAssignedTo(assigned);
    keepInAddress({ assigned });
  };
  /** The price book, from the Retail or B2B tab or (B2B module off) its chip: state and address together. */
  const pickType = (type: 'all' | 'retail' | 'b2b') => {
    setTypeFilter(type);
    keepInAddress({ type });
  };

  /**
   * Every arrival at the list that is not the page's own address write (a figure on this page or elsewhere, the
   * menu, Back) gives the list exactly the address's filters: `status`, `from`, `to`, `order_type` and `channel`
   * (read from the address directly), the ones it does not name cleared. A figure clicked again therefore resets the
   * list to its rows, even when its words are already in the address (review 1 S3: each navigation has its own
   * location key), and the menu's All Orders shows every order. The words stay in the address.
   */
  useEffect(() => {
    if (ownWrite.current) {
      ownWrite.current = false;
      return;
    }
    const l = linkFilters(orderParams, location.state) ?? NO_LINK;
    setStatusFilter(l.status);
    setTypeFilter(l.type);
    setPaymentFilter(l.payment);
    setMethodFilter(l.method);
    setAssignedTo(l.assignedTo);
    setFlagFilter(l.flag);
    setFulfilFilter(l.fulfil);
    setCodOver(l.codOver);
    setRepeatOnly(l.repeat);
    setExcludeCancelled(l.noCancelled);
    setSearch(l.search);
    setDebouncedSearch(l.search);
    setPage(l.page);
    const key = filterKeyOf({ ...l, channel: channelFilter, pageSize });
    lastFilterKey.current = key;
    // Only when something in state is about to change, so a later render is sure to end the wait.
    arriving.current = key !== filterKey || l.page !== page ? { key: filterKey, page } : null;
    setDatePreset(l.from || l.to ? 'custom' : 'all');
    dates.setRange(l.from, l.to);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.key]);
  /**
   * The flag chips, fulfilment and the page are written to the address after they change, and the search text to this
   * history entry's state, so Back from an order (and a reload of the tab) gives the same list. It runs only when one
   * of them changed, and stands AFTER the intake above: in one commit the intake must see whether that arrival was
   * the page's own write before this effect writes again.
   */
  useEffect(() => {
    const next = new URLSearchParams(orderParams);
    const put = (k: string, v: string) => { if (v) next.set(k, v); else next.delete(k); };
    put('flagged', flagFilter === 'flagged' ? 'true' : '');
    put('customer_po', flagFilter === 'po' ? 'true' : '');
    put('fulfilment', fulfilFilter === 'all' ? '' : fulfilFilter);
    put('cod_over', codOver ? 'true' : '');
    put('repeat_customer', repeatOnly ? 'true' : '');
    put('exclude_cancelled', excludeCancelled ? 'true' : '');
    put('page', page > 1 ? String(page) : '');
    if (next.toString() !== orderParams.toString() || searchOfState(location.state) !== debouncedSearch) writeAddress(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedSearch, flagFilter, fulfilFilter, codOver, repeatOnly, excludeCancelled, page]);
  /**
   * A preset is recomputed when applied, so a saved "Past 7 days" means the last 7 days TODAY, the store's day.
   * Answers its days.
   */
  function pickDate(key: string): { from: string; to: string } {
    setDatePreset(key);
    // The same keys as the dashboard's periods, which count from the store's today, not the browser's.
    const r = DASHBOARD_PRESETS.some((x) => x.key === key) ? periodByKey(key).range() : {};
    dates.setRange(r.from ?? '', r.to ?? '');
    return { from: r.from ?? '', to: r.to ?? '' };
  }

  // Any filter or search change starts back at page 1 (a narrower result can leave the page number
  // past the last real page) and asks ONCE, for page 1. It used to ask twice from page 2 on: first
  // the new filters with the old page, then page 1, and a late first answer could replace the second.
  const filterKey = filterKeyOf({
    status: statusFilter, type: typeFilter, channel: channelFilter, payment: paymentFilter, method: methodFilter,
    assignedTo, codOver, flag: flagFilter, fulfil: fulfilFilter, repeat: repeatOnly, noCancelled: excludeCancelled,
    search: debouncedSearch, from: dates.from, to: dates.to, page, pageSize,
  });
  useEffect(() => {
    const stop = () => {
      exportJob.current?.abort();
      exportJob.current = null;
    };
    setExportProgress('');
    return stop;
  }, [filterKey, search]);
  useEffect(() => {
    const held = arriving.current;
    if (held) {
      if (filterKey === held.key && page === held.page) return; // still the render the address arrived in
      arriving.current = null;
    }
    if (lastFilterKey.current !== null && lastFilterKey.current !== filterKey) {
      lastFilterKey.current = filterKey;
      if (page !== 1) { setPage(1); return; } // the page change runs this again
    }
    lastFilterKey.current = filterKey;
    fetchOrders();
  }, [filterKey, page]);

  /**
   * The list's SERVER filters as one object: the page asks with them, and the
   * CSV export sends the same ones, so the file holds what the list shows.
   */
  function serverFilters(): Record<string, any> {
    const params: Record<string, any> = {};
    if (statusFilter !== 'all') params.status = statusFilter;
    if (typeFilter !== 'all') params.order_type = typeFilter;
    if (channelFilter !== 'all') params.channel = channelFilter;
    if (paymentFilter !== 'all') params.payment_status = paymentFilter;
    if (methodFilter) params.payment_method = methodFilter;
    if (assignedTo) params.assigned_to = assignedTo;
    if (codOver) params.cod_over = true;
    if (flaggedOnly) params.flagged = true;
    if (flagFilter === 'po') params.customer_po = true;
    if (fulfilFilter !== 'all') params.fulfilment = fulfilFilter;
    if (excludeCancelled) params.exclude_cancelled = true;
    if (repeatOnly) params.repeat_customer = true;
    if (dates.from) params.from = dates.from;
    if (dates.to) params.to = dates.to;
    if (debouncedSearch) params.search = debouncedSearch;
    return params;
  }

  /** The export sends what the list shows: without a filter the server did not apply. */
  function exportFilters(): Record<string, any> {
    const params = serverFilters();
    ignoredFilters.forEach((k) => delete params[k]);
    return params;
  }

  const fetchSeq = useRef(0);
  const fetchOrders = async () => {
    const seq = ++fetchSeq.current;
    try {
      setLoading(true);
      const params: any = serverFilters();
      const response = await ordersAPI.getAll({ ...params, limit: pageSize, offset: (page - 1) * pageSize });
      // Only the newest question's answer is drawn.
      if (seq !== fetchSeq.current) return;

      let fetchedOrders: any[] = [];
      if (Array.isArray(response)) {
        fetchedOrders = response;
      } else if (response?.data && Array.isArray(response.data)) {
        fetchedOrders = response.data;
      } else if (response?.success && response?.data && Array.isArray(response.data)) {
        fetchedOrders = response.data;
      } else if (response?.data?.data && Array.isArray(response.data.data)) {
        fetchedOrders = response.data.data;
      } else {
        // Not a list of orders: a failed read, never an empty one.
        throw new Error('Unexpected orders response structure');
      }

      // The axios interceptor unwraps { success, data, total } to the array
      // itself, with `total` preserved as a non-enumerable property (same
      // pattern Customers.tsx relies on) — read it off whichever value above
      // actually held the array.
      const resolvedTotal = (response as any)?.total ?? (fetchedOrders as any)?.total ?? fetchedOrders.length;
      setTotal(resolvedTotal);
      setIgnoredFilters((response as any)?.ignored_filters ?? (fetchedOrders as any)?.ignored_filters ?? []);
      // A bulk action can leave this page past the end: go to the last real page, which asks again.
      const lastPage = Math.max(1, Math.ceil(resolvedTotal / pageSize));
      if (page > lastPage) { setPage(lastPage); return; }
      setOrders(fetchedOrders);
      setLoadFailed(false);
      // The channel picker and this user's scope ride the SAME response, so the
      // page never fires a second call just to know what to draw.
      const ch = (response as any)?.channels ?? (fetchedOrders as any)?.channels;
      if (Array.isArray(ch)) setChannels(ch);
      const acc = (response as any)?.channelAccess ?? (fetchedOrders as any)?.channelAccess;
      if (Array.isArray(acc)) setChannelAccess(acc);
      setSelectedIds([]);
      // Publish this page's exact sequence so Order Detail can offer
      // "Previous / Next order" through the same filters the operator is
      // looking at (lib/orderNav.ts). Purely a navigation convenience — every
      // consumer works fine without it.
      const navLabels: Record<string, string> = {};
      fetchedOrders.forEach((o) => {
        const key = o._id ?? o.id;
        if (key) navLabels[key] = o.orderId ?? o.order_id ?? '';
      });
      saveOrderNav({
        ids: fetchedOrders.map((o) => o._id ?? o.id).filter(Boolean),
        labels: navLabels,
        offset: (page - 1) * pageSize,
        limit: pageSize,
        total: resolvedTotal,
        params,
      });
    } catch (error: any) {
      if (seq !== fetchSeq.current) return;
      console.error('Failed to fetch orders:', error);
      toast({
        variant: "destructive",
        title: "Error",
        description: error?.response?.data?.message || 'Failed to load orders. Please try again.',
      });
      setOrders([]);
      setSelectedIds([]);
      setLoadFailed(true);
    } finally {
      if (seq === fetchSeq.current) setLoading(false);
    }
  };

  const handleSendToShiprocket = async (orderId: string) => {
    if (!confirm('Send this order to Shiprocket for shipment creation?')) return;
    
    setSendingToShiprocket(orderId);
    try {
      // shippingProvider is REQUIRED by the backend (express-validator
      // `body('shippingProvider').notEmpty()`) — omitting it (as this call
      // always did) 400'd on every single click, always, before the request
      // ever reached the booking logic. This button's own confirm dialog
      // already says "Send this order to Shiprocket" — it just never told
      // the backend that.
      const response = await shippingAPI.createShipment(orderId, { shippingProvider: 'shiprocket' });
      toast({
        title: "Shipment Created",
        description: `Shipment created successfully!${response.data?.shipment?.awbCode ? ` AWB: ${response.data.shipment.awbCode}` : ''}`,
      });
      fetchOrders(); 
    } catch (error: any) {
      console.error('Failed to create shipment:', error);
      toast({
        variant: "destructive",
        title: "Shipment Failed",
        description: error.response?.data?.message || 'Failed to create shipment. Please try again.',
      });
    } finally {
      setSendingToShiprocket(null);
    }
  };

  const handleConfirmOrder = async (orderId: string) => {
    if (!confirm('Confirm this order? After confirmation, you can create a shipment.')) return;
    
    setConfirmingOrder(orderId);
    try {
      await ordersAPI.confirmOrder(orderId);
      toast({ title: "Confirmed", description: 'Order confirmed successfully!' });
      fetchOrders();
    } catch (error: any) {
      toast({ variant: "destructive", title: "Error", description: error.response?.data?.message || 'Failed to confirm order.' });
    } finally {
      setConfirmingOrder(null);
    }
  };

  const handleWhatsAppClick = (phoneNumber: string) => {
    const cleanPhone = phoneNumber.replace(/\D/g, '');
    const whatsappUrl = `https://wa.me/${cleanPhone}`;
    window.open(whatsappUrl, '_blank');
  };

  const toggleSelect = (id: string, checked: boolean) => {
    setSelectedIds(prev => checked ? [...new Set([...prev, id])] : prev.filter(x => x !== id));
  };

  const exporting = !!exportProgress;
  const handleExport = async (scope: 'selected' | 'matching' | 'all' | 'invoiced', lines = false) => {
    if (exportJob.current) return;
    const job = new AbortController();
    exportJob.current = job;
    setExportProgress('Checking orders…');
    const store = getTenantApiKey();
    try {
      const selected = scope === 'selected' ? orders.filter(o => selectedIds.includes(o._id ?? o.id)) : undefined;
      if (selected && (!selected.length || selected.length !== selectedIds.length))
        throw new Error('The selection changed. Select the orders again.');
      const result = await ordersAPI.exportCsv({
        filters: scope === 'all' || selected ? {} : exportFilters(),
        selected, lines, invoicedOnly: scope === 'invoiced', signal: job.signal,
        progress: (phase, done, count) => {
          if (!job.signal.aborted) setExportProgress(phase + ' · ' + done.toLocaleString() + ' of ' + count.toLocaleString());
        },
      });
      if (job.signal.aborted || store !== getTenantApiKey()) return;
      const name = scope === 'invoiced' ? 'invoiced-orders' : 'orders';
      saveBlob(result.blob, name + '-' + new Date().toISOString().slice(0, 10) + (lines ? '-with-items' : '') + '.csv');
      toast({ title: 'Order CSV ready', description: result.orders.toLocaleString() + ' orders · ' +
        result.invoiced.toLocaleString() + ' with invoice numbers · ' + (result.orders - result.invoiced).toLocaleString() + ' without' });
    } catch (error: any) {
      if (!job.signal.aborted) toast({ variant: 'destructive', title: 'Export stopped',
        description: error?.response?.data?.message || error?.message || 'Could not export orders.' });
    } finally {
      job.abort();
      if (exportJob.current === job) { exportJob.current = null; setExportProgress(''); }
    }
  };

  // Was a coarse 4-bucket variant scheme (default/secondary/destructive/
  // outline) that couldn't distinguish e.g. 'shipped' from 'confirmed' from
  // 'processing' — now sources real per-status colors from the same palette
  // components/order/StatusBadge.tsx centralizes for every other order/
  // payment-status display in the admin.

  const anyFilter = statusFilter !== 'all' || paymentFilter !== 'all' || flagFilter !== 'all'
    || typeFilter !== 'all' || channelFilter !== 'all' || fulfilFilter !== 'all' || datePreset !== 'all' || !!search || codOver || repeatOnly
    || !!methodFilter || !!assignedTo || excludeCancelled;
  /** A filter the server applies, so the export follows it. */
  const serverFiltered = Object.keys(exportFilters()).length > 0;

  /**
   * THE TABS — where the sale came from, and which price book priced it.
   *
   * These two were dropdowns among six others, which buried the dimension staff
   * switch between most: "show me the counter", "show me the wholesale orders".
   * They are the shape of the business, so they sit on the surface.
   *
   * ⚠️ Channel and type are INDEPENDENT and both can be lit at once — a counter
   * sale to a wholesale account is `pos` AND `b2b` (migration 162 exists because
   * the two were once conflated). "All orders" is the only tab that clears both,
   * and clicking a lit tab turns just that one off, so every combination is
   * reachable in one click and none is unreachable.
   */
  const orderTabs: SegmentTab[] = React.useMemo(() => {
    const tabs: SegmentTab[] = [{
      key: 'all',
      label: 'All orders',
      on: channelFilter === 'all' && typeFilter === 'all',
      // ONE address write for both (two in one turn would undo each other).
      onPick: () => { setTypeFilter('all'); keepInAddress({ channel: 'all', type: 'all' }); },
      title: 'Every channel and both price books',
    }];

    // The price book. Only when the store actually sells B2B (module off: the Price book chip, beside Status).
    if (b2bEnabled) {
      PRICE_BOOK.forEach(([key, label], i) => {
        tabs.push({
          key: `type-${key}`,
          label,
          on: typeFilter === key,
          onPick: () => pickType(typeFilter === key ? 'all' : key),
          title: key === 'b2b'
            ? 'Orders priced from a wholesale price book, wherever they were taken'
            : 'Orders priced at retail, wherever they were taken',
          startsGroup: i === 0,
        });
      });
    }

    /**
     * The place. A staff member scoped to some channels (users.channel_access,
     * EMPTY = all) is offered only those — a tab that can only ever return an
     * empty page is worse than no tab.
     */
    const visible = channelAccess?.length
      ? channels.filter((c) => channelAccess.includes(c.code))
      : channels;
    if (visible.length > 1 || visible[0]?.code === 'books') {
      visible.forEach((c, i) => {
        tabs.push({
          key: `ch-${c.code}`,
          label: c.label,
          on: channelFilter === c.code,
          onPick: () => setChannelFilter(channelFilter === c.code ? 'all' : c.code),
          title: (c as any).description || `Orders taken through ${c.label}`,
          startsGroup: i === 0,
        });
      });
    }
    return tabs;
    // orderParams: the tabs write the address from the one they were made with, so they are made again when it changes.
  }, [channels, channelAccess, channelFilter, typeFilter, b2bEnabled, orderParams]);

  const label = <T extends string>(list: ReadonlyArray<readonly [T, string]>, v: T) => list.find(([k]) => k === v)?.[1];
  const STATUS: ReadonlyArray<readonly [string, string]> = [
    ['pending', 'Pending'], ['confirmed', 'Confirmed'], ['processing', 'Processing'], ['on_hold', 'On hold'],
    ['shipped', 'Shipped'], ['out_for_delivery', 'Out for delivery'], ['partially_delivered', 'Part delivered'],
    ['delivered', 'Delivered'], ['completed', 'Completed'], ['cancelled', 'Cancelled'],
    ['return_requested', 'Return requested'], ['returned', 'Returned'],
  ];
  const PAYMENT: ReadonlyArray<readonly [string, string]> = [
    ['completed', 'Paid'], ['pending', 'Unpaid'], ['authorized', 'Authorised'],
    ['failed', 'Failed'], ['refunded', 'Refunded'], ['partially_refunded', 'Part refunded'],
  ];
  const FULFIL: ReadonlyArray<readonly [string, string]> = [
    ['to_ship', 'To ship'], ['partial', 'Part shipped'], ['shipped', 'Shipped'],
  ];
  // (Retail/B2B moved out of the chip row and onto the tab strip — `orderTabs`.)

  return (
    <div className="space-y-4">
      <ListHeader
        title="Orders"
        purpose="Every sale, wherever it came from: the website, the counter, the bulk portal or a phone call."
        action={(canSeeChannels || canManageOrders || hasPerm('shipments.manage')) && (
          <div className="flex flex-wrap items-center gap-2">
            {canSeeChannels && <Button size="sm" variant="outline" className="h-9" asChild><Link to="/channels">Sales channels</Link></Button>}
            {hasPerm('shipments.manage') && canAccess('shipping') && (
              <Button size="sm" variant="outline" className="h-9" asChild>
                <Link to="/shipments/from-file"><FileUp className="mr-1.5 h-3.5 w-3.5" /> Ship from a file</Link>
              </Button>
            )}
            {canManageOrders && (
              <Button size="sm" className="h-9" asChild>
                <Link to="/orders/new"><FaPlus className="mr-1.5 h-3 w-3" /> New order</Link>
              </Button>
            )}
          </div>
        )}
      />

      {showFigures && (
        <OrderFigures channel={channelFilter} priceBook={typeFilter}
          channelLabel={channels.find((c) => c.code === channelFilter)?.label ?? channelFilter} />
      )}

      {/* ONE toolbar: search · every filter as a chip · columns · the ⋯ menu */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <SearchBox
            value={search}
            onChange={setSearch}
            placeholder={showBooksInvoices ? 'Order or invoice number, customer, GSTIN' : 'Order # or marketplace order no., SKU, product, customer name, email or phone'}
            label={showBooksInvoices ? 'Search orders and invoices' : 'Search orders'}
            className="w-full sm:w-96"
          />
          <div className="ml-auto flex items-center gap-2">
            <div className="relative">
              <Button variant="outline" size="sm" className="h-9 gap-1.5 text-xs"
                onClick={() => setShowColumnPicker((v) => !v)}>
                <FaTableColumns className="h-3 w-3" /> Columns
                <span className="text-ink-mute tabular-nums">({activeCols.length})</span>
              </Button>
              {showColumnPicker && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setShowColumnPicker(false)} />
                  <div className="absolute right-0 z-50 mt-1 w-60 rounded-md border border-line bg-surface-raised p-2 shadow-lg">
                    <p className="px-1 pb-1 text-xs font-medium text-ink-mute">Extra columns</p>
                    {OPTIONAL_COLUMNS.map((c) => (
                      <label key={c.key} title={c.title}
                        className="flex cursor-pointer items-center gap-2 rounded px-1 py-1.5 text-sm hover:bg-surface-2">
                        <Checkbox checked={visibleCols.includes(c.key)} onCheckedChange={() => toggleCol(c.key)} />
                        <span>{c.label}</span>
                      </label>
                    ))}
                  </div>
                </>
              )}
            </div>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" className="h-9 gap-1.5" disabled={exporting}>
                  <FaDownload className="h-3 w-3" /> Export <ChevronDown className="h-3 w-3" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-72">
                <DropdownMenuLabel className="text-xs text-ink-mute">
                  {serverFiltered ? 'Matching orders' : 'All orders'} · CSV with Invoice No
                </DropdownMenuLabel>
                <DropdownMenuItem onClick={() => handleExport('matching')} disabled={loading || search !== debouncedSearch}>
                  {serverFiltered ? 'Matching orders' : 'All orders'} ({total.toLocaleString()})
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => handleExport('invoiced')} disabled={loading || search !== debouncedSearch}>
                  Only orders with an invoice number
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => handleExport('matching', true)} disabled={loading || search !== debouncedSearch}>
                  With item lines and prices
                </DropdownMenuItem>
                {serverFiltered && <DropdownMenuItem onClick={() => handleExport('all')}>
                  All orders across filters
                </DropdownMenuItem>}
                <DropdownMenuSeparator />
                {/* Exporting the SELECTION lives on the bulk bar, where the
                    selection is — one place per action, not two. */}
                <DropdownMenuItem onClick={() => setShowErpExport(true)}>
                  <FaFileExcel className="mr-2 h-3 w-3" /> For the ERP (Excel)
                </DropdownMenuItem>
                {canManageOrders && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={() => setShowRecoverPayment(true)}>
                      <FaSearchDollar className="mr-2 h-3 w-3" /> Recover a payment
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>

        {/* WHERE it came from and WHICH price book — on the surface, not in a
            dropdown. Channel and type are separate groups: both can be lit. */}
        <SegmentTabs tabs={orderTabs} ariaLabel="Filter orders by channel and price book" />

        <div className="flex flex-wrap items-center gap-1.5">
          <MenuChip name="Status"
            value={label(STATUS, statusFilter) ?? (statusFilter !== 'all' ? statusFilter.replace(/_/g, ' ') : undefined)} options={STATUS}
            current={statusFilter} onPick={(v) => {
              const status = v ?? 'all';
              setStatusFilter(status);
              keepInAddress({ status, from: dates.from, to: dates.to });
            }} />
          <MenuChip name="Date"
            value={datePreset === 'custom'
              ? rangeLabel({ from: dates.from || undefined, to: dates.to || undefined })
              : datePreset !== 'all' ? DASHBOARD_PRESETS.find((x) => x.key === datePreset)?.label : undefined}
            options={DASHBOARD_PRESETS.map((x) => [x.key, x.label] as const)}
            current={datePreset} onPick={(v) => keepInAddress({ status: statusFilter, ...pickDate(v ?? 'all') })} />
          {/* A link can open the list at a price book (order_type) while the B2B module is off and its tabs are
              hidden: the filter then shows here, and can be cleared, never a hidden filter (review 1 N11). */}
          {modulesLoaded && !b2bEnabled && typeFilter !== 'all' && (
            <MenuChip name="Price book" value={label(PRICE_BOOK, typeFilter)} options={PRICE_BOOK}
              current={typeFilter} onPick={(v) => pickType(v === 'retail' || v === 'b2b' ? v : 'all')}
              hint="A link opened the list at this price book. Pick it again to see both." />
          )}
          <MenuChip name="Payment"
            value={label(PAYMENT, paymentFilter) ?? (paymentFilter !== 'all' ? paymentFilter.replace(/_/g, ' ') : undefined)}
            options={PAYMENT} current={paymentFilter} onPick={(v) => pickPayment(v ?? 'all')} />
          {/* Link-only filters (ORDERS-PANEL-2): shown while on, never a hidden filter; picking it again clears it. */}
          {methodFilter && (
            <MenuChip name="Paid by" value={paymentLabel(methodFilter)} options={[[methodFilter, paymentLabel(methodFilter)]]}
              current={methodFilter} onPick={(v) => pickMethod(v ?? '')}
              hint="A figure opened the list at this way of paying. Pick it again to see every way." />
          )}
          {assignedTo && (
            <MenuChip name="Desk" value="one person" options={[[assignedTo, 'One person']]}
              current={assignedTo} onPick={(v) => pickAssigned(v ?? '')}
              hint="Sales and Team opened the orders on one person's desk. Pick it again to see every desk." />
          )}
          <MenuChip name="Fulfilment" value={label(FULFIL, fulfilFilter)} options={FULFIL}
            current={fulfilFilter} onPick={(v) => setFulfilFilter((v ?? 'all') as FulfilChoice)}
            hint="Worked out from the shipments on each order. To ship leaves out cancelled orders and orders brought in from an earlier system." />
          <FilterChip on={flagFilter === 'flagged'} tone="warn"
            onClick={() => setFlagFilter(flagFilter === 'flagged' ? 'all' : 'flagged')}>Flagged</FilterChip>
          <FilterChip on={flagFilter === 'po'}
            onClick={() => setFlagFilter(flagFilter === 'po' ? 'all' : 'po')}>Has a customer PO</FilterChip>
          <FilterChip on={codOver} tone="bad" onClick={() => setCodOver((v) => !v)}>COD sent above due</FilterChip>
          <FilterChip on={repeatOnly} tone="good" onClick={() => setRepeatOnly((v) => !v)}>Repeat customers</FilterChip>
          {excludeCancelled && (
            <FilterChip on onClick={() => setExcludeCancelled(false)}>Cancelled left out</FilterChip>
          )}
          {anyFilter && (
            <Button size="sm" variant="ghost" className="h-7 px-2 text-xs text-ink-soft" onClick={clearFilters}>
              Clear all
            </Button>
          )}
        </div>

        <SavedViewBar views={views} current={currentView} onApply={applyView}
          onSave={saveView} onRemove={removeView} />

        {ignoredFilters.length > 0 && !loading && (
          <p role="status" className="text-xs text-warn-ink">
            The server cannot apply this yet: {ignoredFilters.map((k) => NEWER_FILTER_WORDS[k] ?? k).join(', ')}.
            The list shows orders without it.
          </p>
        )}

        {!!channelAccess?.length && (
          <p className="text-xs text-warn-ink">
            You work orders from {channelAccess.length === 1 ? 'one channel' : `${channelAccess.length} channels`} only.
            Other channels' orders are not shown.
          </p>
        )}
      </div>

      {showBooksInvoices && (
        <>
          <BooksInvoices key={JSON.stringify([debouncedSearch, dates.from, dates.to])}
            search={debouncedSearch} from={dates.from} to={dates.to} />
          <h2 className="text-sm font-semibold">Books orders</h2>
        </>
      )}

      {exporting && <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm">
        <span className="tabular-nums">{exportProgress}</span>
        <Button variant="outline" size="sm" onClick={() => {
          exportJob.current?.abort(); exportJob.current = null; setExportProgress('');
        }}>Cancel export</Button>
      </div>}

      {/* What you can DO with a selection. Sits between the filters and the
          table, so it appears exactly where the ticked rows are. */}
      <OrderBulkBar
        rows={orders}
        selectedIds={selectedIds}
        onClear={() => setSelectedIds([])}
        onDone={fetchOrders}
        canManageOrders={canManageOrders}
        canManageShipments={canAccess('shipping') && canManageShipments}
        onExportSelected={() => handleExport('selected')}
        onExportSelectedLines={() => handleExport('selected', true)}
        offerCancel
        exporting={exporting}
        staff={assignableStaff}
      />

      <div className="w-0 min-w-full overflow-x-auto rounded-md border border-line bg-surface">
        <Table>
          {/* `bg-surface` is not decoration: shadcn's TableHeader carries a built-in
              `bg-muted/60`, and only a later bg-* class beats it through twMerge. */}
          <TableHeader className="bg-surface border-b border-line">
            <TableRow>
              <TableHead className="w-10 px-3 py-2.5">
                <Checkbox
                  checked={orders.length > 0 && selectedIds.length === orders.length}
                  aria-label="Select every order on this page"
                  onCheckedChange={(checked: boolean | "indeterminate") =>
                    setSelectedIds(checked ? orders.map(o => o._id) : [])}
                />
              </TableHead>
              <TableHead className="px-3 py-2.5 font-semibold text-ink-soft">Order</TableHead>
              <TableHead className="px-3 py-2.5 font-semibold text-ink-soft">Placed</TableHead>
              <TableHead className="px-3 py-2.5 font-semibold text-ink-soft">Type</TableHead>
              <TableHead className="px-3 py-2.5 font-semibold text-ink-soft">Customer</TableHead>
              <TableHead className="px-3 py-2.5 font-semibold text-ink-soft">City</TableHead>
              <TableHead className="px-3 py-2.5 font-semibold text-ink-soft">State</TableHead>
              <TableHead className="px-3 py-2.5 text-right font-semibold text-ink-soft">Amount</TableHead>
              {activeCols.map((c) => (
                <TableHead key={c.key} title={c.title}
                  className={`px-3 py-2.5 font-semibold text-ink-soft ${c.align === 'right' ? 'text-right' : c.align === 'center' ? 'text-center' : ''}`}>
                  {c.label}
                </TableHead>
              ))}
              <TableHead className="px-3 py-2.5 font-semibold text-ink-soft">Payment</TableHead>
              <TableHead className="px-3 py-2.5 font-semibold text-ink-soft">Status</TableHead>
              <TableHead className="px-3 py-2.5 text-right font-semibold text-ink-soft">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {loadFailed ? (
              <TableRow>
                <TableCell colSpan={columnCount} className="h-40 px-3 py-6">
                  {/* Narrow and on the left, so Try again stays in view when the table is wider than the screen. */}
                  <div className="max-w-md">
                    <ErrorNotice
                      message={loading ? 'Loading the order list again…' : 'The order list could not be loaded.'}
                      onRetry={loading ? undefined : fetchOrders}
                    />
                  </div>
                </TableCell>
              </TableRow>
            ) : loading ? (
              Array.from({ length: 8 }).map((_, i) => (
                <TableRow key={`sk-${i}`}>
                  <TableCell colSpan={columnCount} className="px-3 py-3">
                    <div className="h-4 w-full animate-pulse rounded bg-surface-2" />
                  </TableCell>
                </TableRow>
              ))
            ) : orders.length === 0 ? (
              <TableRow>
                <TableCell colSpan={columnCount} className="h-40 text-center">
                  <p className="text-sm font-medium text-ink">
                    {showBooksInvoices ? 'No matching Books orders' : total === 0 && !anyFilter ? 'No orders yet' : 'Nothing matches those filters'}
                  </p>
                  <p className="mt-1 text-xs text-ink-soft">
                    {total === 0 && !anyFilter
                      ? 'The first sale from the website, the counter or a phone call will land here.'
                      : 'Clear a chip above, or search by order number (ours or the marketplace\'s), SKU, name, email or phone.'}
                  </p>
                  {anyFilter && (
                    <Button size="sm" variant="outline" className="mt-2" onClick={clearFilters}>Clear the filters</Button>
                  )}
                </TableCell>
              </TableRow>
            ) : (
              orders.map((order) => {
                const phone = order.shippingAddress?.mobileNumber;
                const b2b = (order.orderType ?? order.order_type) === 'b2b';
                const tier = order.b2bTier ?? order.b2b_tier;
                const channelCode = order.salesChannel ?? order.sales_channel;
                // MKT-FILES-22DEC: a marketplace order keeps our number and shows the channel's own beside it.
                const channelNo: string | undefined = order.channelOrderNo ?? order.channel_order_no ?? undefined;
                const poRef: string | undefined = order.po_ref ?? order.poRef ?? undefined;
                const canConfirm = canManageOrders && order.orderStatus === 'pending';
                // An unpaid prepaid order waits for its money; one on the buyer's approved credit does not (B2B-SHIP-1).
                const confirmBlocked = confirmWaitsForPayment(order);
                const canShip = canAccess('shipping') && canManageShipments
                  && (order.orderStatus === 'confirmed' || order.orderStatus === 'processing');
                const flagged = order.isFlagged ?? order.is_flagged;
                // GT-1058: this order's place among its buyer's orders here (1 = their first).
                const buyerSeq = num(order.customerOrderSeq ?? order.customer_order_seq);
                // Why it needs a person. The list row carries the flag's words; a hold's own
                // reason shows here only once the row carries it too.
                const why: string | undefined = (order.orderStatus === 'on_hold' ? order.holdReason ?? order.hold_reason : undefined)
                  || (flagged ? order.flagReason ?? order.flag_reason : undefined)
                  || undefined;
                return (
                  <TableRow key={order._id} className="group hover:bg-surface-2">
                    <TableCell className="px-3 py-2.5">
                      <Checkbox
                        checked={selectedIds.includes(order._id)}
                        aria-label={`Select order ${order.orderId ?? ''}`}
                        onCheckedChange={(checked: boolean | "indeterminate") => toggleSelect(order._id, checked as boolean)}
                      />
                    </TableCell>
                    <TableCell className="px-3 py-2.5">
                      <Link to={`/orders/${order._id}`}
                        className="whitespace-nowrap font-medium tabular-nums text-ink hover:underline">
                        {order.orderId || order._id?.substring(0, 8).toUpperCase()}
                      </Link>
                      {channelNo && (
                        <div className="whitespace-nowrap text-[11px] tabular-nums text-ink-soft">
                          {channelWords(channelCode, channels.find(c => c.code === channelCode)?.label).orderNo} {channelNo}
                        </div>
                      )}
                      <div className="mt-0.5 flex flex-wrap gap-1">
                        {channelCode && channelCode !== 'online_store' && (
                          <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
                            {channels.find(c => c.code === channelCode)?.label ?? channelCode}
                          </Badge>
                        )}
                        {flagged && (
                          <Badge variant="outline" className="border-bad bg-bad-bg px-1.5 py-0 text-[10px] text-bad-ink" title={why}>Flagged</Badge>
                        )}
                        {/Source:\s*Bulk Order Platform/i.test(String(order.notes ?? '')) && (
                          <Badge variant="outline" className="border-warn bg-warn-bg px-1.5 py-0 text-[10px] text-warn-ink">Bulk platform</Badge>
                        )}
                        {poRef && (
                          <Badge variant="outline" className="border-info bg-info-bg px-1.5 py-0 text-[10px] text-info-ink"
                            title="The buyer's purchase-order reference">PO {poRef}</Badge>
                        )}
                      </div>
                      {why && <p className="mt-0.5 max-w-[12rem] truncate text-[11px] text-bad-ink" title={why}>{why}</p>}
                    </TableCell>
                    <TableCell className="whitespace-nowrap px-3 py-2.5 text-sm tabular-nums text-ink-soft">
                      <div>{formatDate(order.createdAt ?? order.created_at, 'dd MMM yyyy', '—')}</div>
                      <div className="text-xs text-ink">{formatDate(order.createdAt ?? order.created_at, 'hh:mm a', '')}</div>
                    </TableCell>
                    <TableCell className="px-3 py-2.5">
                      {b2b ? (
                        <Badge variant="outline" className="whitespace-nowrap border-info bg-info-bg px-1.5 py-0 text-[10px] text-info-ink">
                          B2B{tier ? `, ${tier}` : ''}
                        </Badge>
                      ) : (
                        <span className="text-xs text-ink-soft">Retail</span>
                      )}
                    </TableCell>
                    <TableCell className="px-3 py-2.5">
                      <div className="font-medium text-ink">{order.shippingAddress?.fullName || 'Unknown customer'}</div>
                      {buyerSeq > 1 && <RepeatBadge title={`${ordinal(buyerSeq)} order from this customer`} />}
                      {phone && (
                        /* The number IS the WhatsApp link, as it always was — one click, always visible. */
                        <button type="button" onClick={() => handleWhatsAppClick(phone)}
                          title="Open WhatsApp" aria-label={`Message ${phone} on WhatsApp`}
                          className="mt-0.5 flex items-center gap-1 text-xs font-medium tabular-nums text-info-ink hover:underline">
                          <FaWhatsapp size={13} className="text-good" />
                          {phone}
                        </button>
                      )}
                    </TableCell>
                    <TableCell className="px-3 py-2.5 text-sm">{order.shippingAddress?.city?.trim() || '—'}</TableCell>
                    <TableCell className="px-3 py-2.5 text-sm">{order.shippingAddress?.state?.trim() || '—'}</TableCell>
                    <TableCell className="whitespace-nowrap px-3 py-2.5 text-right font-medium tabular-nums text-ink">
                      {fmtRupees(order.total || 0)}
                      {(() => {
                        const cur = String(order.currency ?? '').toUpperCase();
                        const pm = order.presentmentTotalMinor ?? order.presentment_total_minor;
                        const mkt = order.market_code || order.marketCode;
                        const country = countryMark(order.ship_country || order.shipCountry || mkt);
                        const foreign = !!cur && cur !== 'INR';
                        if (!foreign && !country) return null;
                        return (
                          <div className="mt-0.5 text-[11px] font-normal text-ink-soft">
                            {foreign && <span>{pm != null ? `≈ ${fmtCurrencyMinor(pm, cur)}` : cur}</span>}
                            {country && <span className="ml-1 uppercase">{country}</span>}
                          </div>
                        );
                      })()}
                    </TableCell>
                    {activeCols.map((c) => (
                      <TableCell key={c.key}
                        className={`px-3 py-2.5 text-sm ${c.align === 'right' ? 'text-right tabular-nums' : c.align === 'center' ? 'text-center' : ''}`}>
                        {c.cell(order)}
                      </TableCell>
                    ))}
                    <TableCell className="px-3 py-2.5">
                      <div className="flex flex-col items-start gap-0.5">
                        <span className="text-[11px] font-semibold text-ink-soft">
                          {order.paymentMethod === 'cod' ? 'COD' : 'Prepaid'}
                        </span>
                        <Badge variant="outline" className={`rounded-sm border-transparent px-1.5 py-0 text-[10px] font-bold uppercase ${getStatusColorClass('payment', order.paymentStatus)}`}>
                          {String(order.paymentStatus ?? '').replace(/_/g, ' ')}
                        </Badge>
                      </div>
                    </TableCell>
                    <TableCell className="px-3 py-2.5">
                      <Badge variant="outline" className={`whitespace-nowrap border-transparent text-[11px] font-bold uppercase ${getStatusColorClass('order', order.orderStatus)}`}>
                        {String(order.orderStatus ?? '').replace(/_/g, ' ')}
                      </Badge>
                    </TableCell>
                    <TableCell className="px-3 py-2.5 text-right">
                      {/* The row's actions stay IN the row, as they always did: confirm a
                          pending order, send a confirmed one to Shiprocket, open it. */}
                      <div className="isolate flex items-center justify-end gap-2">
                        {canConfirm && (
                          <Button
                            variant="default"
                            size="sm"
                            title={confirmBlocked ? 'Confirm (waiting for payment)'
                              : isOnApprovedCredit(order) && order.paymentStatus !== 'completed' ? 'Confirm order (on credit, due by the buyer\'s terms)'
                              : 'Confirm order'}
                            aria-label={`Confirm order ${order.orderId ?? ''}`}
                            className="h-8 w-8 shrink-0 rounded-full p-0"
                            onClick={() => handleConfirmOrder(order._id)}
                            disabled={confirmingOrder === order._id || confirmBlocked}
                          >
                            {confirmingOrder === order._id ? (
                              <span className="h-4 w-4 animate-spin rounded-full border-b-2 border-current" />
                            ) : (
                              <FaCheckCircle size={14} />
                            )}
                          </Button>
                        )}
                        {canShip && (
                          <Button
                            variant="secondary"
                            size="sm"
                            className="h-8 gap-1.5 px-3"
                            onClick={() => handleSendToShiprocket(order._id)}
                            disabled={sendingToShiprocket === order._id}
                          >
                            <FaTruck size={12} />
                            <span className="hidden sm:inline">
                              {sendingToShiprocket === order._id ? 'Sending…' : 'Shiprocket'}
                            </span>
                          </Button>
                        )}
                        <Button variant="outline" size="sm" className="h-8 px-3" asChild>
                          <Link to={`/orders/${order._id}`}>
                            <FaEye className="mr-1.5 h-3.5 w-3.5 text-ink-mute" />
                            View
                          </Link>
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>

      {/* The count lives here, where the rows are, never as prose under the title. The pager (the
          shared kit one) carries the count, the rows per page and "Go to page"; with fewer orders
          than the smallest page it is just the count. */}
      <div className="space-y-1 text-sm text-ink-soft">
        {total > PAGE_SIZES[0] ? (
          <Pagination
            page={page}
            pageSize={pageSize}
            total={total}
            onPage={(n) => { if (!loading) setPage(n); }}
            onPageSize={changePageSize}
            pageSizeOptions={PAGE_SIZES}
            jump
            className="px-0 text-ink-soft"
          />
        ) : !loadFailed && (
          <div className="tabular-nums">
            {total > 0 ? `Showing 1 to ${total.toLocaleString('en-IN')} of ${total.toLocaleString('en-IN')}` : 'No orders'}
          </div>
        )}
      </div>

      <RecoverPaymentModal
        isOpen={showRecoverPayment}
        onClose={() => setShowRecoverPayment(false)}
        onRecovered={fetchOrders}
      />
      <ErpExportModal
        isOpen={showErpExport}
        onClose={() => setShowErpExport(false)}
        canManage={canManageOrders}
      />
    </div>
  );
};

export default Orders;
