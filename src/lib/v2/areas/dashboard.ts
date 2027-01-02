/**
 * Dashboard: the analytics panels (insights ROUTE_MAP rows 28–40) and the
 * "Needs your attention" board's sources (`components/home/useHomeFeed.ts`).
 *
 * v2 answers a panel as `{panel, range, bucket, figures:{…}}`; the screens read the
 * figures at the top level (`data.summary`, `data.timeseries`), so the reply
 * lifts `figures` up and keeps `range`/`bucket` beside them.
 */
import type { V2Ctx, V2Route } from '../routes';
import { cartList } from './carts';
import { pageAs } from '../shape';
import { asList } from '../http';

/**
 * ApplicationInboxView `{items, counts}` (trade views/b2b.rs:211) is no Page (no `limit`), so it arrived as
 * that object and the inbox read neither an array nor `.data`: every application stayed hidden. The rows
 * become the list, `counts` rides on it (B2BApplications, AttentionBoard read `.counts`).
 */
const applicationInbox = (d: any) => (d && typeof d === 'object' && !Array.isArray(d) && Array.isArray(d.items)
  ? asList(d.items, { counts: d.counts ?? {} })
  : d);

const SERIES = new Set(['commerce', 'orders', 'inventory', 'accounting', 'marketing', 'shipping', 'fulfilment', 'custom-report', 'sales-team']);

/** Only the keys the panel route declares (it refuses unknown fields). */
function panelQuery(ctx: V2Ctx, panel: string): Record<string, unknown> {
  const q: Record<string, unknown> = { from: ctx.query.from, to: ctx.query.to };
  if (SERIES.has(panel)) q.granularity = ctx.query.granularity;
  // MKT-RULES-30DEC C3: the orders panel alone takes the list's channel and price book.
  if (panel === 'orders') { q.channel = ctx.query.channel; q.order_type = ctx.query.order_type; }
  if (panel === 'custom-report') { q.dimension = ctx.query.dimension; q.metric = ctx.query.metric; }
  return q;
}

/**
 * The delivery outcomes' query (insights `api/panels.rs` `OutcomesQuery`, deny_unknown_fields):
 * exactly the keys it declares, nothing else.
 */
const OUTCOME_FILTERS = ['from', 'to', 'campaign', 'source', 'medium', 'traffic', 'payment_method', 'gateway', 'mature_days', 'stale_days', 'min_resolved'] as const;
const OUTCOME_KEYS = [...OUTCOME_FILTERS, 'group_by'] as const;
function pick(ctx: V2Ctx, keys: readonly string[]): Record<string, unknown> {
  const q: Record<string, unknown> = {};
  for (const k of keys) {
    const v = ctx.query[k];
    if (v !== undefined && v !== null && v !== '') q[k] = v;
  }
  return q;
}
const outcomesQuery = (ctx: V2Ctx) => pick(ctx, OUTCOME_KEYS);
/** The overview (`OverviewQuery`): the same filters and knobs, no group-by. */
const outcomesOverviewQuery = (ctx: V2Ctx) => pick(ctx, OUTCOME_FILTERS);

/**
 * INV-FOCUS-1 (owner 23 Dec 2026): Product focus, one product and search demand (insights api/panels.rs,
 * contract .runs/INV-FOCUS-1/CONTRACT.md). Each query struct refuses unknown fields, so each route gets only the
 * keys it declares: the list and one product take the eight knobs the list uses (not `open_below_pct`, a search
 * demand knob; CONTRACT A2). A knob left out is the store's saved one on the server (A1).
 */
const FOCUS_KNOBS = ['window_days', 'cover_days', 'target_days', 'slow_days', 'dead_days', 'expiry_days', 'seen_min_visits', 'fast_top'] as const;
const FOCUS_KEYS = [...FOCUS_KNOBS, 'group', 'brand_id', 'category_id', 'stock', 'sold', 'seen', 'q', 'min_visits', 'sort', 'dir', 'limit', 'offset'] as const;
const SEARCH_DEMAND_KEYS = ['window_days', 'open_below_pct', 'group', 'q', 'min_visits', 'limit', 'offset'] as const;
const focusQuery = (ctx: V2Ctx) => pick(ctx, FOCUS_KEYS);
const focusSkuQuery = (ctx: V2Ctx) => pick(ctx, FOCUS_KNOBS);
const searchDemandQuery = (ctx: V2Ctx) => pick(ctx, SEARCH_DEMAND_KEYS);

