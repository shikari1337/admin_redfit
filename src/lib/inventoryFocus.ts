/**
 * Product focus (INV-FOCUS-1, owner 23 Dec 2026: "make it centric to the use case ... reordering, low moving, dead
 * stock and multi filters ... product views, product search, search to click, so we can focus on product which
 * actually matters").
 *
 * ONE place for the contract (growcord-rs .runs/INV-FOCUS-1/CONTRACT.md): the answer types of the three insights
 * routes, the thresholds (knobs) with their ranges and defaults, the store setting `inventoryFocus` that keeps them,
 * the nine focus groups and three search groups with their names, labels and colours, and the few words every
 * screen prints about them. The Stock desk, Product focus, Reorder, Stock levels and Batches all read from here.
 *
 * The routes (admin paths, rows in lib/v2/areas/dashboard.ts):
 *   GET /analytics/panels/inventory/focus           one row per active SKU, its focus group, counts per group
 *   GET /analytics/panels/inventory/focus/:sku      one product: daily figures, the search words, its lots
 *   GET /analytics/panels/inventory/search-demand   search words with visits, nothing found, opened
 */
import { useCallback, useMemo, useRef, useState } from 'react';
import { api, settingsRegistryAPI } from '../services/api';
import { payload } from './unwrap';
import { fmtRupees } from './money';
import { fmtBucket } from '../components/panelAnalytics/vizTheme';
import { isoDaysFromToday, todayIso } from '../utils/date';
import type { Tone } from '../components/erp/StatusChip';

/* ── Groups ─────────────────────────────────────────────────────────────── */

/** In the order the server applies them: a product is in the FIRST that fits. */
export const FOCUS_GROUPS = [
  'wanted_out', 'reorder', 'expiring', 'seen_not_bought', 'dead', 'slow', 'not_seen', 'fast', 'steady',
] as const;
export type FocusGroup = typeof FOCUS_GROUPS[number];

export const SEARCH_GROUPS = ['nothing_found', 'not_opened', 'works'] as const;
export type SearchGroup = typeof SEARCH_GROUPS[number];

export const isFocusGroup = (v: unknown): v is FocusGroup => (FOCUS_GROUPS as readonly string[]).includes(String(v));
export const isSearchGroup = (v: unknown): v is SearchGroup => (SEARCH_GROUPS as readonly string[]).includes(String(v));

/* ── Thresholds ─────────────────────────────────────────────────────────── */

export interface FocusKnobs {
  window_days: number;
  cover_days: number;
  target_days: number;
  slow_days: number;
  dead_days: number;
  expiry_days: number;
  seen_min_visits: number;
  fast_top: number;
  open_below_pct: number;
}
export type KnobKey = keyof FocusKnobs;

export interface KnobSpec {
  key: KnobKey;
  /** The field of the store setting `inventoryFocus`. */
  setting: string;
  label: string;
  help: string;
  min: number;
  max: number;
  def: number;
  unit: string;
}

/** The contract's knobs: range and default. The server refuses a value out of range, naming the field. */
export const KNOBS: readonly KnobSpec[] = [
  { key: 'window_days', setting: 'windowDays', label: 'Days counted', unit: 'days', min: 7, max: 90, def: 30,
    help: 'Finished days counted for sales, visits and searches. Today is never counted.' },
  { key: 'cover_days', setting: 'coverDays', label: 'Reorder when stock lasts under', unit: 'days', min: 1, max: 120, def: 14,
    help: 'A product that sells goes to Reorder now when its stock lasts fewer days than this.' },
  { key: 'target_days', setting: 'targetDays', label: 'Suggested units buy', unit: 'days of sales', min: 1, max: 180, def: 30,
    help: 'Suggested units are this many days of sales, less the stock you have, rounded up.' },
  { key: 'slow_days', setting: 'slowDays', label: 'Slow when stock lasts over', unit: 'days', min: 30, max: 365, def: 90,
    help: 'A product that sells is Slow when its stock lasts more days than this.' },
  { key: 'dead_days', setting: 'deadDays', label: 'Dead after no sale for', unit: 'days', min: 30, max: 365, def: 90,
    help: 'A product in stock is Dead when it has not sold for this many days. Every order ever placed counts.' },
  { key: 'expiry_days', setting: 'expiryDays', label: 'Check lots expiring within', unit: 'days', min: 7, max: 365, def: 90,
    help: 'Lots expiring within this many days are checked against what sells before they expire.' },
  { key: 'seen_min_visits', setting: 'seenMinVisits', label: 'Seen, not bought from', unit: 'visits', min: 1, max: 100000, def: 20,
    help: 'A product in stock with at least this many visits and no sale is Seen, not bought.' },
  { key: 'fast_top', setting: 'fastTop', label: 'Fast sellers are the top', unit: 'products', min: 1, max: 1000, def: 50,
    help: 'This many best sellers by units count as Fast, when nothing above applies to them.' },
  { key: 'open_below_pct', setting: 'openBelowPct', label: 'Search rarely opened under', unit: '% of visits', min: 1, max: 100, def: 20,
    help: 'Search words whose results fewer visits than this share opened count as Shown, rarely opened.' },
];

