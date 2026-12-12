/**
 * The company's side of a country store's checkout (INTL-ADMIN-CHK-1, program INTL-2; owner 7 Dec 2026: "use singlar
 * growcord checkout like we planned so it support multi currency multi country multi national chcekout system").
 * One typed call per route; nothing else in the admin talks to these routes. The inventory of every route, its
 * permission, request and answer fields and refusals is `.runs/INTL-2/A-CHK-1-routes.md` in growcord-rs (read from the
 * backend at origin/main 9c65d4ea); each line below names the file it was read from.
 *
 * Commerce (`/api/v2/commerce`, apps/commerce/core/src/api):
 *   GET  /country-checkout/lots?variation_id                      products.read    country_checkout.rs:42
 *   POST /country-checkout/lots/{batch_id}/export-eligibility     products.manage  country_checkout.rs:51
 *   POST /country-checkout/orders/{id}/screening                  orders.approve   country_checkout.rs:61
 *   GET  /country-checkout/orders, GET /pricing/fx/presentment, GET /country-checkout/lots (no variation_id) and
 *   GET  /payments/store/country-stores/rules: the reads of `.runs/INTL-2/B-CHK-2-contract.md` (R1 to R4), not live
 *   until the next build; each answers 404 or 503 until then and every use degrades.
 *   GET  /country-returns/policies                                settings.read    country_returns.rs:116
 *   PUT  /country-returns/policies/{store_id}                     settings.manage  country_returns.rs:124
 *   GET  /pricing/store-prices/sheet/template                     products.read    pricing/store_prices.rs:120
 *   POST /pricing/store-prices/sheet/dry-run                      products.manage  pricing/store_prices.rs:129
 *   POST /pricing/store-prices/sheet/apply                        products.manage  pricing/store_prices.rs:139
 *   GET  /pricing/store-prices/sheet/runs                         products.read    pricing/store_prices.rs:151
 *   POST /pricing/fx/presentment                                  accounting.post  pricing/store_prices.rs:190
 *   (INTL-PRICE-3, wt-price3 d341a9a8, docs/PORT_NOTES/INTL-PRICE-3.md) GET sheet/runs/{id}/lines, GET .../store-prices/sources,
 *   PUT .../store-prices/sources, GET .../store-prices/overview, POST /pricing/export-bases/freeze (accounting.post); the
 *   template takes store, track, multiplier, brand_id; the apply's `file` is optional. Not live until the next build.
 * Payments (`/api/v2/payments`, apps/payments/core/src/api/country.rs, mod.rs:345):
 *   GET  /store/country-stores                                    settings.manage
 *   PUT  /store/country-stores/{store_id}                         settings.manage
 *   GET  /store/country-payments                                  orders.read
 *   GET  /store/country-payments/unmatched                        orders.read
 *   POST /store/country-payments/{intent_id}/refund               orders.approve
 *   GET  /store/three-ds-basis                                    settings.manage
 *   PUT  /store/three-ds-basis/{provider}/{mode}                  settings.manage
 *   POST /store/country-stores/{store_id}/remove                  settings.manage   (INTL-MONEY-2: switch off; the id `default` removes the default)
 *   POST /store/country-stores/{store_id}/follow-default          settings.manage
 *   GET  /country-checkout/duties-decision                        settings.read     (INTL-SELL-2)
 *   PUT  /country-checkout/duties-decision                        settings.manage
 *   GET  /store/country-live                                      settings.manage   (INTL-BASIS-1, api/country.rs live)
 *   PUT  /store/country-live                                      settings.manage   (INTL-BASIS-1, api/country.rs set_live)
 * Legal basis (`/api/v2/commerce/legal-basis`, apps/commerce/core/src/api/legal_basis.rs, INTL-BASIS-1):
 *   GET  /risk-acceptances                                        settings.manage
 *   GET  /risk-acceptances/{id}/document                          settings.manage   ({url, expires_in}, a link for a few minutes)
 *   POST /risk-acceptances (multipart)                            settings.manage
 *   POST /risk-acceptances/{id}/events                            settings.manage
 *
 * All mount only with the server's international switch (`GC_INTL_ROUTES`); with it off they answer the host's own
 * 404, which `isNotServed` (lib/v2/erp.ts) reads as "not switched on yet". Money in the payments answers is a plain
 * `*_minor` integer beside its `currency`; `moneyOf` turns the pair into the wire Money that `formatMoney` shows in
 * its own currency with that currency's own digits. A write names a person's reason (5 to 300 characters).
 */
