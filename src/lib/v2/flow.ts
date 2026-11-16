/**
 * Order to dispatch (program FLOW, plan 35), the store team's desk side: one typed call per route, and the
 * few words every FLOW screen shares. The paths are the ones in growcord-rs `docs/briefs/FLOW-ROUTES.md` and
 * `docs/briefs/FLOW-12-ROUTES.md`; nothing here is invented.
 *
 *   Commerce  GET  /orders/needs-person, /orders/{id}/timeline, /fulfilment/steps, /fulfilment/board
 *             POST /fulfilment/steps/{id}/retry, /done-by-hand, /restart
 *   Ship      GET  /scorecard, /shipments/{id}/courier-choice, /allocation-rule; PUT /allocation-rule
 *             POST /scorecard/run, /couriers/{id}/pause, /couriers/{id}/resume
 *   Insights  GET  /panels/fulfilment-stages, /panels/courier-scorecard, /panels/promise-kept
 *   Channels  the FLOW-12 routes (doors, profile, layouts, dispatch, price, pull, returns, settlement, unmapped)
 *
 * Called with `v2call` like the other newer features (appSettings.ts), so the answer is the normalised data:
 * an envelope is unwrapped and a Money is already rupees. Ship's `*_minor` integers stay paise and its
 * `*_milli` percents stay thousandths, so the screen reads them through `paiseText`, `milliPct` and `tenthsDays`.
 * A route the server does not serve yet answers `isNotServed` (lib/v2/erp.ts) and the screen says so in words.
 * Settings are NOT here: `orderAutomation` goes through the Settings Center by key (`settingsRegistryAPI`).
 */
import { v2call, v2http } from './http';
import { fmtMinor } from '../money';

const C = '/api/v2/commerce';
const S = '/api/v2/ship';
const I = '/api/v2/insights';

export interface PageOf<T> { items: T[]; total: number; limit: number; offset: number }

/** A Page answer or a bare list, always as rows plus a total. */
const rowsOf = <T,>(d: any): { rows: T[]; total: number } => {
  const rows: T[] = Array.isArray(d) ? [...d] : Array.isArray(d?.items) ? d.items : [];
  const total = Number((Array.isArray(d) ? (d as any).total : d?.total) ?? rows.length);
  return { rows, total: Number.isFinite(total) ? total : rows.length };
};

const clean = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== ''));

/* ── Commerce: the confirm queue and the fulfilment run ───────────────────── */

export interface HoldReason { code: string; words: string }
export interface NeedsPersonOrder {
  id: string | null; number: string | null; placed_at: string | null; total: number;
  payment_method: string | null; reasons: HoldReason[];
}
export const getNeedsPerson = async (limit = 200, offset = 0) =>
  rowsOf<NeedsPersonOrder>(await v2call('GET', `${C}/orders/needs-person`, { params: { limit, offset } }));

export interface FulfilmentStep {
  id: string; run_id: string; order_id: string; order_number: string | null;
  step: string; step_words: string; owner_role: string; status: string; generation: number;
  attempts: number; next_try_at: string | null; claimed_by: string | null;
  last_error_code: string | null; last_error_words: string | null; outcome: any;
  held_at: string | null; done_at: string | null; updated_by: string | null;
  created_at: string | null; updated_at: string | null;
}
export const getSteps = async (status = 'held,failed', step?: string, limit = 100) =>
  rowsOf<FulfilmentStep>(await v2call('GET', `${C}/fulfilment/steps`, { params: clean({ status, step, limit }) }));