export const DEFAULT_KNOBS: FocusKnobs = Object.fromEntries(KNOBS.map((k) => [k.key, k.def])) as unknown as FocusKnobs;

/** The day choices the page offers at once; any other saved value is offered too. */
export const WINDOW_CHOICES = [7, 30, 90] as const;

/** A whole number inside the knob's range; anything unreadable is its default. */
export function clampKnob(spec: KnobSpec, v: unknown): number {
  const n = Math.round(Number(v));
  if (v === null || v === undefined || v === '' || !Number.isFinite(n)) return spec.def;
  return Math.min(spec.max, Math.max(spec.min, n));
}

export function cleanKnobs(k: Partial<Record<KnobKey, unknown>>): FocusKnobs {
  return Object.fromEntries(KNOBS.map((s) => [s.key, clampKnob(s, k[s.key])])) as unknown as FocusKnobs;
}

/**
 * Only the knobs that can be read and sit in range (an answer's `knobs`, a form). A knob left out stays out, so the
 * server goes on using the store's saved value for it.
 */
export function partialKnobs(raw: unknown): Partial<FocusKnobs> {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const out: Partial<FocusKnobs> = {};
  for (const s of KNOBS) {
    const v = o[s.key];
    if (v === null || v === undefined || v === '' || !Number.isFinite(Number(v))) continue;
    out[s.key] = clampKnob(s, v);
  }
  return out;
}

/** The knobs as fields of the store setting `inventoryFocus` (`{windowDays, coverDays, ...}`), only those given. */
export function knobsToSetting(k: Partial<FocusKnobs>): Record<string, number> {
  return Object.fromEntries(KNOBS.filter((s) => k[s.key] !== undefined).map((s) => [s.setting, k[s.key] as number]));
}

/**
 * The knobs of `next` to send: those that differ from what was read, and every one given that was never read (its
 * store value is unknown, so an edit or a reset to the starting number must reach the server).
 */
export function changedKnobs(base: Partial<FocusKnobs>, next: Partial<FocusKnobs>): Partial<FocusKnobs> {
  const out: Partial<FocusKnobs> = {};
  for (const s of KNOBS) {
    const v = next[s.key];
    if (v !== undefined && v !== base[s.key]) out[s.key] = v;
  }
  return out;
}

const sameKnobs = (a: Partial<FocusKnobs>, b: Partial<FocusKnobs>): boolean =>
  KNOBS.every((s) => a[s.key] === b[s.key]);

/** The registry definition the thresholds are saved in (written by `inventory.manage`, CONTRACT A3). */
export const SETTING_KEY = 'inventoryFocus';

/**
 * Who may save the thresholds for the store: the definition's write permission (`inventory.manage`), and, because the
 * registry write route lets in only Settings staff (commerce settings.rs, `any_of(settings.read, settings.manage)`),
 * one of those two as well. Admin `hasPerm` matches exactly, so both are asked.
 */
export const canSaveKnobs = (hasPerm: (p: string) => boolean): boolean =>
  hasPerm('inventory.manage') && (hasPerm('settings.read') || hasPerm('settings.manage'));

export const SAVE_WHO = 'Saving for everyone needs the manage inventory permission and access to the store settings (view or manage). You can still use other numbers on this visit.';