import { call } from './org';
import { v2call, type ListMeta } from './http';
import type { Money } from './money';

const COMMERCE = '/api/v2/commerce';
const PAYMENTS = '/api/v2/payments/store';
const LEGAL = '/api/v2/commerce/legal-basis';

/** The reason the server takes on every one of these writes (country_checkout.rs:117, payments country.rs:106). */
export const REASON = { min: 5, max: 300 } as const;
/** The longest approval note or rate note the price routes take (store_prices.rs:386, :730). */
export const NOTE_MAX = 500;

/* ── shapes ──────────────────────────────────────────────────────────────── */

/** One lot of a pack and its live export flag (country_checkout.rs:78). */
export interface Lot {
  batch_id: string;
  batch_number: string | null;
  variation_id: string;
  qty_on_hand: number;
  expiry_date: string | null;
  mfg_date: string | null;
  /** null = never flagged, which counts as not eligible. */
  export_eligible: boolean | null;
  reason: string | null;
  set_by: string | null;
  set_at: string | null;
}

/** A country payment of this store's account (payments country.rs:437). Instants are RFC 3339. */
export interface CountryPayment {
  intent_id: string;
  status: string;
  cancel_reason: string | null;
  country_store_id: string | null;
  attempt_id: string | null;
  order_id: string | null;
  order_number: string | null;
  provider: string | null;
  gateway_ref: string | null;
  payment_ref: string | null;
  amount_minor: number;
  captured_minor: number;
  refunded_minor: number;
  currency: string;
  books_minor: number | null;
  books_currency: string | null;
  mode: string;
  method: string | null;
  three_ds: string | null;
  three_ds_reported: string | null;
  three_ds_basis: string | null;
  three_ds_decision: string | null;
  three_ds_basis_recorded_by: string | null;
  three_ds_basis_problem: string | null;
  created_at: string | null;
  authorised_at: string | null;
  captured_at: string | null;
}
/**
 * One country order and its payment's screening, from `GET /country-checkout/orders` (B-CHK-2 contract R1). Every
 * field is always present; `capture_by` is the deadline stored at authorisation and `lapsed` the server's own flag.
 */
export interface ScreenedPayment {
  order_id: string;
  order_number: string | null;
  store_id: string;
  screening: string;
  gateway: string;
  amount_minor: number;
  currency: string;
  authorised_at: string;
  capture_by: string;
  lapsed: boolean;
  captured_at: string | null;
  decided_at: string | null;
  decision_reason: string | null;
}
/** A page of them: the rows, with the page's `total` kept as list metadata (`listMeta`, lib/v2/http.ts). */
export type ScreenedPayments = ScreenedPayment[] & ListMeta;

/** One currency's rate in force for a quarter (R2). `buffer_pct` is decimal as the server writes it. */
export interface RateInForce {
  currency: string;
  rate_to_inr: string;
  buffer_pct: number | string;
  valid_from: string;
  valid_to: string;
  locked_at: string | null;
  note: string | null;
}
export interface RatesInForce { quarter: string; rates: RateInForce[] }

/** The store's lots, one page (R3, no `variation_id`). */
export interface StoreLots { lots: Lot[]; total: number; limit: number; offset: number }

/** What a country store's payment methods may be set to (R4). */
export interface CountryStoreRules {
  providers: string[];
  methods: string[];
  capture_window_min_hours: number;
  capture_window_max_hours: number;
  three_ds: string;
}

export interface CountryPayments { payments: CountryPayment[]; next_before_ms: number | null }

/** A captured country payment that paid no order (payments country.rs:236). */
export interface UnmatchedPayment {
  intent_id: string;
  country_store_id: string | null;
  attempt_id: string | null;
  provider: string | null;
  gateway_ref: string | null;
  payment_ref: string | null;
  captured_minor: number;
  refunded_minor: number;
  refundable_minor: number;
  currency: string;
  books_minor: number | null;
  books_currency: string | null;
  mode: string;
  method: string | null;
  three_ds: string | null;
  three_ds_basis: string | null;
  three_ds_decision: string | null;
  captured_at: string | null;
}

export interface CountryRefund {
  intent_id: string;
  refund_ref: string;
  amount_minor: number;
  currency: string;
  books_minor: number | null;
  books_currency: string | null;
  status: string;
}

