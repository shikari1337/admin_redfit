/**
 * The organisation across its stores (INTL-ADMIN-1, program INTL-LAUNCH; owner 6 Dec 2026: "single dashboard to
 * manage organisaition devel dashbaorrd, store level dashbaord connected to wms (org level)"). One typed call per
 * route the organisation and store dashboards read; nothing else talks to these routes.
 *
 * Routes (growcord-rs, INTL-ORG-1 and INTL-WMS-1; typed client `ui/packages/api/src/{commerce,insights,wms}.ts`):
 *   GET  /api/v2/commerce/org/stores                      settings.read   (organisation member)
 *   GET  /api/v2/commerce/org/orders?store_id&limit       orders.read     newest first, merged, at most 100
 *   GET  /api/v2/commerce/org/customers?store_id          customers.read  buyers per store
 *   GET  /api/v2/commerce/org/products?store_id           products.read   catalogue and listed packs per store
 *   GET  /api/v2/commerce/org/prices?store_id             products.read   a country store's own price rows
 *   GET  /api/v2/commerce/org/analytics?from&to&store_id  reports.read    at most 366 days, money as the server gives it
 *   GET  /api/v2/commerce/org/settings/international      settings.read   the group's declarations (no store values)
 *   GET  /api/v2/insights/org/ops?store_id                orders.read     open work now, per store
 *   GET  /api/v2/wms/serving-warehouses                   warehouse.read or inventory.read (this store's staff)
 *   POST /api/v2/wms/serving-warehouses                   warehouse.manage or inventory.manage, a reason of 10 to 300
 *
 * Second pass (INTL-LAUNCH lane B, `.runs/INTL-LAUNCH/B-contract.md`, branch handin/intl-launch-b, not live yet; until
 * it is these answer the host's 404 and `/org/stores` carries no `hosts`, so each piece degrades as above):
 *   GET  /api/v2/platform/org/stores/{store_id}/hosts                    settings.read    every period of its addresses
 *   POST /api/v2/platform/org/stores/{store_id}/hosts                    settings.manage  add a dated address
 *   POST /api/v2/platform/org/stores/{store_id}/hosts/{host_id}/close    settings.manage  end one (now)
 *   GET  /api/v2/wms/org/overview                                        warehouse.read or inventory.read (membership)
 *   `hosts` on each store of `/org/stores`: the addresses it answers on now (B2)
 * and the person's own memberships, `GET /api/v2/identity/me` (the organisation's name, and its permissions there).
 *
 * The organisation routes carry no store: the host takes the organisation from the Growcord ID token (its `org_id`
 * claim). Every one of them, and the serving warehouses, is mounted only with the server's international switch
 * (`GC_INTL_ROUTES`); with it off they answer the host's own 404 "No such route", which `isNotServed`
 * (lib/v2/erp.ts) reads as "not switched on yet". Every merged read carries `unread`: the stores that could not be
 * read, each with its code; a screen always shows them.
 *
 * Money stays the wire's `{minor, currency}` (keepMoney): a figure is shown in the currency the answer gives and never
 * converted here.
 */
import { V2_ENABLED } from './config';
import { backendGap, v2call } from './http';
import type { Money } from './money';

const COMMERCE = '/api/v2/commerce/org';
const INSIGHTS = '/api/v2/insights/org';
const SERVING = '/api/v2/wms/serving-warehouses';
const HOSTS = (storeId: string) => `/api/v2/platform/org/stores/${encodeURIComponent(storeId)}/hosts`;
const OVERVIEW = '/api/v2/wms/org/overview';
const ME = '/api/v2/identity/me';

/** The roles an address takes, the server's own words (B-contract B1; KERN-STORE-1 section 2 says what each does). */
export const HOST_ROLES = ['canonical', 'alias', 'redirect', 'fallback'] as const;

/** The shortest and longest reason the server takes for setting a serving warehouse (wms api/exports.rs). */
export const SERVING_REASON = { min: 10, max: 300 } as const;

/** The longest period the organisation sales read covers, in days, both ends counted (commerce api/org.rs). */
export const SALES_DAYS_MAX = 366;

/* ── shapes (the views of apps/commerce/core/src/api/org.rs, apps/insights/core/src/views.rs, wms views/exports.rs) ── */

/** A store whose unit of work did not answer: nothing of it is in the figures. */
export interface UnreadStore { store_id: string; slug: string; code: string }

export interface OrgStore {
  store_id: string;
  slug: string;
  name: string;
  /** `operating` (a home store) or `shopfront` (a country store); any other word is shown as it came. */
  form: string;
  status: string;
  country?: string | null;
  currency?: string | null;
  regulatory_mode?: string | null;
  locale?: string | null;
  /** Whether its units of work open (its registry facts satisfy the store gate). */
  openable: boolean;
  /** The addresses it answers on now (B2); absent on a server without lane B. */
  hosts?: OrgStoreHost[];
}