export interface FocusKnobsState {
  /**
   * The thresholds read so far: what answers said the store uses (CONTRACT A3: every answer echoes all nine), with this
   * visit's changes over them. A knob no answer has given yet is absent: never shown as a starting number.
   */
  knobs: Partial<FocusKnobs>;
  /**
   * Only the thresholds changed on this visit: what every read sends. Empty means the server uses the store's saved
   * thresholds (CONTRACT A1), so nobody needs to read the store's settings first.
   */
  sent: Partial<FocusKnobs>;
  /** An answer has come, so the thresholds it gave can be shown and changed. */
  answered: boolean;
  /** Some thresholds are tried on this visit and not saved. */
  local: boolean;
  /** Keeps what an answer says it used (its `knobs`); the echo of a knob this visit sent is not the store's, so it is skipped. */
  noteKnobs: (used: unknown) => void;
  /** Uses these thresholds on this visit only; one equal to the store's is simply not sent. */
  tryForVisit: (changed: Partial<FocusKnobs>) => void;
  /** Drops this visit's changes: the store's saved thresholds again. */
  dropVisit: () => void;
  /**
   * Saves this visit's changes and these for the whole store, through the registry's own write for this one key
   * (`PUT /settings/registry/inventoryFocus`, only the fields given; the server merges them into the saved value).
   * Throws with the reason; the numbers then stay for this visit.
   */
  save: (changed: Partial<FocusKnobs>) => Promise<void>;
  /** Counts saves, so a screen asks again after one even when nothing it sends changed. */
  rev: number;
}

/**
 * The thresholds on a screen. Reads send only what the person changed on this visit; the server fills in the store's
 * saved setting, then the defaults, and echoes what it used. So the Stock desk, Product focus, Reorder and Batches
 * count the same way without reading the store's settings (which needs `settings.read`).
 */
export function useFocusKnobs(): FocusKnobsState {
  const [sent, setSent] = useState<Partial<FocusKnobs>>({});
  /** The store's thresholds, as answers echo them for the knobs this visit did not send. */
  const [store, setStore] = useState<Partial<FocusKnobs>>({});
  const [rev, setRev] = useState(0);
  const sentRef = useRef(sent);
  sentRef.current = sent;
  const storeRef = useRef(store);
  storeRef.current = store;

  const knobs = useMemo(() => ({ ...store, ...sent }), [store, sent]);

  const noteKnobs = useCallback((raw: unknown) => {
    const echo = partialKnobs(raw);
    for (const k of Object.keys(sentRef.current) as KnobKey[]) delete echo[k];
    if (Object.keys(echo).length === 0) return;
    setStore((u) => {
      const merged = { ...u, ...echo };
      return sameKnobs(u, merged) ? u : merged;
    });
  }, []);

  const tryForVisit = useCallback((changed: Partial<FocusKnobs>) => {
    const clean = partialKnobs(changed);
    if (Object.keys(clean).length === 0) return;
    setSent((s) => {
      const next = { ...s };
      for (const [k, v] of Object.entries(clean) as Array<[KnobKey, number]>) {
        if (storeRef.current[k] === v) delete next[k]; else next[k] = v;
      }
      return sameKnobs(s, next) ? s : next;
    });
  }, []);

  const dropVisit = useCallback(() => setSent({}), []);

  const save = useCallback(async (changed: Partial<FocusKnobs>) => {
    const next = { ...sentRef.current, ...partialKnobs(changed) };
    if (Object.keys(next).length === 0) return;
    try {
      await settingsRegistryAPI.update(SETTING_KEY, knobsToSetting(next));
    } catch (e) {
      setSent(next);
      throw new Error(`${errorText(e, 'The thresholds were not saved.')} They apply on this visit only.`);
    }
    setStore((u) => ({ ...u, ...next }));
    setSent({});
    setRev((r) => r + 1);
  }, []);

  return {
    knobs, sent, answered: Object.keys(store).length > 0, local: Object.keys(sent).length > 0,
    noteKnobs, tryForVisit, dropVisit, save, rev,
  };
}

/* ── Answers ────────────────────────────────────────────────────────────── */

export interface FocusWindow {
  days: number;
  from: string;
  to: string;
  signals_ready: boolean;
  signals_through: string | null;
}

export interface FocusGroupCount {
  group: FocusGroup;
  skus: number;
  visits: number;
  units: number;
  sales: number;
  retail_value: number;
}

