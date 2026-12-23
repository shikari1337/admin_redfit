import type { AreaFigure } from './AreaFigures';
import { isMoney, minorToMajor } from '@/lib/v2/money';

/**
 * The one reader of the area panels (ADMIN-BUILD-1, lane AREA-READER-1 for L4 and L5): payments, catalogue, customers,
 * channels, messaging and content (insights AreaPanelView, apps/insights/core/src/views.rs, built by
 * domain/areas.rs). They arrive through the generic panel row (lib/v2/areas/dashboard.ts `/analytics/panels/:panel`),
 * which leaves them as they came: `{panel, range, figures: [...], groups: [...]}`.
 *
 * A figure is a count (`count`, the rows behind it) and, when it is money, the exact sum of those rows per currency,
 * the store's currency first (`money`). The v2 boundary turns every Money into its major unit number
 * (lib/v2/money.ts moneyToMajorDeep, decimal exact), so `money[0]` is the store's figure in rupees for an Indian store.
 * `ranged` is false for a standing figure the dates do not change: it has no change against the previous period.
 * `opens` names the list behind the figure (its API path and filter, in that list's own query words) and whether the
 * list then holds exactly those rows (`exact`).
 *
 *   const dates = useDateRange('30d');
 *   const panel = useAreaPanel<AreaPanelAnswer>('catalogue', dates.range);
 *   const tile = areaTile(panel.now, panel.before, 'active', { label: 'Shown on the store' });
 *   <AreaFigures dates={dates} loading={panel.loading} error={panel.error} status={panel.status} figures={[tile]} />
 */

export type AreaMoney = number | string | { minor: number | string; currency: string };

export interface AreaFilterWord { name: string; value: string }

export interface AreaOpens {
  /** The list's API path, e.g. /api/v2/commerce/products. */
  list: string;
  /** The list's own query words that narrow it to the figure's rows, in order. */
  filter: AreaFilterWord[];
  /** The list with this filter holds exactly the figure's rows (false: those rows among others). */
  exact: boolean;
}

export interface AreaPanelFigure {
  key: string;
  /** A channel connection's own name on a group row keyed by its id; else null. */
  label?: string | null;
  count: number;
  /** Empty for a count; for money, one sum per currency, the store's currency first. */
  money: AreaMoney[];
  ranged: boolean;
  opens: AreaOpens;
}

export interface AreaPanelGroup { key: string; figures: AreaPanelFigure[] }

export interface AreaPanelAnswer {
  panel: string;
  range?: { from?: string | null; to?: string | null } | null;
  figures: AreaPanelFigure[];
  groups?: AreaPanelGroup[];
}

/**
 * The admin screen of each list a figure can open, and how each of that list's API filter words is said in the
 * screen's address. A word a screen cannot say is left out: a figure whose filter has such a word gets no link, so a
 * link never opens a list wider than its figure says. Add a list here when its screen reads the words from the address.
 */
interface ListRoute {
  to: string;
  words: Record<string, (value: string) => [string, string] | null>;
  /**
   * Address words this screen fills with its own default when they are missing (a date range): when the figure's
   * filter does not set one, the link writes it empty, which the screen reads as no limit. Only for such a screen.
   */
  blankWhenAbsent?: string[];
  /**
   * Address words the screen needs whatever the figure says (a tab that holds the list), written first, so the
   * screen stays on that list when its filters are cleared there. Only for such a screen.
   */
  fixed?: Record<string, string>;
}

const same = (name: string) => (value: string): [string, string] => [name, value];

/** The orders list's API path (commerce `GET /api/v2/commerce/orders`), its row below. */
export const AREA_ORDERS_LIST = '/api/v2/commerce/orders';
/** The returns desk's API path (commerce `GET /api/v2/commerce/returns`), its row below. */
export const AREA_RETURNS_LIST = '/api/v2/commerce/returns';