export interface FulfilmentAttempt {
  id: string | null; step_id: string | null; step: string | null; attempt: number; outcome: string | null;
  error_code: string | null; error_words: string | null; detail: any;
  actor_kind: string | null; actor_name: string | null; started_at: string | null; finished_at: string | null;
}
export interface OrderTimeline {
  order_id: string; order_number: string; order_status: string | null;
  run: { id: string; state: string; confirmed_by: string; created_at: string | null; cancelled_at: string | null; cancelled_by: string | null; cancel_reason: string | null } | null;
  steps: FulfilmentStep[]; attempts: FulfilmentAttempt[];
  stages: Array<{ stage: string; at: string | null }>;
  shipments: Array<{ id: string | null; shipment_number: string | null; status: string | null; provider: string | null; tracking_url: string | null }>;
  invoice_number: string | null; invoice_issued_at: string | null; hold_reasons: HoldReason[];
}
export const getOrderTimeline = (orderId: string) => v2call<OrderTimeline>('GET', `${C}/orders/${encodeURIComponent(orderId)}/timeline`);

export interface BoardSpan { span: string; words: string; open: number; late: number; oldest_secs: number | null; target_secs: number; alert_secs: number }
export interface FulfilmentBoard { spans: BoardSpan[]; held_steps: number; failed_steps: number; needs_person: number; at: string }
export const getFulfilmentBoard = () => v2call<FulfilmentBoard>('GET', `${C}/fulfilment/board`);

export const retryStep = (id: string) => v2call<FulfilmentStep>('POST', `${C}/fulfilment/steps/${encodeURIComponent(id)}/retry`, { data: {} });
export const restartStep = (id: string) => v2call<FulfilmentStep>('POST', `${C}/fulfilment/steps/${encodeURIComponent(id)}/restart`, { data: {} });
export const stepDoneByHand = (id: string, note: string, reference: string) =>
  v2call<FulfilmentStep>('POST', `${C}/fulfilment/steps/${encodeURIComponent(id)}/done-by-hand`, { data: { note, reference } });

/* ── Ship: the courier choice, the rule and the scorecard ─────────────────── */

export interface CourierCandidate {
  courier_code: string | null; service_code: string | null; offer_id: string | null; rate_source: string | null; panel_code: string | null;
  freight_minor: number | null; cod_fee_minor: number | null; rto_pct_milli: number | null; rto_cost_minor: number | null;
  late_penalty_minor: number | null; expected_cost_minor: number | null; promised_days: number | null;
  cell_level: string | null; cell_key: string | null; cell_parcels: number | null;
  filtered: string | null; filtered_words: string | null; rank: number | null;
}
export interface CourierChoice {
  shipment_id: string; booking_status: string | null; attempts: number | null; mode: string | null; mode_words: string | null;
  chosen_offer_id: string | null; currency: string | null; words: string | null; decided_at: string | null;
  candidates: CourierCandidate[]; refusals: Array<{ courier_code: string | null; offer_id: string | null; code: string | null; words: string | null; at: string | null }>;
}
export const getCourierChoice = (shipmentId: string) => v2call<CourierChoice>('GET', `${S}/shipments/${encodeURIComponent(shipmentId)}/courier-choice`);

export interface AllocationRule {
  source: string | null; mode: string | null; mode_words: string | null; courier_order: string[]; exclusions: string[];
  cod_limit_minor: number | null; max_rto_pct: string | number | null; late_penalty_minor_per_day: number | null;
  goods_at_risk_pct: string | number | null; min_cell_parcels: number | null; window_days: number | null;
  recency_half_life_days: number | null; scoring_ready: boolean; updated_at: string | null;
}
export const getAllocationRule = () => v2call<AllocationRule>('GET', `${S}/allocation-rule`);
/** The rule is saved whole: the mode is required and an absent number is cleared, so every field goes back as it came. */
export const putAllocationRule = (rule: Partial<AllocationRule> & { mode: string }) => {
  const body: Record<string, unknown> = { mode: rule.mode, courier_order: rule.courier_order ?? [], exclusions: rule.exclusions ?? [] };
  const keep = (k: string, v: unknown) => { if (v !== null && v !== undefined && v !== '') body[k] = v; };
  keep('cod_limit_minor', rule.cod_limit_minor);
  keep('max_rto_pct', rule.max_rto_pct === null || rule.max_rto_pct === undefined ? null : String(rule.max_rto_pct));
  keep('late_penalty_minor_per_day', rule.late_penalty_minor_per_day);
  keep('goods_at_risk_pct', rule.goods_at_risk_pct === null || rule.goods_at_risk_pct === undefined ? null : String(rule.goods_at_risk_pct));
  keep('min_cell_parcels', rule.min_cell_parcels);
  keep('window_days', rule.window_days);
  keep('recency_half_life_days', rule.recency_half_life_days);
  return v2call<AllocationRule>('PUT', `${S}/allocation-rule`, { data: body });
};