export interface FocusExpiry {
  nearest: string | null;
  /** The nearest day a lot stops selling (its expiry less its own sell stop days; CONTRACT B3). */
  sell_by?: string | null;
  units: number;
  unsold_units: number;
}

export interface FocusRow {
  variation_id: string;
  product_id: string;
  sku: string;
  name: string;
  variant: string | null;
  brand_id: string | null;
  brand: string | null;
  category_id: string | null;
  category: string | null;
  stock: number;
  mrp: number | null;
  price: number | null;
  retail_value: number;
  units: number;
  orders: number;
  sales: number;
  per_day: number | null;
  cover_days: number | null;
  last_sold: string | null;
  days_since_sale: number | null;
  suggest_units: number | null;
  views: number;
  visits: number;
  cart_visits: number;
  search_visits: number;
  search_opens: number;
  view_to_cart: number | null;
  visit_to_order: number | null;
  open_rate: number | null;
  expiry: FocusExpiry | null;
  group: FocusGroup;
}

export interface FocusAnswer {
  window: FocusWindow;
  knobs: Partial<FocusKnobs>;
  /** The store keeps lots. */
  lots: boolean;
  /** Every group, counted under every filter but the group. */
  groups: FocusGroupCount[];
  /** Rows matching every filter, the group too. */
  total: number;
  rows: FocusRow[];
}

export interface FocusDay {
  day: string;
  views: number;
  visits: number;
  cart_visits: number;
  search_visits: number;
  search_opens: number;
  units: number;
}

export interface FocusLot {
  batch_number: string;
  expiry_date: string | null;
  qty_on_hand: number;
  mrp: number | null;
  status: string;
}

export interface FocusSkuAnswer {
  window: FocusWindow;
  knobs?: Partial<FocusKnobs>;
  /** Worked out with the same thresholds as the list. */
  product: FocusRow | null;
  days: FocusDay[];
  searches: Array<{ query: string; visits: number }>;
  lots: FocusLot[];
}

export interface SearchProduct { sku: string; name: string; visits: number; stock: number }

export interface SearchDemandRow {
  query: string;
  visits: number;
  zero_visits: number;
  opened_visits: number;
  open_rate: number | null;
  group: SearchGroup;
  products: SearchProduct[];
}

export interface SearchDemandAnswer {
  window: FocusWindow;
  knobs: Partial<FocusKnobs>;
  totals: { queries: number; visits: number; zero_visits: number; opened_visits: number };
  groups: Array<{ group: SearchGroup; queries: number; visits: number }>;
  total: number;
  rows: SearchDemandRow[];
}

/* ── Filters and sorting ────────────────────────────────────────────────── */

export const FOCUS_SORTS = [
  'sales', 'units', 'visits', 'views', 'cart_visits', 'search_visits', 'search_opens', 'open_rate', 'cover_days',
  'stock', 'last_sold', 'retail_value', 'expiring_units', 'suggest_units', 'name',
] as const;
export type FocusSort = typeof FOCUS_SORTS[number];
export const isFocusSort = (v: unknown): v is FocusSort => (FOCUS_SORTS as readonly string[]).includes(String(v));

export const SORT_LABEL: Record<FocusSort, string> = {
  sales: 'Sales', units: 'Units sold', visits: 'Visits', views: 'Views', cart_visits: 'Added to cart',
  search_visits: 'Shown in search', search_opens: 'Opened from search', open_rate: 'Search open rate',
  cover_days: 'Days stock lasts', stock: 'Stock', last_sold: 'Last sale', retail_value: 'Stock value',
  expiring_units: 'Units expiring', suggest_units: 'Suggested units', name: 'Name',
};

export type StockState = '' | 'in' | 'low' | 'out';
export type YesNo = '' | 'yes' | 'no';
export type SortDir = 'asc' | 'desc';

export interface FocusFilters {
  group: FocusGroup | '';
  brand_id: string;
  category_id: string;
  stock: StockState;
  sold: YesNo;
  seen: YesNo;
  /** Name or SKU, typed. */
  q: string;
  /** Typed; sent when it reads as a whole number. */
  min_visits: string;
  sort: FocusSort | '';
  dir: SortDir;
}

export const EMPTY_FILTERS: FocusFilters = {
  group: '', brand_id: '', category_id: '', stock: '', sold: '', seen: '', q: '', min_visits: '', sort: '', dir: 'desc',
};