/** One country store's payment methods (payments country.rs:34); `problem` says why the entry refuses every payment. */
export interface CountryStorePayments {
  store_id: string;
  provider: string | null;
  methods: string[];
  capture_window_hours: number | null;
  three_ds: string;
  problem: string | null;
  /** `own` (a store's own entry) or `default`; absent on a server that has no default methods yet. */
  source?: 'own' | 'default' | string;
}
/** The methods set once for every country store with no entry of its own (INTL-MONEY-2); it has no store id. */
export interface CountryDefaultPayments {
  provider: string | null;
  methods: string[];
  capture_window_hours: number | null;
  three_ds: string;
  problem: string | null;
  source?: string;
}
/**
 * `GET /store/country-stores`: `stores` are the stores with methods of their own; `default`, `off` and `note` exist only on
 * a server with INTL-MONEY-2 (an older answer holds `stores` alone, which every reader keeps working with).
 */
export interface CountryStoresAnswer {
  stores: CountryStorePayments[];
  default?: CountryDefaultPayments | null;
  off?: Array<{ store_id: string }>;
  note?: string | null;
}

/** What counts as 3-D Secure on one gateway account (payments country.rs:674). */
export interface ThreeDsBasis {
  provider: string;
  mode: string;
  basis: string;
  recorded: string | null;
  decision: string | null;
  reason: string | null;
  key_id: string | null;
  account_source: string | null;
  recorded_by: string | null;
  recorded_at: string | null;
  current_key_id: string | null;
  current_source: string | null;
  problem: string | null;
  changes: number;
}

/** The fields of a stored returns policy (domain/country_returns.rs ENTRY_FIELDS); decimals are rupees as text. */
export interface PolicyEntry {
  window_days?: number | string | null;
  fast_lane_hours?: number | string | null;
  auto_approve_photo_max?: number | string | null;
  evidenced_named_person_max?: number | string | null;
  auto_approve_evidenced?: boolean | null;
  returnless_per_customer_12m?: number | string | null;
  b2b_return_min_fob?: number | string | null;
}
export interface CountryPolicy {
  /** Null for the policy set for all country stores. */
  store_id: string | null;
  code?: string | null;
  /** `own`, `default` (the store follows the one for all stores) or `none`; absent on a server before INTL-SELL-2. */
  source?: 'own' | 'default' | 'none' | string;
  entry: PolicyEntry;
  problem: string | null;
}
/** A country store that sells under no returns policy (INTL-SELL-2 `without_policy`). */
export interface StoreWithoutPolicy { store_id: string; code?: string | null }
/** The policies read in either answer shape: the old `{items}` alone, or the new one with the default and the stores without. */
export interface CountryPolicies {
  default: CountryPolicy | null; items: CountryPolicy[]; without_policy: StoreWithoutPolicy[];
  /** True when the answer is the INTL-SELL-2 one (it always carries `without_policy`); today's live answer is `{items}` alone. */
  newShape: boolean;
}

/** What a country store does where Growcord Ship holds no import duty rule (INTL-SELL-2). */
export interface DutiesChange { choice: 'door' | 'refuse' | string; reason: string; who: string; at: string | null; except: string[] }
export interface DutiesDecision {
  choice: 'door' | 'refuse' | string;
  reason: string | null;
  decided_by: string | null;
  decided_at: string | null;
  changes: number;
  except: string[];
  history: DutiesChange[];
  problem: string | null;
}
/** The words a person reads before choosing to sell where no duty estimate exists (INTL-SELL-2 round 3, word for word). */
export const DUTIES_DOOR_SENTENCE = 'For a country with no import rules on file, the store gives the buyer no duty estimate and does not check whether that country makes a foreign seller collect its tax at the time of sale.';
/** The reason the duties decision takes (country_returns.rs decision_reason). */
export const DUTIES_REASON = { min: 10, max: 300 } as const;

/** What a policy write sends: a field left out takes the server's default (the entry is replaced whole). */
export interface PolicyBody {
  window_days: number;
  fast_lane_hours?: number;
  auto_approve_photo_max?: string;
  evidenced_named_person_max?: string;
  auto_approve_evidenced?: boolean;
  returnless_per_customer_12m?: number;
  b2b_return_min_fob?: string;
  reason: string;
}