/** One address a store answers on now (B2). */
export interface OrgStoreHost {
  host: string;
  /** "" = the host's root. */
  path_prefix: string;
  role: string;
  root_locale?: string | null;
  valid_from?: string | null;
  valid_to?: string | null;
  /** `store_hosts` or `store_domains`. */
  source: string;
}

/** One dated address of a store, every period (B1). Instants are RFC 3339. */
export interface HostRoute {
  id: string;
  host: string;
  path_prefix: string;
  root_locale?: string | null;
  role: string;
  valid_from: string;
  valid_to?: string | null;
  /** It serves now. */
  live: boolean;
  dns_verified_at?: string | null;
  notes?: string | null;
}
export interface StoreHosts { store_id: string; routes: HostRoute[] }

/** What a new address names (B1); an optional field left out is the server's default (root, store locale, now). */
export interface NewHost {
  host: string;
  role: string;
  path_prefix?: string;
  root_locale?: string;
  valid_from?: string;
}

/** One facility of a home store and its stock in units (B3). */
export interface OverviewWarehouse {
  warehouse_id: string;
  code?: string | null;
  name?: string | null;
  kind?: string | null;
  active: boolean;
  /** `warehouse`, or `warehouse+pool` (a one-warehouse store counts its unassigned pool too). */
  grain: string;
  sku_count: number;
  on_hand: number;
  reserved: number;
  sellable: number;
  quarantine: number;
  damaged: number;
  expired: number;
}
export interface OverviewOperating {
  store_id: string;
  slug: string;
  name: string;
  floor_on: boolean;
  floor_warehouse_id?: string | null;
  serving_ready: boolean;
  warehouses: OverviewWarehouse[];
}
export interface OverviewStore {
  store_id: string;
  slug: string;
  name: string;
  form: string;
  status: string;
  operating_store_id?: string | null;
  /** `since` is the home store's wall clock with no zone: shown as written. */
  serving_warehouse?: { warehouse_id: string; code?: string | null; name?: string | null; since?: string | null; is_default?: boolean } | null;
  /** Orders on the floor now by stage (keys are `stage_words[].stage`); null when the floor is off or unread. */
  stages?: Record<string, number> | null;
}
export interface WarehouseOverview {
  org_id: string;
  operating: OverviewOperating[];
  stores: OverviewStore[];
  /** The floor board's own words for each open stage, in its order. */
  stage_words: Array<{ stage: string; words: string }>;
  unread: UnreadStore[];
}

/** The person's membership of one organisation, from their own account (`/identity/me`). */
export interface OrgMembership {
  name: string | null;
  slug: string | null;
  /** The membership's effective permissions, before implied reads. */
  permissions: string[];
}

export interface OrgStores {
  org_id: string;
  /** `organisation` (every store) or `stores` (a country manager's list). */
  reach: string;
  stores: OrgStore[];
}

export interface OrgOrder {
  store_id: string;
  /** The store's slug. */
  store: string;
  order_id: string;
  number: string;
  status: string;
  payment_status: string;
  total: Money;
  created_at: string;
}
export interface OrgOrders { orders: OrgOrder[]; unread: UnreadStore[] }

export interface OrgBuyers { store_id: string; store: string; buyers: number; buyers_30d: number }
export interface OrgCustomers { stores: OrgBuyers[]; unread: UnreadStore[] }

export interface OrgCatalogue {
  store_id: string;
  store: string;
  products_active: number;
  products: number;
  /** A country store's search index; null for a home store (or before its index exists). */
  listed_packs?: number | null;
  indexed_packs?: number | null;
}
export interface OrgProducts { stores: OrgCatalogue[]; unread: UnreadStore[] }

export interface OrgPriceRows {
  store_id: string;
  store: string;
  currency?: string | null;
  /** null for a home store: its prices are the catalogue's. */
  active_rows?: number | null;
  rows?: number | null;
}
export interface OrgPrices { stores: OrgPriceRows[]; unread: UnreadStore[] }

export interface OrgSales {
  store_id: string;
  store: string;
  orders: number;
  gross: Money;
  paid_orders: number;
  paid: Money;
  cancelled_orders: number;
}
export interface OrgAnalytics {
  from: string;
  to: string;
  stores: OrgSales[];
  orders: number;
  gross: Money;
  unread: UnreadStore[];
}

export interface OrgOpsStore {
  store_id: string;
  store: string;
  form: string;
  awaiting_dispatch: number;
  /** Hours, one decimal; null when nothing awaits. */
  oldest_awaiting_hours: number | null;
  on_hold: number;
  cancellation_requests: number;
  return_requests: number;
}
export interface OrgOps {
  stores: OrgOpsStore[];
  awaiting_dispatch: number;
  on_hold: number;
  cancellation_requests: number;
  return_requests: number;
  unread: UnreadStore[];
}