export const AREA_LIST_ROUTES: Record<string, ListRoute> = {
  // pages/Products.tsx: status=active|inactive is the list's active=true|false, featured=yes its featured=true.
  '/api/v2/commerce/products': {
    to: '/products',
    words: {
      active: (v) => (v === 'true' ? ['status', 'active'] : v === 'false' ? ['status', 'inactive'] : null),
      featured: (v) => (v === 'true' ? ['featured', 'yes'] : null),
    },
  },
  // pages/Orders.tsx: from and to are the days placed (store days), as the panel's own window; status and channel in
  // the list's own words (status, from and to are read from the address once lane L4 ORDERS-1 merges). payment_status,
  // payment_method (the order's own word, cod or prepaid) and assigned_to (one person's desk) are read from the address
  // too (ORDERS-PANEL-2, commerce order_desk read.rs ListQuery).
  [AREA_ORDERS_LIST]: {
    to: '/orders',
    words: {
      from: same('from'), to: same('to'), status: same('status'), channel: same('channel'), order_type: same('order_type'),
      payment_status: same('payment_status'), payment_method: same('payment_method'), assigned_to: same('assigned_to'),
    },
  },
  // pages/panels/Refunds.tsx: the refund queue's own words status, from and to (commerce api/refunds ListQuery, by the
  // day a refund was raised), read from the address on every arrival (REFUNDS-LINK-1).
  '/api/v2/commerce/refunds': {
    to: '/panel/orders/refunds',
    words: { status: same('status'), from: same('from'), to: same('to') },
  },
  // pages/Returns.tsx: from and to, the store days a return was raised (commerce api/returns ListQuery), read from the
  // address on every arrival (ORDERS-PANEL-2). Its status tabs are not read from the address, so a status gives no link.
  [AREA_RETURNS_LIST]: {
    to: '/returns',
    words: { from: same('from'), to: same('to') },
  },
  // pages/Customers.tsx: activity ordered|never|once|repeat and kind b2b|retail, the list's own words
  // (commerce api/shoppers/customers.rs:113 to 121), read from the address once lane L6 CUSTOMERS-1 merges.
  '/api/v2/commerce/customers': {
    to: '/customers',
    words: { activity: same('activity'), kind: same('kind') },
  },
  // pages/payments/Payments.tsx (KEYS :25, read through useUrlFilters): the ledger's own TransactionsQuery words
  // (payments api/store.rs:82 to :101), by capture day.
  '/api/v2/payments/store/transactions': {
    to: '/panel/orders/payments',
    words: {
      from: same('from'), to: same('to'), status: same('status'), recon_status: same('recon_status'),
      method: same('method'), source: same('source'),
    },
    // The page fills a missing from or to with the last 30 days (common.tsx:92, :107 to :108); an empty one is no
    // limit (kept as '' there, dropped by data.ts params :349, none on the server, store.rs:113 to :124). A figure
    // for all time carries neither, so its link says both empty and opens every payment it counts.
    blankWhenAbsent: ['from', 'to'],
  },
  // pages/Channels.tsx: every connection, no filter. The SKU mappings list has no screen address: no row, no link.
  '/api/v2/commerce/channels': { to: '/channels', words: {} },
  // pages/messaging/Notifications.tsx (lane L10 MARKETING-1): these words open its Sent log of every channel
  // (components/messaging/SentLog.tsx with `addressed`), the message log's own ListQuery words (comms
  // api/dispatches.rs: one status, one channel, from and to as store days).
  '/api/v2/comms/dispatches': {
    to: '/messaging/notifications',
    words: { status: same('status'), channel: same('channel'), from: same('from'), to: same('to') },
    fixed: { tab: 'log' },
  },
};

const asList = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

/** The headline figure keyed `key`; null when the answer has none (not read yet, or not answered to this role). */
export function areaFigureOf(answer: AreaPanelAnswer | null | undefined, key: string): AreaPanelFigure | null {
  return asList<AreaPanelFigure>(answer?.figures).find((f) => f?.key === key) ?? null;
}