/** One line of a price sheet's report (contract price_sheet.rs `PriceSheetLine`). Cost and margin figures are not read here. */
export interface SheetLine {
  line: number;
  sku: string;
  store: string;
  store_id: string | null;
  track: string | null;
  mode: string | null;
  price: Money | null;
  status: string;
  reason: string | null;
  problems: Array<{ column: string | null; code: string; message: string }>;
}
/** The lowest and highest price one sheet sets for a store and track (price_sheet.rs `PriceSheetRange`). */
export interface SheetRange { store_id: string; store: string; track: string; lines: number; lowest: Money; highest: Money }
/** What a whole sheet holds, over every line (price_sheet.rs `PriceSheetSummary`; INTL-PRICE-3, absent on an older server). */
export interface SheetSummary {
  by_status: Record<string, number>;
  by_problem_code: Record<string, number>;
  by_factor: Record<string, number>;
  price_ranges: SheetRange[];
}
/** price_sheet.rs `PriceSheetReport`; the last four fields exist from INTL-PRICE-3 only. */
export interface SheetReport {
  run_id: string | null;
  mode: string;
  file_sha256: string;
  quarter: string;
  rows_total: number;
  rows_ready: number;
  rows_unchanged: number;
  rows_needing_approval: number;
  rows_problem: number;
  approval_required: boolean;
  lines_total?: number;
  lines_truncated?: boolean;
  summary?: SheetSummary;
  lines: SheetLine[];
}
/** price_sheet.rs `PriceSheetLinesPage`: one page of a run's lines, planned again from the kept file. */
export interface SheetLinesPage {
  run_id: string; status: string | null; total: number; limit: number; offset: number; lines: SheetLine[];
  /** The whole sheet's counts and summary, over every line (INTL-PRICE-3 round 3; absent on a server without them). */
  rows_total?: number; rows_ready?: number; rows_unchanged?: number; rows_needing_approval?: number; rows_problem?: number;
  approval_required?: boolean; summary?: SheetSummary;
}
/** The line states a lines read can be narrowed to (store_prices.rs `LinesQuery.status`). */
export const LINE_STATES = ['problem', 'needs_approval', 'ready', 'unchanged'] as const;
/** The most lines a lines page returns (store_prices.rs `LINES_CAPS`). */
export const LINES_PAGE = 50;

/** One recorded price sheet run (views.rs `SheetRunView`; `file_kept`, `run_by`, `applied_by`, `approved_by` from INTL-PRICE-3). */
export interface SheetRun {
  id: string;
  mode: string;
  dry_run_id: string | null;
  file_name: string | null;
  quarter: string;
  rows_total: number;
  rows_ready: number;
  rows_unchanged: number;
  rows_problem: number;
  rows_needing_approval: number;
  file_kept?: boolean;
  /** The sheet's author (the person who checked it), an id. */
  run_by?: string;
  applied_by?: string | null;
  /** Names of those people, when the server sends them (views.rs `SheetRunView`, INTL-PRICE-4); absent when unknown or on an older server. */
  run_by_name?: string | null;
  applied_by_name?: string | null;
  approved_by_name?: string | null;
  created_at: string | null;
}
/** A page of runs: the rows, with the page's `total` kept as list metadata (`listMeta`, lib/v2/http.ts). */
export type SheetRuns = SheetRun[] & ListMeta;

/** overview.rs `CurrencyRateStateView`. */
export interface OverviewRate { currency: string; locked: boolean; buffer_pct: number | string | null; stores: string[] }
/** overview.rs `BaseCountsView`. */
export interface OverviewBases {
  available: boolean; packs: number; frozen: number; cost_plus_signed: number; without_base: number;
  no_selling_price: number; no_tax_rate: number; would_freeze: number;
}
/** overview.rs `QuarterBlockView` (`quarter` is the quarter's first day). */
export interface OverviewQuarter { quarter: string; rates: OverviewRate[]; bases: OverviewBases }
/** overview.rs `StoreOverviewView`. */
export interface OverviewStore {
  store_id: string; code: string; name: string | null; currency: string | null; rate_locked: boolean; next_rate_locked: boolean;
  source_state: string; source_store_id: string | null; source_code: string | null; source_fault: string | null;
  prices_available: boolean; fixed_packs: number; multiplier_packs: number; priced_packs: number;
}
/** overview.rs `RolloverView`. */
export interface OverviewRollover { starts_on: string | null; stores_without_rate: string[]; packs_without_base: number }
/** overview.rs `StorePricesOverviewView`. */
export interface PricesOverview { quarter: OverviewQuarter; next_quarter: OverviewQuarter | null; stores: OverviewStore[]; rollover: OverviewRollover }

/** store_prices.rs `freeze` reply, views.rs `ExportFreezeView`. */
export interface FreezeOutcome { quarter: string; frozen: number; skipped_no_list_price: string[]; skipped_no_gst_rate: string[] }