export interface ScorecardCell {
  courier_code: string | null; service_code: string | null; scope: string | null; zone_level: string | null; zone_key: string | null;
  payment: string | null; weight_band: string | null; window_days: number | null; parcels: number | null;
  delivered_pct_milli: number | null; rto_pct_milli: number | null; first_attempt_pct_milli: number | null;
  pickup_on_time_pct_milli: number | null; loss_damage_pct_milli: number | null; weight_dispute_pct_milli: number | null;
  median_days_tenths: number | null; p90_days_tenths: number | null; computed_at: string | null;
  /** Only the Insights panel adds it. */
  courier_name?: string | null;
}
export interface ScorecardFilters { courier?: string; level?: string; key?: string; payment?: string; weight_band?: string; min_parcels?: number; limit?: number; offset?: number }
export const getScorecard = async (f: ScorecardFilters = {}) => rowsOf<ScorecardCell>(await v2call('GET', `${S}/scorecard`, { params: clean({ limit: 100, ...f }) }));
export const runScorecard = () => v2call<{ id: string | null; status: string | null; error_words: string | null; cells_written: number | null }>('POST', `${S}/scorecard/run`, { data: {} });
export const pauseCourier = (courierId: string, reason: string) => v2call('POST', `${S}/couriers/${encodeURIComponent(courierId)}/pause`, { data: { reason } });
export const resumeCourier = (courierId: string) => v2call('POST', `${S}/couriers/${encodeURIComponent(courierId)}/resume`, { data: {} });

/* ── Insights: the three panels ───────────────────────────────────────────── */

export interface StageSpanStat { span: string; words?: string; count: number; median_secs: number | null; p90_secs: number | null; target_secs: number; alert_secs: number; breaches: number }
export interface PromiseDay { day: string; placed: number; sealed_in_time: number; handed_over_same_day: number; kept: number; percent_milli: number | null; percent?: number | null }
const panelWindow = (from?: string, to?: string) => clean({ from, to });
export const getStagesPanel = async (from?: string, to?: string) => {
  const d: any = await v2call('GET', `${I}/panels/fulfilment-stages`, { params: panelWindow(from, to) });
  return rowsOf<StageSpanStat>(d?.spans ?? d?.items ?? d).rows;
};
export const getCourierPanel = async (limit = 100) => rowsOf<ScorecardCell>(await v2call('GET', `${I}/panels/courier-scorecard`, { params: { limit } }));
export const getPromisePanel = async (from?: string, to?: string) => {
  const d: any = await v2call('GET', `${I}/panels/promise-kept`, { params: panelWindow(from, to) });
  return rowsOf<PromiseDay>(d?.days ?? d?.items ?? d).rows;
};

/* ── Channels (FLOW-12) ───────────────────────────────────────────────────── */

export interface ChannelCard { id: string | null; platform_code: string | null; display_name: string; is_active: boolean; inventory_buffer_pct: string | number | null }
export interface ChannelDoor { leg: string; label: string; door: 'api' | 'file' | 'panel' | string; declared: boolean; reason: string; file_kind: string | null }
export interface ChannelDoors {
  channel: ChannelCard; plugin: string | null; connected_as: 'plugin' | 'custom' | 'mixed' | string;
  doors: ChannelDoor[]; undocumented: Array<{ leg: string; label: string; needs: string }>;
  sync_orders: boolean; inventory_file_every_minutes: number | null;
}
const CH = (id: string) => `${C}/channels/${encodeURIComponent(id)}`;
export const getChannelDoors = (id: string) => v2call<ChannelDoors>('GET', `${CH(id)}/doors`);
export const putChannelDoors = (id: string, body: { doors?: Record<string, 'api' | 'file'>; inventory_file_every_minutes?: number }) =>
  v2call<ChannelDoors>('PUT', `${CH(id)}/doors`, { data: body });