/** A typed count box as the number the server takes, or undefined. */
export function countParam(text: string, max = 100000): number | undefined {
  if (!text.trim()) return undefined;
  const n = Math.floor(Number(text));
  return Number.isFinite(n) && n >= 0 ? Math.min(max, n) : undefined;
}

/**
 * The list's query: the knobs changed on this visit (none means the store's saved ones), the filters that carry a
 * value, the page. The route row (dashboard.ts) keeps only the keys the route declares, so the search demand knob
 * is left out there.
 */
export function focusParams(sent: Partial<FocusKnobs>, f: FocusFilters, limit: number, offset: number): Record<string, string | number> {
  const p: Record<string, string | number> = { ...partialKnobs(sent), limit, offset };
  if (f.group) p.group = f.group;
  if (f.brand_id) p.brand_id = f.brand_id;
  if (f.category_id) p.category_id = f.category_id;
  if (f.stock) p.stock = f.stock;
  if (f.sold) p.sold = f.sold;
  if (f.seen) p.seen = f.seen;
  const q = f.q.trim().slice(0, 80);
  if (q) p.q = q;
  const mv = countParam(f.min_visits);
  if (mv !== undefined) p.min_visits = mv;
  if (f.sort) { p.sort = f.sort; p.dir = f.dir; }
  return p;
}

export interface SearchFilters { group: SearchGroup | ''; q: string; min_visits: string }

export function searchParams(sent: Partial<FocusKnobs>, f: SearchFilters, limit: number, offset: number): Record<string, string | number> {
  const p: Record<string, string | number> = { limit, offset };
  if (sent.window_days !== undefined) p.window_days = sent.window_days;
  if (sent.open_below_pct !== undefined) p.open_below_pct = sent.open_below_pct;
  if (f.group) p.group = f.group;
  const q = f.q.trim().slice(0, 80);
  if (q) p.q = q;
  // An empty box means every search word (0); left out, the server would apply its own 2 while the box shows nothing.
  p.min_visits = countParam(f.min_visits) ?? 0;
  return p;
}

/* ── Reads ──────────────────────────────────────────────────────────────── */

export const FOCUS_PATH = '/analytics/panels/inventory/focus';
export const SEARCH_DEMAND_PATH = '/analytics/panels/inventory/search-demand';
/** The most rows one read may ask for: the kernel refuses `limit` above 200 on every query (DEC-028, CONTRACT 4.3). */
export const PAGE_MAX = 200;
/** The most rows a file holds: the focus list and From sales, and search demand. */
export const CSV_LIMIT = 5000;
export const SEARCH_CSV_LIMIT = 500;

export interface AllRows<T> {
  rows: T[];
  /** How many rows the question has in all. */
  total: number;
  /** The cap cut the file: `total` is more than the rows read. */
  cut: boolean;
}

/**
 * Every row of one question, for a file: pages of at most 200 (`limit`, `offset`), one request after another, until
 * `total` or `cap` rows. `read` asks one page (readFocus or readSearchDemand with that page's params).
 */
export async function readAllRows<T>(
  read: (limit: number, offset: number) => Promise<{ rows: T[]; total: number }>,
  cap: number,
): Promise<AllRows<T>> {
  const rows: T[] = [];
  let total = 0;
  while (rows.length < cap) {
    const limit = Math.min(PAGE_MAX, cap - rows.length);
    const a = await read(limit, rows.length);
    total = a.total;
    rows.push(...a.rows.slice(0, limit));
    if (a.rows.length < limit || rows.length >= total) break;
  }
  return { rows, total, cut: total > rows.length };
}

/** The toast words when the cap cut a file. */
export const cutText = (rows: number, total: number, what: string, cap: number, scope = 'one file'): string =>
  `The file holds the first ${count(rows)} of ${count(total)} ${what}: ${scope} takes at most ${count(cap)}. Narrow the filters for the rest.`;

const list = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

export async function readFocus(params: Record<string, unknown>): Promise<FocusAnswer> {
  const d = payload<any>(await api.get(FOCUS_PATH, { params })) ?? {};
  return { ...d, groups: list<FocusGroupCount>(d.groups), rows: list<FocusRow>(d.rows), total: Number(d.total) || 0, lots: d.lots === true };
}