/** sources.rs `StoreSourceView`. */
export interface PriceSourceStore {
  store_id: string; code: string; name: string | null; currency: string | null;
  /** `own`, `follows` (its own entry) or `follows_default` (its currency's default). */
  state: string; source_store_id: string | null; source_code: string | null; fault: string | null;
}
/** sources.rs `SourceDefaultView`. */
export interface PriceSourceDefault { currency: string; source_store_id: string; source_code: string | null }
/** sources.rs `StorePriceSourcesView` (GET and the PUT's reply). */
export interface PriceSources {
  stores: PriceSourceStore[]; default: PriceSourceDefault[];
  decided_by: string | null; decided_at: string | null; reason: string | null; changes: number; problem: string | null;
  /** The stored record's version (the time it was recorded, milliseconds; 0 when nothing is stored). sources.rs `StorePriceSourcesView.version` (INTL-PRICE-4); absent on an older server. */
  version?: number;
  /** The record exactly as stored (INTL-PRICE-3 round 3; absent on a server without it, which then cannot be changed from here). */
  stored?: { default: Record<string, string>; stores: Record<string, string> };
}
/** The PUT's body: the WHOLE record (sources.rs `SourcesBody`; `default` and `stores` both required, `{}` allowed). */
/** `based_on` = the `version` the screen read (sources.rs `SourcesBody.based_on`); sent only when the read carried one. */
export interface PriceSourcesBody { default: Record<string, string>; stores: Record<string, string>; reason?: string; based_on?: number }
/** The longest reason the sources PUT takes (sources.rs `set`: 300 characters). */
export const SOURCES_REASON_MAX = 300;

export interface LockedRate { currency: string; quarter: string; rate_to_inr: string; buffer_pct: number | string }

/** The three kinds of signed risk paper the server accepts (legal_basis.rs `preset`). */
export const RISK_PRESETS = ['export_open', 'personal_import', 'b2b_importer'] as const;
export type RiskPreset = (typeof RISK_PRESETS)[number];
/** What the server accepts as the signer's capacity. */
export const RISK_CAPACITIES = ['proprietor', 'director'] as const;
export type RiskCapacity = (typeof RISK_CAPACITIES)[number];
/** The events a record takes (legal_basis.rs). */
export type RiskEventKind = 'confirmed' | 'renewed' | 'withdrawn' | 'superseded';
/** The reason the legal basis events take, and the statement's and the file's limits (legal_basis.rs). */
export const RISK_REASON = { min: 10, max: 1000 } as const;
export const RISK_STATEMENT = { min: 40, max: 4000 } as const;
export const RISK_FILE_MAX_BYTES = 10 * 1024 * 1024;
export const RISK_FILE_TYPES = 'application/pdf,image/jpeg,image/png,image/webp';

/** One event in a risk paper's history. */
export interface RiskEvent {
  id: string;
  event: RiskEventKind | string;
  review_on: string | null;
  superseded_by: string | null;
  reason: string | null;
  actor_id: string;
  actor_name: string | null;
  created_at: string | null;
}
/** One signed risk paper. `state` is the platform's own reading; no document or storage key is ever sent. */
export interface RiskAcceptance {
  id: string;
  preset: RiskPreset | string;
  country_list: string[];
  statement: string;
  signatory_name: string;
  signatory_capacity: RiskCapacity | string;
  board_resolution_ref: string | null;
  signatory_person_id: string;
  signed_on: string;
  first_review_on: string;
  review_on: string;
  document_sha256: string;
  state: string;
  confirmed: boolean;
  created_by: string;
  created_by_name: string | null;
  created_at: string | null;
  events: RiskEvent[];
}
export interface RiskAcceptances { today: string; records: RiskAcceptance[] }

/** The new paper's fields; `countries` are ISO codes and `file` the signed document. */
export interface NewRiskAcceptance {
  preset: string;
  countries: readonly string[];
  statement: string;
  signatory_name: string;
  signatory_capacity: string;
  board_resolution_ref?: string;
  signed_on: string;
  review_on: string;
  file: File;
}

/** One past decision about live money for country stores. */
export interface CountryLiveChange { on: boolean; reason: string; who: string; at: string | null }

/** Whether country stores take live money, from `GET /store/country-live`. */
export interface CountryLive {
  on: boolean;
  reason: string | null;
  decided_by: string | null;
  decided_at: string | null;
  changes: number;
  /** The past decisions, newest first. */
  history: CountryLiveChange[];
  operating_mode: 'live' | 'test' | string;
  problem: string | null;
}

/* ── reading the loose parts of an answer ────────────────────────────────── */

/** A payment's amount as the wire's Money, so `formatMoney` shows it in its own currency and digits. */
export const moneyOf = (minor: number, currency: string): Money => ({ minor, currency });