/** One key of the settings group International, as the registry declares it. */
export interface IntlKey {
  key: string;
  code: string;
  title: string;
  /** Who holds it: `growcord`, `organisation`, `store`, or a pair such as `organisation+store`. */
  layer: string;
  /** The CB-9a classes it belongs to (codes of `who`). */
  who: string[];
  type: string;
  options: string[];
  default: unknown;
  locked: boolean;
  second_approver_below: unknown;
  /** The store field that holds it, when a store row does. */
  store_field: string | null;
  pushable: boolean;
  floor: unknown;
  note: string;
}
export interface IntlWho { code: string; layer: string; label: string; locked: boolean; second_person: boolean; basis: string }
export interface IntlRegistry {
  group: { id: string; no: number | null; label: string; description: string };
  who: IntlWho[];
  keys: IntlKey[];
  locks: string;
}

export interface ServingWarehouse {
  id?: string | null;
  served_store_id?: string | null;
  warehouse_id?: string | null;
  warehouse_code?: string | null;
  warehouse_name?: string | null;
  reason?: string | null;
  set_by?: string | null;
  set_at?: string | null;
  /** True for the row that serves every country store with none of its own (INTL-SELL-2); absent on an older server. */
  is_default?: boolean;
}
/** `ready` false: this store has not applied the serving warehouse table yet. */
export interface ServingWarehouses { ready: boolean; items: ServingWarehouse[] }

/* ── reading the loose parts of an answer ────────────────────────────────── */

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v : v === null || v === undefined ? '' : String(v));
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.map(str).filter(Boolean) : []);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** The registry the server describes (`settings_intl::describe`), read field by field; a missing part is empty. */
export function readRegistry(v: unknown): IntlRegistry {
  const o = isObj(v) ? v : {};
  const g = isObj(o.group) ? o.group : {};
  return {
    group: { id: str(g.id), no: num(g.no), label: str(g.label), description: str(g.description) },
    who: (Array.isArray(o.who) ? o.who : []).filter(isObj).map((w) => ({
      code: str(w.code), layer: str(w.layer), label: str(w.label),
      locked: w.locked === true, second_person: w.second_person === true, basis: str(w.basis),
    })),
    keys: (Array.isArray(o.keys) ? o.keys : []).filter(isObj).map((k) => ({
      key: str(k.key), code: str(k.code), title: str(k.title), layer: str(k.layer), who: strs(k.who), type: str(k.type),
      options: strs(k.options), default: k.default ?? null, locked: k.locked === true,
      second_approver_below: k.second_approver_below ?? null,
      store_field: typeof k.store_field === 'string' && k.store_field ? k.store_field : null,
      pushable: k.pushable === true, floor: k.floor ?? null, note: str(k.note),
    })),
    locks: str(o.locks),
  };
}

/* ── the calls ───────────────────────────────────────────────────────────── */

/** The one money-keeping v2 call of the international screens (also used by `intlCheckout.ts`). */
export async function call<T>(method: 'GET' | 'POST' | 'PUT', path: string, opts: { params?: Record<string, unknown>; data?: unknown } = {}): Promise<T> {
  if (!V2_ENABLED) backendGap(`${method} ${path} (this build is not on the v2 API)`);
  return v2call<T>(method, path, { ...opts, keepMoney: true });
}

/** One store (its id), or every reached store (absent). */
const only = (storeId?: string): Record<string, unknown> => (storeId ? { store_id: storeId } : {});