/** One product, with the same knobs the list sends (CONTRACT A2), so its group matches the list's. */
export async function readFocusSku(sku: string, sent: Partial<FocusKnobs>): Promise<FocusSkuAnswer> {
  const d = payload<any>(await api.get(`${FOCUS_PATH}/${encodeURIComponent(sku)}`, { params: partialKnobs(sent) })) ?? {};
  return { ...d, product: d.product ?? null, days: list<FocusDay>(d.days), searches: list(d.searches), lots: list<FocusLot>(d.lots) };
}

export async function readSearchDemand(params: Record<string, unknown>): Promise<SearchDemandAnswer> {
  const d = payload<any>(await api.get(SEARCH_DEMAND_PATH, { params })) ?? {};
  return {
    ...d,
    totals: d.totals ?? { queries: 0, visits: 0, zero_visits: 0, opened_visits: 0 },
    groups: list(d.groups), rows: list<SearchDemandRow>(d.rows), total: Number(d.total) || 0,
  };
}

/** The server's refusal in its own words. */
export function errorText(e: unknown, fallback: string): string {
  const err = e as { response?: { data?: { message?: string; error?: { message?: string } } }; message?: string };
  return err?.response?.data?.message || err?.response?.data?.error?.message || err?.message || fallback;
}

/* ── Words ──────────────────────────────────────────────────────────────── */

export const count = (n: number | null | undefined): string => Number(n ?? 0).toLocaleString('en-IN');

/** "1 product" / "12 products". */
export const plural = (n: number, one: string, many: string): string => `${count(n)} ${n === 1 ? one : many}`;

/** A share (0.131) as "13.1%"; empty when there was nothing to divide by. */
export function pctText(rate: number | null | undefined): string {
  if (rate === null || rate === undefined || !Number.isFinite(Number(rate))) return '';
  const p = Number(rate) * 100;
  return `${p > 0 && p < 10 ? p.toFixed(1) : Math.round(p)}%`;
}

/** A store day (`2026-12-22`) as "22 Dec", with the year when it is not this year. Read as written, no time zone. */
export function dayText(iso: string | null | undefined): string {
  if (!iso) return '';
  const day = String(iso).slice(0, 10);
  const short = fmtBucket(day, 'day');
  return day.slice(0, 4) === todayIso().slice(0, 4) ? short : `${short} ${day.slice(0, 4)}`;
}

/** How long the stock lasts at the window's pace. */
export function coverText(r: Pick<FocusRow, 'stock' | 'cover_days'>): string {
  if (r.stock <= 0) return 'Out of stock';
  if (r.cover_days === null || r.cover_days === undefined) return 'Not selling';
  if (r.cover_days < 1) return 'Under a day';
  const d = Math.round(r.cover_days);
  return `${count(d)} ${d === 1 ? 'day' : 'days'}`;
}

/** "Last 30 days, to yesterday" (or to the last day the summary holds); empty before anything says how many days. */
export function windowText(w: FocusWindow | null | undefined, days?: number): string {
  if (!w) return days ? `Last ${days} days, to yesterday` : '';
  const to = w.to === isoDaysFromToday(-1) ? 'to yesterday' : `to ${dayText(w.to)}`;
  return `Last ${w.days || days} days, ${to}`;
}

/** Whether visits and searches are counted yet, in one sentence. */
export function signalsText(w: FocusWindow | null | undefined): string {
  if (!w) return '';
  if (!w.signals_ready) return 'Shopper figures (visits, carts and searches) start after the next summary fill. Sales and stock are already counted.';
  return w.signals_through ? `Shopper figures through ${dayText(w.signals_through)}.` : '';
}

export interface GroupInfo {
  /** Its name on a chip and a heading. */
  label: string;
  /** Its name in a table cell or a link. */
  short: string;
  /** One meaning per colour: red act now, amber act soon, blue look into it, green doing well, grey calm. */
  tone: Tone;
  /** The rule, in one sentence, with the store's thresholds as read (a number not read yet is not printed). */
  help: (k: Partial<FocusKnobs>) => string;
}

/** "fewer than 14 days" when the number was read, else the words alone. */
const knobWords = (v: number | undefined, known: (x: string) => string, unknown: string): string =>
  (v === undefined ? unknown : known(count(v)));