/** A saved report as `POST /reports` declares it (`SaveIn`, deny_unknown_fields): blanks left out. */
function savedReportBody(b: any): Record<string, unknown> {
  const c = b?.config ?? {};
  const config: Record<string, unknown> = { dimension: String(c.dimension ?? '') };
  for (const k of ['preset', 'from', 'to'] as const) if (c[k] !== undefined && c[k] !== null && c[k] !== '') config[k] = String(c[k]);
  const out: Record<string, unknown> = { name: String(b?.name ?? ''), config };
  if (b?.kind) out.kind = String(b.kind);
  return out;
}

// An area panel (AreaPanelView, insights views.rs: payments, catalogue, customers, channels, messaging, content)
// answers `figures` as a LIST beside `groups`: it stays as it came (components/panelAnalytics/areaPanel.ts reads it).
export const lift = (d: any) => (d && typeof d === 'object' && d.figures && typeof d.figures === 'object' && !Array.isArray(d.figures)
  ? { ...d.figures, panel: d.panel, range: d.range, bucket: d.bucket }
  : d);

/** The old spelling `fulfillment` is `fulfilment` in v2 (insights row 35). */
const panelName = (p: string) => (p === 'fulfillment' ? 'fulfilment' : p);

export const DASHBOARD_ROUTES: V2Route[] = [
  {
    m: 'GET', from: '/analytics/panels/:panel', row: 'insights 28–40 — GET /api/v2/insights/panels/{panel}',
    to: (c) => `/api/v2/insights/panels/${panelName(c.params.panel)}`,
    query: (c) => panelQuery(c, panelName(c.params.panel)),
    reply: lift,
  },
  {
    // CHANNEL-MONEY-2JAN D: buyers by place. Raw: up to 1,000 rows read by the contract's own keys.
    m: 'GET', from: '/analytics/panels/places', row: 'insights panels.rs: GET /api/v2/insights/panels/places (CHANNEL-MONEY-2JAN)',
    to: '/api/v2/insights/panels/places', query: (c) => pick(c, ['from', 'to', 'channel', 'level']), reply: lift, raw: true,
  },
  {
    // TSUM-1 (owner 26 Nov 2026): the dashboard's Refresh button fills the traffic summary again. No body.
    // TrafficRefreshView {ready, busy, filled_through, refreshed_at, days, rows, ms} (insights views.rs).
    m: 'POST', from: '/analytics/panels/refresh', row: 'insights panels.rs: POST /api/v2/insights/panels/refresh',
    to: '/api/v2/insights/panels/refresh', body: () => undefined,
  },
  {
    // Delivered / returned / RTO per payment, gateway, campaign, source, medium, ads vs organic (INS-OUTCOMES-1).
    m: 'GET', from: '/analytics/panels/outcomes', row: 'insights panels.rs — GET /api/v2/insights/panels/outcomes',
    to: '/api/v2/insights/panels/outcomes', query: outcomesQuery, reply: lift,
  },
  {
    // The Delivery & RTO decision view: COD/prepaid by ads/organic, weekly trend, open orders by stage, worst PIN codes, couriers, campaigns (OUT-2).
    m: 'GET', from: '/analytics/panels/outcomes/overview', row: 'insights panels.rs: GET /api/v2/insights/panels/outcomes/overview',
    to: '/api/v2/insights/panels/outcomes/overview', query: outcomesOverviewQuery, reply: lift,
  },
  {
    m: 'GET', from: '/analytics/panels/inventory/intelligence', row: 'insights 31',
    to: '/api/v2/insights/panels/inventory/intelligence', query: (c) => panelQuery(c, 'inventory/intelligence'), reply: lift,
  },
  // INV-FOCUS-1: answered as PanelView (`figures` lifted). Raw: the screens read the contract's own snake_case
  // keys, and a CSV read carries up to 5,000 rows, so no legacy aliases are added.
  {
    m: 'GET', from: '/analytics/panels/inventory/focus', row: 'insights panels.rs: GET /api/v2/insights/panels/inventory/focus (INV-FOCUS-1)',
    to: '/api/v2/insights/panels/inventory/focus', query: focusQuery, reply: lift, raw: true,
  },
  {
    m: 'GET', from: '/analytics/panels/inventory/focus/:sku', row: 'insights panels.rs: GET /api/v2/insights/panels/inventory/focus/{sku} (INV-FOCUS-1)',
    to: '/api/v2/insights/panels/inventory/focus/{sku}', query: focusSkuQuery, reply: lift, raw: true,
  },
  {
    m: 'GET', from: '/analytics/panels/inventory/search-demand', row: 'insights panels.rs: GET /api/v2/insights/panels/inventory/search-demand (INV-FOCUS-1)',
    to: '/api/v2/insights/panels/inventory/search-demand', query: searchDemandQuery, reply: lift, raw: true,
  },
  {
    // FeedView {items, total, limit, offset} (insights views.rs:593) arrives as a Page (→ an array); SalesTeam reads `.items`.
    m: 'GET', from: '/analytics/panels/activity', row: 'insights panels.rs:133 — GET /panels/activity',
    to: '/api/v2/insights/panels/activity',
    query: (c) => ({ from: c.query.from, to: c.query.to, actor_id: c.query.actor_id ?? c.query.actorId, action: c.query.action, entity_type: c.query.entity_type ?? c.query.entityType, limit: c.query.limit, offset: c.query.offset ?? offsetOf(c) }),
    reply: pageAs('items'),
  },
  {
    m: 'GET', from: '/analytics/panels/custom-report/dimensions', row: 'insights 33',
    to: '/api/v2/insights/panels/custom-report/dimensions',
  },
  {
    // PROFIT-1 (owner 24 Nov 2026): one order's place on the profitability funnel, all time, with its outcome.
    // The store's funnel itself is the generic row above (`/analytics/panels/profitability?from&to`).
    m: 'GET', from: '/analytics/panels/profitability/orders/:id', row: 'insights profit.rs: GET /api/v2/insights/panels/profitability/orders/{id}',
    to: '/api/v2/insights/panels/profitability/orders/{id}', reply: lift,
  },
  {
    m: 'GET', from: '/analytics/panels/sales-team/agents/:id', row: 'insights sales-team',
    to: '/api/v2/insights/panels/sales-team/agents/{id}', query: (c) => panelQuery(c, 'sales-team'), reply: lift,
  },
  // MENU-1 analytics: the shop right now as totals (the visitor list stops at 100 rows), and the team's saved reports.
  {
    m: 'GET', from: '/analytics/realtime/summary', row: 'insights analytics.rs: GET /api/v2/insights/realtime/summary',
    to: '/api/v2/insights/realtime/summary', raw: true,
  },
  {
    m: 'GET', from: '/analytics/reports', row: 'insights reports.rs: GET /api/v2/insights/reports',
    to: '/api/v2/insights/reports', query: (c) => pick(c, ['kind']), raw: true,
  },
  {
    m: 'POST', from: '/analytics/reports', row: 'insights reports.rs: POST /api/v2/insights/reports',
    to: '/api/v2/insights/reports', body: (c) => savedReportBody(c.body), raw: true,
  },
  {
    m: 'DELETE', from: '/analytics/reports/:id', row: 'insights reports.rs: DELETE /api/v2/insights/reports/{id}',
    to: '/api/v2/insights/reports/{id}', query: (c) => pick(c, ['kind']), raw: true,
  },

  // The attention board's sources.
  { m: 'GET', from: '/refunds/summary', row: 'commerce refunds.ts:69', to: '/api/v2/commerce/refunds/summary', reply: (d) => d?.summary ?? d },
  {
    m: 'GET', from: '/carts/admin', row: 'commerce carts.ts:224 — GET /carts', to: '/api/v2/commerce/carts',
    // the handler declares `search` (not `q`), `include_guests` and `repeat_customer` (GT-1065); unknown fields are refused (ADMIN-V2-2)
    query: (c) => ({ status: c.query.status, search: c.query.search, include_guests: c.query.includeGuests ?? c.query.include_guests, repeat_customer: c.query.repeatCustomer ?? c.query.repeat_customer, limit: c.query.limit, offset: c.query.offset ?? offsetOf(c) }),
    reply: cartList,
  },
  { m: 'GET', from: '/contact/stats', row: 'crm — GET /api/v2/crm/inbox/stats', to: '/api/v2/crm/inbox/stats' },
  { m: 'GET', from: '/reviews/admin/counts', row: 'reviews 10', to: '/api/v2/reviews/moderation/reviews/counts' },
  { m: 'GET', from: '/product-questions/admin/counts', row: 'reviews 31', to: '/api/v2/reviews/moderation/questions/counts' },
  {
    // books api/ar.rs OutstandingIn {as_of, exclude_imported} (deny_unknown_fields; a flag reads only true/false).
    // The board and the Money tab send `excludeImported=1` (live money only, old website history left out);
    // the Receivables page sends `asOf`, and `format=csv` for its server CSV (the export route answers the file).
    m: 'GET', from: '/ar/outstanding', row: 'books ar.rs: GET /api/v2/books/receivables (+ /export)',
    to: (c) => (c.query.format === 'csv' ? '/api/v2/books/receivables/export' : '/api/v2/books/receivables'),
    query: (c) => ({
      as_of: c.query.asOf ?? c.query.as_of,
      exclude_imported: ['1', 'true', 1, true].includes((c.query.excludeImported ?? c.query.exclude_imported) as any) || undefined,
    }),
  },
  { m: 'GET', from: '/billing/overview', row: 'platform S16', to: '/api/v2/platform/billing/overview' },
  { m: 'GET', from: '/wms/floor/today', row: 'wms — GET /api/v2/wms/floor/today', to: '/api/v2/wms/floor/today' },
  { m: 'GET', from: '/b2b/applications', row: 'trade — GET /api/v2/trade/applications', to: '/api/v2/trade/applications', query: (c) => ({ status: c.query.status }), reply: applicationInbox },
  {
    // The Overview's Google Analytics tile. GoogleBlockView {currency, data} (marketing api/connectors.rs:1121,
    // google/analytics.rs overview): the tile reads `totals` and `deltas`, so the block's `data` is the answer.
    // WindowQuery {from, to, limit} refuses other keys. Not connected answers an error the tile leaves silent.
    m: 'GET', from: '/connectors/google/analytics/overview', row: 'marketing connectors.ts:396: GET /api/v2/marketing/google/analytics/overview',
    to: '/api/v2/marketing/google/analytics/overview',
    query: (c) => ({ from: c.query.from, to: c.query.to }),
    reply: (d) => (d && typeof d === 'object' && !Array.isArray(d) && d.data && typeof d.data === 'object' ? d.data : d),
  },

  // The Setup Guide's "Taking payment" step reads what shoppers are offered at checkout, the same answer the
  // storefront reads: GatewaysView {gateways[{id, name, ...}], market, currency} (checkout api/checkout.rs:505,
  // ROUTE_MAP row 32). Razorpay is listed only with a live key id, UPI only with a payee id. Public route.
  { m: 'GET', from: '/settings/payment-gateways', row: 'checkout 32: GET /api/v2/checkout/gateways', to: '/api/v2/checkout/gateways' },
];

/** A legacy `page` (1-based) + `limit` → the v2 `offset`. */
export function offsetOf(c: V2Ctx): number | undefined {
  const page = Number(c.query.page);
  const limit = Number(c.query.limit) || 20;
  if (c.query.skip !== undefined) return Number(c.query.skip) || 0;
  return Number.isFinite(page) && page > 0 ? (page - 1) * limit : undefined;
}