/** Money of an optional pair; null when either part is missing. */
export const moneyOfPair = (minor: number | null | undefined, currency: string | null | undefined): Money | null =>
  typeof minor === 'number' && currency ? moneyOf(minor, currency) : null;

/* ── the calls ───────────────────────────────────────────────────────────── */

/** A pack's lots: soonest expiry first. */
export const lotsOf = async (variationId: string): Promise<Lot[]> =>
  (await call<{ lots: Lot[] }>('GET', `${COMMERCE}/country-checkout/lots`, { params: { variation_id: variationId } })).lots ?? [];

/** The store's lots a page at a time, optionally by export eligibility. Never sent with a `variation_id` (the route refuses that). */
export const storeLots = (p: { export_eligible?: boolean; limit?: number; offset?: number } = {}) =>
  call<StoreLots>('GET', `${COMMERCE}/country-checkout/lots`, { params: { ...p } });

export const setExportEligibility = (batchId: string, body: { export_eligible: boolean; reason: string }) =>
  call<{ batch_id: string; flag_id: string; export_eligible: boolean; reason: string }>(
    'POST', `${COMMERCE}/country-checkout/lots/${encodeURIComponent(batchId)}/export-eligibility`, { data: body });

/** `clear` captures the payment; `refuse` releases the authorisation and cancels the order. */
export const decideScreening = (orderId: string, body: { decision: 'clear' | 'refuse'; reason: string }) =>
  call<{ order_id: string; decision: string }>('POST', `${COMMERCE}/country-checkout/orders/${encodeURIComponent(orderId)}/screening`, { data: body });

/**
 * A refused blob download carries its refusal as a Blob; read it once and put the JSON back, so every reader of a failure
 * (`errorText`, `OrgFailure`) sees the server's own words.
 */
const blobRefusal = async (e: unknown): Promise<never> => {
  const r = (e as { response?: { data?: unknown } } | null)?.response;
  if (r && r.data instanceof Blob) {
    try { r.data = JSON.parse(await r.data.text()); } catch { /* not JSON: leave the failure as it is */ }
  }
  throw e;
};