/** One colour per meaning, as a small mark beside a group's name (the chips' own tones have no blue). */
export const TONE_MARK: Record<Tone, string> = {
  red: 'bg-bad', amber: 'bg-warn', blue: 'bg-info', green: 'bg-good', neutral: 'bg-gray-400',
};

export const GROUP_INFO: Record<FocusGroup, GroupInfo> = {
  wanted_out: { label: 'Wanted, out of stock', short: 'Wanted', tone: 'red',
    help: () => 'No stock, and shoppers visited it, added it to a cart or were shown it in search.' },
  reorder: { label: 'Reorder now', short: 'Reorder', tone: 'amber',
    help: (k) => `It sold in these days, and it is out of stock or its stock lasts ${knobWords(k.cover_days, (x) => `fewer than ${x} days`, 'only a short time')}.` },
  expiring: { label: 'Expires before it sells', short: 'Expiring', tone: 'amber',
    help: (k) => `Lots that stop selling ${knobWords(k.expiry_days, (x) => `within ${x} days`, 'soon')} hold more units than will sell by then.` },
  seen_not_bought: { label: 'Seen, not bought', short: 'Seen, not bought', tone: 'blue',
    help: (k) => `In stock, ${knobWords(k.seen_min_visits, (x) => `at least ${x} visits`, 'many visits')}, and nothing sold.` },
  dead: { label: 'Dead stock', short: 'Dead', tone: 'neutral',
    help: (k) => `In stock, and no sale ${knobWords(k.dead_days, (x) => `in ${x} days`, 'for a long time')}, counting every order ever placed.` },
  slow: { label: 'Slow', short: 'Slow', tone: 'neutral',
    help: (k) => `It sells, but its stock lasts ${knobWords(k.slow_days, (x) => `more than ${x} days`, 'a long time')}.` },
  not_seen: { label: 'Not seen', short: 'Not seen', tone: 'neutral',
    help: () => 'In stock, no visit, and never shown in search.' },
  fast: { label: 'Fast sellers', short: 'Fast', tone: 'green',
    help: (k) => `Among the ${knobWords(k.fast_top, (x) => `top ${x} sellers`, 'best sellers')} by units, and none of the groups before applies.` },
  steady: { label: 'Steady', short: 'Steady', tone: 'neutral',
    help: () => 'Everything else.' },
};

export const SEARCH_GROUP_INFO: Record<SearchGroup, Omit<GroupInfo, 'short'>> = {
  nothing_found: { label: 'Found nothing', tone: 'red',
    help: () => 'At least half the visits that searched these words were shown no result.' },
  not_opened: { label: 'Shown, rarely opened', tone: 'amber',
    help: (k) => `Results were shown, but ${knobWords(k.open_below_pct, (x) => `fewer than ${x}%`, 'few')} of the visits opened one.` },
  works: { label: 'Works', tone: 'green',
    help: () => 'Shoppers were shown results and opened them.' },
};

/** What to do about one product, in a few words. */
export function nextStep(r: FocusRow): string {
  switch (r.group) {
    case 'wanted_out': return r.suggest_units ? `Restock, buy ${count(r.suggest_units)}` : 'Restock, no sales yet to size it';
    case 'reorder': return r.suggest_units !== null && r.suggest_units !== undefined ? `Buy ${count(r.suggest_units)}` : 'Buy more';
    case 'expiring': return r.expiry
      ? `${count(r.expiry.unsold_units)} may not sell by ${dayText(r.expiry.sell_by ?? r.expiry.nearest)}`
      : 'Check its lots';
    case 'seen_not_bought': return 'Check its price, photos and text';
    case 'dead': return `${fmtRupees(r.retail_value)} on the shelf`;
    case 'slow': return 'Buy less next time';
    case 'not_seen': return 'Show it in menus and search';
    case 'fast': return 'Keep it in stock';
    default: return '';
  }
}

/* ── Links ──────────────────────────────────────────────────────────────── */

export const FOCUS_ROUTE = '/panel/inventory/focus';
export const focusLink = (group?: FocusGroup): string => (group ? `${FOCUS_ROUTE}?group=${group}` : FOCUS_ROUTE);
export const searchDemandLink = (group?: SearchGroup): string => `${FOCUS_ROUTE}?tab=search${group ? `&group=${group}` : ''}`;