/** The breakdown keyed `key`, most rows first; null when the answer has none. */
export function areaGroupOf(answer: AreaPanelAnswer | null | undefined, key: string): AreaPanelGroup | null {
  return asList<AreaPanelGroup>(answer?.groups).find((g) => g?.key === key) ?? null;
}

/** A figure is money when it carries a sum. */
export const isMoneyFigure = (f: AreaPanelFigure | null | undefined): boolean => asList(f?.money).length > 0;

/** The store's own sum of a money figure (its first entry), in major units; null for a count. */
export function storeMoneyOf(f: AreaPanelFigure | null | undefined): number | null {
  const m = asList<AreaMoney>(f?.money)[0];
  if (m === undefined || m === null) return null;
  if (isMoney(m)) return minorToMajor(m.minor, m.currency);
  const n = typeof m === 'number' ? m : Number(m);
  return Number.isFinite(n) ? n : null;
}

/** The admin link of a figure's list, filtered to its rows; undefined when the screen cannot say every filter word. */
export function areaLink(opens: AreaOpens | null | undefined): string | undefined {
  if (!opens) return undefined;
  const route = AREA_LIST_ROUTES[opens.list];
  if (!route) return undefined;
  const qs = new URLSearchParams(route.fixed ?? {});
  for (const w of asList<AreaFilterWord>(opens.filter)) {
    const say = route.words[w?.name]?.(String(w?.value ?? ''));
    if (!say) return undefined;
    qs.set(say[0], say[1]);
  }
  for (const word of route.blankWhenAbsent ?? []) if (!qs.has(word)) qs.set(word, '');
  const tail = qs.toString();
  return tail ? `${route.to}?${tail}` : route.to;
}

/**
 * The admin link of `list` narrowed by `words` and the days of `range` (areaLink), for a figure the screen works out
 * itself from a panel that names no list (the orders panel's summary): undefined when the screen cannot say a word.
 */
export function areaListAt(list: string, range: { from?: string; to?: string }, words: AreaFilterWord[]): string | undefined {
  return areaLink({
    list,
    filter: [
      ...words,
      ...(range.from ? [{ name: 'from', value: range.from }] : []),
      ...(range.to ? [{ name: 'to', value: range.to }] : []),
    ],
    exact: true,
  });
}

export interface AreaTile extends AreaFigure {
  /** The list the link opens holds exactly the figure's rows (false: among others; say so in the label's (i)). */
  exact: boolean;
}

/**
 * One AreaFigures tile from a panel figure, now and the previous period. The value is the money (the store's sum)
 * for a money figure, else the count, or pass `show: 'count'` for the rows of a money figure. The change is worked
 * out only for a ranged figure; a standing one has none. The link is the figure's own list (areaLink), unless
 * `to` is given (null: no link).
 */
export function areaTile(
  now: AreaPanelAnswer | null | undefined,
  before: AreaPanelAnswer | null | undefined,
  key: string,
  opts: Omit<AreaFigure, 'key' | 'value' | 'previous' | 'kind' | 'to'> & { show?: 'count' | 'money'; to?: string | null },
): AreaTile {
  const { show, to, ...rest } = opts;
  const f = areaFigureOf(now, key);
  const b = areaFigureOf(before, key);
  const money = show !== 'count' && (isMoneyFigure(f) || (!f && isMoneyFigure(b)));
  const read = (x: AreaPanelFigure | null) => (x ? (money ? storeMoneyOf(x) : x.count) : null);
  return {
    ...rest,
    key,
    value: read(f),
    previous: f?.ranged ? read(b) : null,
    kind: money ? 'money' : 'count',
    to: to === null ? undefined : to ?? areaLink(f?.opens),
    exact: f?.opens?.exact !== false,
  };
}