export const intlApi = {
  /** Country orders in one screening state with the stored capture deadline (R1; permission orders.read). */
  screenedOrders: (p: { screening?: string; store_id?: string; limit?: number; offset?: number } = {}) =>
    call<ScreenedPayments>('GET', `${COMMERCE}/country-checkout/orders`, { params: { ...p } }),
  /** The pricing rates in force for a quarter (R2; products.read). store_prices.rs `presentment_rates` (:1083), `RatesQuery` (:1076): `quarter` = the quarter's first day. */
  ratesInForce: (quarter?: string) =>
    call<RatesInForce>('GET', `${COMMERCE}/pricing/fx/presentment`, { params: quarter ? { quarter } : {} }),
  /** The providers, methods and window limits a country store's methods follow (R4; settings.manage). */
  countryStoreRules: () => call<CountryStoreRules>('GET', `${PAYMENTS}/country-stores/rules`),
  /** Country payments, newest first, a page at a time (`before_ms` is the last page's `next_before_ms`). */
  countryPayments: (p: { status?: string; limit?: number; before_ms?: number } = {}) =>
    call<CountryPayments>('GET', `${PAYMENTS}/country-payments`, { params: { ...p } }),
  unmatched: (limit = 100) => call<{ payments: UnmatchedPayment[] }>('GET', `${PAYMENTS}/country-payments/unmatched`, { params: { limit } }),
  refundUnmatched: (intentId: string, reason: string) =>
    call<CountryRefund>('POST', `${PAYMENTS}/country-payments/${encodeURIComponent(intentId)}/refund`, { data: { reason } }),
  countryStores: () => call<CountryStoresAnswer>('GET', `${PAYMENTS}/country-stores`),
  /** Switches a country store off (an own entry that says off); the id `default` removes the default methods. The answer is the list, with a `note`. */
  removeCountryStore: (storeId: string, reason: string) =>
    call<CountryStoresAnswer>('POST', `${PAYMENTS}/country-stores/${encodeURIComponent(storeId)}/remove`, { data: { reason } }),
  /** A store follows the default methods again (refused with the server's words while there is none). */
  followDefaultMethods: (storeId: string, reason: string) =>
    call<CountryStoresAnswer>('POST', `${PAYMENTS}/country-stores/${encodeURIComponent(storeId)}/follow-default`, { data: { reason } }),
  dutiesDecision: () => call<DutiesDecision>('GET', `${COMMERCE}/country-checkout/duties-decision`),
  /** Records the decision; `except` is always sent (an empty list is a valid answer). */
  setDutiesDecision: (body: { choice: 'door' | 'refuse'; reason: string; except: string[] }) =>
    call<DutiesDecision>('PUT', `${COMMERCE}/country-checkout/duties-decision`, { data: body }),
  setCountryStore: (storeId: string, body: { provider: string; methods: string[]; capture_window_hours: number; reason: string }) =>
    call<CountryStorePayments>('PUT', `${PAYMENTS}/country-stores/${encodeURIComponent(storeId)}`, { data: body }),
  /** Whether this store takes live money for its country stores (settings.manage). */
  countryLive: () => call<CountryLive>('GET', `${PAYMENTS}/country-live`),
  setCountryLive: (body: { on: boolean; reason: string }) => call<CountryLive>('PUT', `${PAYMENTS}/country-live`, { data: body }),
  /** The signed risk papers, newest first (settings.manage). */
  riskAcceptances: () => call<RiskAcceptances>('GET', `${LEGAL}/risk-acceptances`),
  /** A link to the signed paper that works for a few minutes. Open it at once; never keep or show it. */
  riskDocument: (id: string) => call<{ url: string; expires_in: number }>('GET', `${LEGAL}/risk-acceptances/${encodeURIComponent(id)}/document`),
  /** Enters a signed paper as multipart (settings.manage); the server hashes the file and names the signed-in person as signer. */
  createRiskAcceptance: (b: NewRiskAcceptance) => {
    const form = new FormData();
    form.append('preset', b.preset);
    form.append('country_list', b.countries.join(','));
    form.append('statement', b.statement);
    form.append('signatory_name', b.signatory_name);
    form.append('signatory_capacity', b.signatory_capacity);
    if (b.board_resolution_ref) form.append('board_resolution_ref', b.board_resolution_ref);
    form.append('signed_on', b.signed_on);
    form.append('review_on', b.review_on);
    form.append('file', b.file);
    return call<RiskAcceptance>('POST', `${LEGAL}/risk-acceptances`, { data: form });
  },
  /** Confirms, renews, withdraws or replaces one paper (settings.manage); answers the record. */
  riskEvent: (id: string, body: { event: RiskEventKind; reason: string; review_on?: string; superseded_by?: string }) =>
    call<RiskAcceptance>('POST', `${LEGAL}/risk-acceptances/${encodeURIComponent(id)}/events`, { data: body }),
  threeDsBases: () => call<{ accounts: ThreeDsBasis[] }>('GET', `${PAYMENTS}/three-ds-basis`),
  recordThreeDsBasis: (provider: string, mode: string, body: { basis: string; decision?: string; reason: string }) =>
    call<ThreeDsBasis>('PUT', `${PAYMENTS}/three-ds-basis/${encodeURIComponent(provider)}/${encodeURIComponent(mode)}`, { data: body }),
  /** Either answer shape: the old `{items}` (every item is a store's own) or the new one with `default`, `source` and `without_policy`. */
  policies: async (): Promise<CountryPolicies> => {
    const a = await call<{ default?: CountryPolicy | null; items?: CountryPolicy[]; without_policy?: StoreWithoutPolicy[] }>(
      'GET', `${COMMERCE}/country-returns/policies`);
    return { default: a?.default ?? null, items: Array.isArray(a?.items) ? a.items : [], without_policy: Array.isArray(a?.without_policy) ? a.without_policy : [], newShape: Array.isArray(a?.without_policy) };
  },
  /** `storeId` is a country store's id, or the word `default` for the policy of all country stores. */
  setPolicy: (storeId: string, body: PolicyBody) =>
    call<CountryPolicy>('PUT', `${COMMERCE}/country-returns/policies/${encodeURIComponent(storeId)}`, { data: body }),
  /**
   * The blank sheet as a CSV file (a Blob). store_prices.rs `template` (:564): no query = the blank template.
   */
  sheetTemplate: () => v2call<Blob>('GET', `${COMMERCE}/pricing/store-prices/sheet/template`, { responseType: 'blob' }).catch(blobRefusal),
  /**
   * A filled sheet (INTL-PRICE-3 part C). store_prices.rs `template` (:564) with `TemplateQuery` (:525): `store` (country
   * store id), `track` (`retail` | `b2b`), `multiplier` (text, above 0, at most 100, 4 decimals), `brand_id` repeated once per
   * maker (written into the path: the shared client would send `brand_id[]`). Writes nothing; the person still checks and applies.
   */
  sheetFilled: (q: { store: string; track: 'retail' | 'b2b'; multiplier: string; brandIds: readonly string[] }) => {
    const path = `${COMMERCE}/pricing/store-prices/sheet/template${q.brandIds.length ? `?${q.brandIds.map((id) => `brand_id=${encodeURIComponent(id)}`).join('&')}` : ''}`;
    return v2call<Blob>('GET', path, { responseType: 'blob', params: { store: q.store, track: q.track, multiplier: q.multiplier } }).catch(blobRefusal);
  },
  /**
   * Checks the sheet against this quarter's rates and the floor; records the run (and keeps the file), writes no price.
   * store_prices.rs `dry_run` (:640): multipart field `file`.
   */
  sheetDryRun: (file: File) => {
    const form = new FormData();
    form.append('file', file);
    return call<SheetReport>('POST', `${COMMERCE}/pricing/store-prices/sheet/dry-run`, { data: form });
  },
  /**
   * Applies the checked sheet: the SAME file and the dry run's id. store_prices.rs `apply` (:780), `ApplyFields` (:702):
   * text fields `dry_run_id`, `approval_note`; `file` optional.
   */
  sheetApply: (file: File, dryRunId: string, approvalNote?: string) => {
    const form = new FormData();
    form.append('file', file);
    form.append('dry_run_id', dryRunId);
    if (approvalNote) form.append('approval_note', approvalNote);
    return call<SheetReport>('POST', `${COMMERCE}/pricing/store-prices/sheet/apply`, { data: form });
  },
  /** Applies the checked sheet by its run id alone, from the file the server kept (same route and fields as above, no `file`). */
  sheetApplyRun: (dryRunId: string, approvalNote?: string) => {
    const form = new FormData();
    form.append('dry_run_id', dryRunId);
    if (approvalNote) form.append('approval_note', approvalNote);
    return call<SheetReport>('POST', `${COMMERCE}/pricing/store-prices/sheet/apply`, { data: form });
  },
  /**
   * A page of a run's lines, planned again from the kept file. store_prices.rs `run_lines` (:869), `LinesQuery` (:858):
   * `limit` (default 50, at most 200), `offset`, `status`; reply views.rs `SheetLinesView` = price_sheet.rs `PriceSheetLinesPage`.
   */
  runLines: (runId: string, p: { status?: string; limit?: number; offset?: number }) =>
    call<SheetLinesPage>('GET', `${COMMERCE}/pricing/store-prices/sheet/runs/${encodeURIComponent(runId)}/lines`, { params: { ...p } }),
  sheetRuns: (limit = 20, offset = 0) =>
    call<SheetRuns>('GET', `${COMMERCE}/pricing/store-prices/sheet/runs`, { params: { limit, offset } }),
  /**
   * Locks a currency's pricing rate for a quarter (once; never overwritten). `rate` is INR per one unit, as text.
   * store_prices.rs `lock_rate` (:1134), `LockRateBody` (:1120): `currency`, `quarter` (the quarter's first day, absent = this
   * quarter), `rate`, `buffer_pct`, `note` (at most 500).
   */
  lockRate: (body: { currency: string; quarter?: string; rate: string; buffer_pct: number; note?: string }) =>
    call<LockedRate>('POST', `${COMMERCE}/pricing/fx/presentment`, { data: body }),
  /**
   * What is missing before the country stores sell (INTL-PRICE-3 part E). overview.rs `get` with `OverviewQuery` (`quarter`, any
   * day of the quarter, absent = today's); reply `StorePricesOverviewView`. products.read.
   */
  overview: () => call<PricesOverview>('GET', `${COMMERCE}/pricing/store-prices/overview`),
  /**
   * Freezes the quarter's export base of every pack that can hold one (insert only). store_prices.rs `freeze` (:984),
   * `FreezeBody` (:977): `quarter` (first day, absent = this quarter); reply views.rs `ExportFreezeView`. accounting.post.
   */
  freezeBases: (body: { quarter?: string }) => call<FreezeOutcome>('POST', `${COMMERCE}/pricing/export-bases/freeze`, { data: body }),
  /** Every country store and where its prices come from. sources.rs `list`; reply `StorePriceSourcesView`. products.read. */
  priceSources: () => call<PriceSources>('GET', `${COMMERCE}/pricing/store-prices/sources`),
  /**
   * Records the WHOLE price source record. sources.rs `set`, `SourcesBody`; reply as the GET. products.manage, a person, the
   * operating store only.
   */
  setPriceSources: (body: PriceSourcesBody) => call<PriceSources>('PUT', `${COMMERCE}/pricing/store-prices/sources`, { data: body }),
};