export interface ChannelProfile {
  ships: 'channel' | 'self' | string; invoice: 'ours' | 'channel' | string; customer_messages: boolean;
  ship_by_priority: boolean; manifest_group: string; packing_note: string | null; operator_gstin: string | null; tcs_collected: boolean;
}
export const getChannelProfile = (id: string) => v2call<ChannelProfile>('GET', `${CH(id)}/profile`);
export const putChannelProfile = (id: string, body: Partial<Omit<ChannelProfile, 'customer_messages'>>) => v2call<ChannelProfile>('PUT', `${CH(id)}/profile`, { data: body });

export interface LayoutField { key: string; label: string; hint?: string; required?: boolean; example?: string | number; default_header?: string | null }
export interface ChannelLayout {
  kind: string; label: string; direction: 'in' | 'out' | string; source: 'store' | 'platform' | 'growcord' | 'none' | string;
  fields: any; mapping: Record<string, string> | null; store_copy: Record<string, string> | null; store_options: any; store_updated_at: string | null;
  growcord_preset: any; columns: Array<{ key: string; header: string }>; options: any; placeholder: boolean;
}
export const getChannelLayouts = (id: string) => v2call<{ channel: ChannelCard; layouts: ChannelLayout[] }>('GET', `${CH(id)}/layouts`);
export const putChannelLayout = (id: string, kind: string, mapping: Record<string, string>, options?: Record<string, unknown>) =>
  v2call<ChannelLayout>('PUT', `${CH(id)}/layouts/${encodeURIComponent(kind)}`, { data: options ? { mapping, options } : { mapping } });
export const copyChannelPreset = (id: string, kind: string) => v2call<ChannelLayout>('POST', `${CH(id)}/layouts/${encodeURIComponent(kind)}/copy-preset`, { data: {} });
export const resetChannelLayout = (id: string, kind: string) => v2call<ChannelLayout>('DELETE', `${CH(id)}/layouts/${encodeURIComponent(kind)}`);

export interface DispatchNotice { order_ref: string; order_id: string | null; order_number: string | null; item_ref: string | null; sku: string | null; external_sku: string | null; quantity: number; awb: string; courier: string; shipped_on: string; invoice_number: string | null }
export const getDispatchPending = (id: string) => v2call<{ items: DispatchNotice[]; total: number; door: string }>('GET', `${CH(id)}/export-dispatch`);

export interface PullReport { pulled: number; created: Array<{ order_ref: string; order_number: string }>; duplicates: number; parked: Array<{ order_ref: string; message: string }>; failed: any[]; unreadable: any[]; more: boolean; returns: any; settlement: any; error: string | null }
export const pullChannelOrders = (id: string) => v2call<{ by_api: boolean; report: PullReport | null }>('POST', `${CH(id)}/orders/pull`, { data: {} });
export const confirmChannelDispatch = (id: string) => v2call<{ result: { total: number; ok: number; error: number; errors: any[] } | null }>('POST', `${CH(id)}/dispatch/confirm`, { data: {} });
export const pushChannelPrices = (id: string) => v2call<{ result: { total: number; ok: number; error: number; errors: any[] } | null }>('POST', `${CH(id)}/prices/push`, { data: {} });
export const retryChannelDocument = (id: string, orderRef: string) => v2call('POST', `${CH(id)}/order-documents/${encodeURIComponent(orderRef)}/retry`, { data: {} });