export const orgApi = {
  stores: () => call<OrgStores>('GET', `${COMMERCE}/stores`),
  orders: (storeId?: string, limit = 20) => call<OrgOrders>('GET', `${COMMERCE}/orders`, { params: { ...only(storeId), limit } }),
  customers: (storeId?: string) => call<OrgCustomers>('GET', `${COMMERCE}/customers`, { params: only(storeId) }),
  products: (storeId?: string) => call<OrgProducts>('GET', `${COMMERCE}/products`, { params: only(storeId) }),
  prices: (storeId?: string) => call<OrgPrices>('GET', `${COMMERCE}/prices`, { params: only(storeId) }),
  analytics: (from: string, to: string, storeId?: string) =>
    call<OrgAnalytics>('GET', `${COMMERCE}/analytics`, { params: { from, to, ...only(storeId) } }),
  international: async (): Promise<IntlRegistry> =>
    readRegistry((await call<{ registry: unknown }>('GET', `${COMMERCE}/settings/international`)).registry),
  ops: async (storeId?: string): Promise<OrgOps> => {
    const r = await call<OrgOps>('GET', `${INSIGHTS}/ops`, { params: only(storeId) });
    // `oldest_awaiting_hours` is a JSON value on the wire: a number, or null when nothing awaits.
    return { ...r, stores: r.stores.map((s) => ({ ...s, oldest_awaiting_hours: num(s.oldest_awaiting_hours) })) };
  },
  servingWarehouses: () => call<ServingWarehouses>('GET', SERVING),
  /** `store_id` names one country store; `default: true` sets the warehouse for all country stores (never both). */
  setServingWarehouse: (body: { store_id?: string; default?: boolean; warehouse_id: string; reason: string }) =>
    call<ServingWarehouse>('POST', SERVING, { data: body }),
  hosts: (storeId: string) => call<StoreHosts>('GET', HOSTS(storeId)),
  addHost: (storeId: string, body: NewHost) => call<{ id: string; done: string }>('POST', HOSTS(storeId), { data: body }),
  /** Ends an address now (`{}`: the server's "now"). */
  closeHost: (storeId: string, hostId: string) =>
    call<{ id: string; done: string }>('POST', `${HOSTS(storeId)}/${encodeURIComponent(hostId)}/close`, { data: {} }),
  overview: () => call<WarehouseOverview>('GET', OVERVIEW),
  /**
   * The person's active membership of `orgId` (null when the account lists none), asked once per page load and
   * shared by every screen that names the organisation (a failure is asked again next time).
   */
  membership: (orgId: string): Promise<OrgMembership | null> => {
    const hit = membershipOnce.get(orgId);
    if (hit) return hit;
    const asked = readMembership(orgId);
    membershipOnce.set(orgId, asked);
    asked.catch(() => { membershipOnce.delete(orgId); });
    return asked;
  },
};

const membershipOnce = new Map<string, Promise<OrgMembership | null>>();

async function readMembership(orgId: string): Promise<OrgMembership | null> {
  const me = await call<{ memberships?: unknown }>('GET', ME);
  const list = Array.isArray(me.memberships) ? me.memberships.filter(isObj) : [];
  const m = list.find((x) => str(x.organisation_id) === orgId && (x.status === undefined || x.status === null || x.status === 'active'));
  if (!m) return null;
  return { name: str(m.name) || null, slug: str(m.organisation) || null, permissions: strs(m.permissions) };
}

/**
 * The organisation's stores, read once per page load and shared by the header's switcher, the sidebar entry and
 * both dashboards (one request, as `ProductTabs` reads the product catalogue). A refusal is kept too, so a server
 * that refuses is asked once, not on every screen. Every screen listening hears a new answer (`subscribeOrgStores`),
 * so Try again on a dashboard brings the switcher and the sidebar entry back without a reload.
 */
type StoresSettled = { data: OrgStores } | { error: unknown } | null;
let storesOnce: Promise<OrgStores> | null = null;
let storesSettled: StoresSettled = null;
const storesListeners = new Set<() => void>();

function settleStores(next: StoresSettled): void {
  storesSettled = next;
  storesListeners.forEach((fn) => fn());
}

export function orgStoresOnce(): Promise<OrgStores> {
  if (!storesOnce) {
    const asked = orgApi.stores();
    storesOnce = asked;
    // Only the latest question settles (a Try again replaces an answer still on its way).
    asked.then(
      (data) => { if (storesOnce === asked) settleStores({ data }); },
      (error: unknown) => { if (storesOnce === asked) settleStores({ error }); },
    );
  }
  return storesOnce;
}

/** The settled answer of `orgStoresOnce`, when there is one (a screen opened later paints at once). */
export function orgStoresSettled(): StoresSettled {
  return storesSettled;
}

/** Hear every new answer (and the start of a new question). */
export function subscribeOrgStores(fn: () => void): () => void {
  storesListeners.add(fn);
  return () => { storesListeners.delete(fn); };
}

/** Ask again (Try again on a failed read): every listener goes back to loading, then hears the answer. */
export function retryOrgStores(): void {
  storesOnce = null;
  settleStores(null);
  orgStoresOnce().catch(() => undefined);
}

/* ── small rules the screens share ───────────────────────────────────────── */

/** Totals of several amounts, one per currency (never converted, never summed across currencies). */
export function moneyTotals(amounts: readonly Money[]): Money[] {
  const by = new Map<string, number>();
  for (const m of amounts) {
    const minor = Number(m.minor);
    if (!Number.isFinite(minor)) continue;
    by.set(m.currency, (by.get(m.currency) ?? 0) + minor);
  }
  return [...by.entries()].map(([currency, minor]) => ({ currency, minor }));
}

/** Every `unread` of several answers, once per store and code. */
export function mergeUnread(...lists: Array<readonly UnreadStore[] | null | undefined>): UnreadStore[] {
  const seen = new Set<string>();
  const out: UnreadStore[] = [];
  for (const list of lists) {
    for (const u of list ?? []) {
      const k = `${u.store_id}:${u.code}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(u);
    }
  }
  return out;
}