export interface UnmappedSkus { ours: Array<{ variation_id: string | null; sku: string | null; name: string | null }>; theirs: Array<{ code: string | null; lines: number | null; last_seen: string | null }> }
export const getUnmapped = (id: string, limit = 200) => v2call<UnmappedSkus>('GET', `${CH(id)}/sku-mappings/unmapped`, { params: { limit } });

export interface ChannelReturn { [k: string]: any }
export const getChannelReturns = (id: string, limit = 50) => v2call<ChannelReturn[]>('GET', `${CH(id)}/returns`, { params: { limit } });
export interface SettlementLine { [k: string]: any }
export const getSettlementLines = (id: string, state?: string, limit = 100) => v2call<SettlementLine[]>('GET', `${CH(id)}/settlement-lines`, { params: clean({ state, limit }) });

/** A file the server builds, as bytes and a file name (the dispatch confirmation, the price file). */
export interface FileAnswer { blob: Blob; fileName: string }
const fileName = (h: any, fallback: string): string => {
  const cd = String(h?.['content-disposition'] ?? '');
  const m = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(cd);
  return m ? decodeURIComponent(m[1]) : fallback;
};
async function download(method: 'GET' | 'POST', url: string, params: Record<string, unknown> | undefined, fallback: string): Promise<FileAnswer> {
  const res = await v2http.request({ method, url, params, data: method === 'POST' ? {} : undefined, responseType: 'blob' });
  return { blob: res.data as Blob, fileName: fileName(res.headers, fallback) };
}
export const downloadDispatchFile = (id: string) => download('POST', `${CH(id)}/export-dispatch`, undefined, 'dispatch.xlsx');
export const downloadPriceFile = (id: string, format?: 'csv' | 'xlsx', onlyMapped?: boolean) =>
  download('GET', `${CH(id)}/export-price/file`, clean({ format, only_mapped: onlyMapped }), 'prices.xlsx');
export const downloadInventoryFile = (id: string, format?: 'csv' | 'xlsx') =>
  download('GET', `${CH(id)}/export-inventory/file`, clean({ format }), 'stock.xlsx');

/** A record file (returns, settlement, SKU mapping sheet): the preview and the apply, as the one importer takes them. */
export interface RecordProblem { row?: number; line?: number; field?: string | null; message: string }
export interface RecordFile {
  purpose: string; rows: number; records: number; written: number; known: number; problems: RecordProblem[];
  unmatched: string[]; by_kind: Record<string, number>; rejected: boolean; dry_run: boolean; import_id: string | null;
}
export interface RecordPreview {
  headers: string[]; sample_rows: Array<Record<string, any>>; row_count: number; fields: LayoutField[] | any;
  guessed: Record<string, string>; mapping: Record<string, string>; mapping_source: string;
  missing: Array<{ key: string; label: string }>; record_plan: RecordFile | null;
}
const form = (file: File, parts: Record<string, string>) => { const f = new FormData(); f.append('file', file); for (const [k, v] of Object.entries(parts)) f.append(k, v); return f; };
export const previewChannelFile = (id: string, file: File, purpose: string) =>
  v2call<RecordPreview>('POST', `${CH(id)}/import/preview`, { data: form(file, { purpose }) });
export const applyRecordFile = async (id: string, file: File, purpose: string, mapping: Record<string, string>, dryRun: boolean): Promise<RecordFile> => {
  const d: any = await v2call('POST', `${CH(id)}/import/apply`, { data: form(file, { purpose, mapping: JSON.stringify(mapping), dry_run: String(dryRun), dryRun: String(dryRun) }) });
  return (d?.records ?? d) as RecordFile;
};
/** A record file is all or nothing: the 422 carries the report in `details.result`. */
export const recordRefusal = (e: any): RecordFile | null => {
  const r = e?.response?.data?.details?.result ?? e?.response?.data?.details?.report ?? null;
  return r && typeof r === 'object' && Array.isArray(r.problems) ? (r as RecordFile) : null;
};

/* ── words every FLOW screen shares ───────────────────────────────────────── */

/** Paise as rupees text; an absent figure is a dash. */
export const paiseText = (minor: number | null | undefined): string => (minor === null || minor === undefined ? '-' : fmtMinor(minor));
/** Thousandths of a percent (`delivered_pct_milli` 93500 is 93.5 percent). */
export const milliPct = (m: number | null | undefined): string => (m === null || m === undefined ? '-' : `${(m / 1000).toFixed(1)}%`);
/** Tenths of a day (`median_days_tenths` 28 is 2.8 days). */
export const tenthsDays = (t: number | null | undefined): string => (t === null || t === undefined ? '-' : `${(t / 10).toFixed(1)} days`);

/** Seconds as the shortest plain duration: "45 seconds", "3 min 20 s", "2 h 5 min". */
export function durationText(secs: number | null | undefined): string {
  if (secs === null || secs === undefined || !Number.isFinite(secs)) return '-';
  const s = Math.max(0, Math.round(secs));
  if (s < 60) return `${s} second${s === 1 ? '' : 's'}`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 ? `${m} min ${s % 60} s` : `${m} min`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
}

/** The runs a step goes through, in the order a person thinks of them. */
export const STEP_ORDER = ['release', 'courier', 'invoice', 'message'] as const;
export const STEP_WORDS: Record<string, string> = {
  release: 'Send to the warehouse', courier: 'Book the courier', invoice: 'Issue the invoice', message: 'Tell the customer',
};
export const STEP_STATUS_WORDS: Record<string, string> = {
  waiting: 'Waiting its turn', claimed: 'Being worked on now', done: 'Done', failed: 'Failed, will try again',
  held: 'Held for a person', skipped: 'Skipped', cancelled: 'Cancelled',
};
export const STAGE_WORDS: Record<string, string> = {
  placed: 'Order placed', confirmed: 'Confirmed', released: 'Sent to the warehouse', pick_assigned: 'Pick given to a picker',
  first_scan: 'First scan', pick_done: 'Picking finished', at_bench: 'At the pack bench', sealed: 'Sealed, ready for the courier',
  label_ready: 'Courier label ready', invoice_issued: 'Invoice issued', message_sent: 'Customer told', handed_over: 'Handed to the courier',
};
/** A time target runs between two stamps (plan 35 section 3.7); the span word is the board's, lower case with no marks. */
export const SPAN_STAGES: Record<string, { from: string; to: string }> = {
  confirm: { from: 'placed', to: 'confirmed' }, assign: { from: 'confirmed', to: 'pick_assigned' },
  firstscan: { from: 'pick_assigned', to: 'first_scan' }, pick: { from: 'first_scan', to: 'pick_done' },
  pack: { from: 'at_bench', to: 'sealed' }, label: { from: 'confirmed', to: 'label_ready' },
  invoice: { from: 'confirmed', to: 'invoice_issued' }, total: { from: 'placed', to: 'sealed' },
};
export const spanKey = (s: string): string => s.toLowerCase().replace(/[^a-z]/g, '');
export const MODE_WORDS: Record<string, string> = {
  best_performance: 'Best', cheapest: 'Cheapest', fastest: 'Fastest', custom_order: 'Fixed order',
};
export const PAYMENT_WORDS: Record<string, string> = { cod: 'Cash on delivery', prepaid: 'Paid online' };
export const BAND_WORDS: Record<string, string> = {
  up_to_500g: 'Up to 500 g', up_to_1kg: 'Up to 1 kg', up_to_2kg: 'Up to 2 kg', up_to_5kg: 'Up to 5 kg', over_5kg: 'Over 5 kg',
};
export const LEVEL_WORDS: Record<string, string> = { pin_prefix: 'PIN code area', state: 'State', national: 'All India' };
export const SOURCE_WORDS: Record<string, string> = { direct: 'Direct account', panel: 'Through a panel' };
