/**
 * Growcord Ship, as this store sees it through the shipper's own door (`/api/v2/ship/*`, growcord-rs
 * `apps/ship/core/src/api/ship_shipper.rs`). A staff session holding the store's own `shipments.read`
 * reads it and `shipments.manage` quotes and books (`needs`, ship_shipper.rs:269); the store must have
 * Growcord Ship switched on, else the door answers a typed `not_enabled` refusal that the screens show.
 *
 * Every answer is an `Owner` view (`views/door.rs`): sell side only. Money fields (`sell_price`, `gst`,
 * `sell_with_gst`, `final_sell`, `cod_amount`, a wallet leg's `amount`) arrive in rupees through `v2call`;
 * the opaque JSON parts (`charges[].amount_minor`, `charge_totals`, a rate card's `pricing`) stay in paise. The COD
 * statements (COD-PAY-1) and the COD remittance page (COD-RTO-1) are read with `keepMoney`: their money stays the
 * wire's `{minor, currency}`.
 *
 * The platform wallet (`/api/v2/platform/wallet`, walletAPI in services/api.ts) is the money Growcord Ship
 * freight comes off (`domain/booking.rs:494`, category `shipping`). Ship keeps its own copy of each
 * movement (`ship_wallet_ledger`) carrying the AWB and the platform transaction id (`platform_ref`), which
 * is how a wallet line is matched to its parcel here.
 */
import { v2call } from './http';
import { providerOf, shipmentAwb, shipmentCourier } from '../../components/shipments/shipmentFacts';
import { toMoney, type Money } from './money';
import { isoDate } from '../../utils/date';

const SHIP = '/api/v2/ship';
const seg = (s: string) => encodeURIComponent(s);

/* ── shapes ─────────────────────────────────────────────────────────────── */

/** One sell-side charge line on a parcel (`shipperCharge`, customer_view.rs:210). Paise. */
export interface GsCharge {
  id?: string;
  stage?: string | null;
  kind?: string | null;
  label?: string | null;
  amount_minor?: number | null;
  basis?: string | null;
  reference?: string | null;
  created_at?: string | null;
}

/** One line of a parcel's timeline in the shipper's words (`shipperEvent`, customer_view.rs). */
export interface GsEvent {
  id?: string;
  awb?: string | null;
  status?: string | null;
  board_status?: string | null;
  label?: string | null;
  description?: string | null;
  location?: string | null;
  occurred_at?: string | null;
  by?: string | null;
  courier_status?: string | null;
}

/** A Growcord Ship parcel (`ConsignmentOwnerView`). Money in rupees. */
export interface GsConsignment {
  id: string;
  consignment_number?: string | null;
  shipper_reference?: string | null;
  kind?: string | null;
  service_mode?: string | null;
  direction?: string | null;
  consignee?: Record<string, any> | null;
  origin_pincode?: string | null;
  destination_pincode?: string | null;
  zone_code?: string | null;
  payment_mode?: string | null;
  cod_amount?: number | null;
  cod_collected?: number | null;
  sell_price?: number | null;
  gst?: number | null;
  sell_with_gst?: number | null;
  final_sell?: number | null;
  /** What the store was charged, GST included, and the GST inside it (FINAL-GST-1; the backend's charged figure). Empty for a cancelled parcel. */
  charged_with_gst?: number | null;
  charged_gst?: number | null;
  /**
   * Where the parcel's return charge stands (ANALYTICS-RTO-1 review 1 S2; growcord-rs `jobs/rto_charge.rs`
   * charge_state): charged, waiting, not_charged (back before return charges started, or a return that cost
   * nothing), for_person (with the Growcord Ship team) or not_returned.
   */
  rto_charge_state?: string | null;
  courier_id?: string | null;
  /** The courier's name as Growcord Ship shows it (ConsignmentOwnerView `courier_name`). */
  courier_name?: string | null;
  awb?: string | null;
  status?: string | null;
  board_status?: string | null;
  chargeable_weight_g?: number | null;
  dead_weight_g?: number | null;
  volumetric_weight_g?: number | null;
  picked_up_at?: string | null;
  delivered_at?: string | null;
  edd_promised?: string | null;
  cancelled_at?: string | null;
  created_at?: string | null;
  charges?: GsCharge[] | null;
  charge_totals?: Record<string, number> | null;
  events?: GsEvent[] | null;
  /** The proof of delivery, on the one-parcel read only (GS-POD-1). */
  proof_of_delivery?: GsPod | null;
}

/** One file of a parcel's proof of delivery: `pod` (the signature or delivery record) or `photo` (taken at the door). */
export interface GsPodFile {
  id?: string | null;
  kind?: string | null;
  content_type?: string | null;
  bytes?: number | null;
  created_at?: string | null;
}

/**
 * A parcel's proof of delivery as Growcord Ship's door shows a store (GS-POD-1; growcord-rs domain/pod.rs
 * owner_view): the receiver's name, whether the buyer's one-time code confirmed it, the last four digits of the
 * receiver's phone and the kept files. Never the coordinates or why a try failed.
 */
export interface GsPod {
  /** kept, waiting, asked, not_offered, gave_up or not_delivered. */
  state?: string | null;
  /** What to tell the store while nothing is kept. */
  words?: string | null;
  /** Whether Fetch again may be used now. */
  can_ask?: boolean | null;
  courier?: string | null;
  kept_at?: string | null;
  received_by?: string | null;
  contact_last4?: string | null;
  otp_verified?: boolean | null;
  documents?: GsPodFile[] | null;
}

/** A page of parcels: `v2call` hands the door's `{items, total, limit, offset}` back as an array carrying `total`. */
export interface GsPage<T> { items: T[]; total: number }

const pageOf = <T>(d: unknown): GsPage<T> => {
  if (Array.isArray(d)) {
    const total = Number((d as unknown as { total?: unknown }).total);
    return { items: Array.from(d) as T[], total: Number.isFinite(total) ? total : d.length };
  }
  const o = (d ?? {}) as { items?: unknown; total?: unknown };
  const items = Array.isArray(o.items) ? (o.items as T[]) : [];
  const total = Number(o.total);
  return { items, total: Number.isFinite(total) ? total : items.length };
};

/** One courier offer of a quote (`OptionOwnerView`). Money in rupees; `sell_lines[].amount_minor` in paise. */
export interface GsOption {
  courier_id?: string | null;
  courier_code?: string | null;
  courier_name?: string | null;
  service_code?: string | null;
  service_name?: string | null;
  mode?: string | null;
  zone_code?: string | null;
  chargeable_weight_g?: number | null;
  volumetric_weight_g?: number | null;
  dead_weight_g?: number | null;
  sell?: number | null;
  gst?: number | null;
  sell_with_gst?: number | null;
  tat_days?: number | null;
  sell_lines?: Array<{ kind?: string; label?: string; amount_minor?: number; basis?: string | null }> | null;
  rate_source?: string | null;
  offer_id?: string | null;
}

export interface GsQuote {
  quote_id?: string | null;
  zone_code?: string | null;
  chargeable_weight_g?: number | null;
  options: GsOption[];
  rejected?: Array<{ courier_code?: string; service_code?: string; reason?: string }> | null;
  not_serviceable?: Array<{ courier_code?: string; service_code?: string; reason?: string }> | null;
  allocation_reason?: string | null;
  empty?: boolean;
  empty_reason?: string | null;
}

export interface GsRateCard {
  id: string;
  name?: string | null;
  plan_code?: string | null;
  currency?: string | null;
  valid_from?: string | null;
  valid_to?: string | null;
  prices_include_gst?: boolean | null;
  /** `tariff` or `per_parcel`. */
  pricing?: string | null;
  /** In words: "Fixed tariff" or "Priced per parcel at booking". */
  basis?: string | null;
}

export interface GsLocation {
  id: string;
  code?: string | null;
  label?: string | null;
  city?: string | null;
  state?: string | null;
  pincode?: string | null;
  is_active?: boolean | null;
}

/** The store's Growcord Ship account (`MeOwnerView`, the parts the screens read). */
export interface GsAccount {
  shipper?: { name?: string | null; code?: string | null; status?: string | null; kyc_status?: string | null; billing_mode?: string | null; plan_code?: string | null; cod_cycle?: string | null } | null;
  locations?: GsLocation[] | null;
  plan?: { code?: string | null; billing_mode?: string | null; cod_cycle?: string | null; rate_cards?: GsRateCard[] | null } | null;
  access?: { provider_enabled?: boolean | null } | null;
}

/** One of Ship's own wallet movements (`WalletLegOwnerView`): the AWB and the platform transaction id. */
export interface GsWalletLeg {
  id: string;
  leg?: string | null;
  amount?: number | null;
  awb?: string | null;
  consignment_id?: string | null;
  reference?: string | null;
  reason?: string | null;
  platform_ref?: string | null;
  created_at?: string | null;
}

/** A pickup visit on Growcord Ship (`PickupOwnerView`): one courier at one address on one day. */
export interface GsPickup {
  id: string;
  location_id?: string | null;
  courier_id?: string | null;
  pickup_date?: string | null;
  slot?: string | null;
  courier_pickup_token?: string | null;
  courier_reference?: string | null;
  expected_pieces?: number | null;
  picked_pieces?: number | null;
  status?: string | null;
  missed_count?: number | null;
  /** What the courier said, in plain words. */
  connector_answer?: unknown;
  notes?: string | null;
  created_at?: string | null;
}

/** A bulk sheet run or a past job (`BulkRunOwnerView`, `BulkJobOwnerView`). */
export interface GsBulkRun {
  job_id?: string | null;
  id?: string | null;
  dry_run?: boolean | null;
  is_dry_run?: boolean | null;
  filename?: string | null;
  total?: number | null;
  ok?: number | null;
  failed?: number | null;
  skipped?: number | null;
  status?: string | null;
  detail?: unknown;
  rows?: Array<Record<string, any>> | null;
  created_at?: string | null;
  /** Set when the run is over; a job without it is still running (or was cut off). */
  finished_at?: string | null;
}

/**
 * One parcel of a COD statement (COD-PAY-1 Line): the cash collected for it, what Growcord Ship charged the store for
 * it, how much of that the wallet already paid, what was deducted from the cash, and the net. Money as on the wire.
 */
export interface GsCodLine {
  consignment_id?: string | null;
  awb?: string | null;
  reference?: string | null;
  /** YYYY-MM-DD. */
  delivered_on?: string | null;
  cod_amount?: Money | null;
  collected?: Money | null;
  charge?: Money | null;
  /** What the charge is made of (COD-REM-2): shipping without the COD fee and GST. Empty on an older line the server could not split. */
  shipping?: Money | null;
  cod_fee?: Money | null;
  gst?: Money | null;
  wallet_paid?: Money | null;
  deducted?: Money | null;
  net?: Money | null;
}

/**
 * One parcel of a row of the COD remittance page (COD-REM-2, GET /cod-remittance/parcels, ship views/door.rs
 * CodParcelOwnerView): the order, the COD and what Growcord Ship charged for the parcel (shipping, COD fee, GST; the
 * store's own charges only), what the wallet paid when it was booked, what is kept out of its COD, and the net.
 */
export interface GsCodParcel {
  consignment_id?: string | null;
  awb?: string | null;
  /** The store's own order reference of the parcel (an order number, maybe with -P2 or -R1), when it has one. */
  order_number?: string | null;
  /** The order reference, else Growcord Ship's consignment number. */
  reference?: string | null;
  /** YYYY-MM-DD. */
  delivered_on?: string | null;
  cod?: Money | null;
  collected?: Money | null;
  shipping?: Money | null;
  cod_fee?: Money | null;
  gst?: Money | null;
  charge?: Money | null;
  wallet_paid?: Money | null;
  kept_out?: Money | null;
  net?: Money | null;
}

/** The parcels of one row, a page at a time; `more` when the page read more parcels than one read holds. */
export interface GsCodParcelPage { items: GsCodParcel[]; total: number; more: boolean }

/**
 * The bank account on file as Growcord Ship shows it (COD-REM-2, CodBankOwnerView): masked only, never the whole
 * number. `complete` when it has both its account number and IFSC (money can go to it).
 */
export interface GsCodBank {
  on_file?: boolean | null;
  complete?: boolean | null;
  unreadable?: boolean | null;
  holder?: string | null;
  bank_name?: string | null;
  ifsc?: string | null;
  account_last4?: string | null;
  /** When it last changed; empty for an account saved before this was kept. */
  updated_at?: string | null;
}

/** A bank account for COD as the store enters it (COD-REM-2): the server checks the IFSC and names the bank from it. */
export interface GsCodBankAsk { holder: string; account_number: string; ifsc: string }

/** A withdrawal from the wallet to the bank account (COD-REM-2, CodWithdrawalOwnerView). */
export interface GsCodWithdrawal {
  id: string;
  amount?: Money | null;
  note?: string | null;
  /** submitted, approved, paid, rejected or cancelled. */
  status?: string | null;
  /** The bank account it goes to, as it was on file when it was asked. */
  bank?: GsCodBank | null;
  requested_by?: string | null;
  requested_name?: string | null;
  requested_at?: string | null;
  approved_at?: string | null;
  /** YYYY-MM-DD: the day the bank transfer was made. */
  paid_on?: string | null;
  /** The bank transfer's reference (UTR). */
  paid_reference?: string | null;
  rejected_at?: string | null;
  reject_reason?: string | null;
  cancelled_at?: string | null;
  cancel_reason?: string | null;
}

/**
 * The store's withdrawals (COD-REM-2, GET /withdrawals, CodWithdrawalsOwnerView): what may be withdrawn now (the
 * wallet's balance less the withdrawals still waiting; never a credit line, never COD still to come), the bank account
 * on file masked, and the requests newest first. Money as on the wire.
 */
export interface GsCodWithdrawals {
  available?: boolean | null;
  currency?: string | null;
  /** The organisation wallet was read; false: no figures. */
  wallet_read?: boolean | null;
  balance?: Money | null;
  /** Waiting for Growcord Ship: not taken from the wallet yet, held back. */
  open?: Money | null;
  /** Approved: taken from the wallet, the bank transfer waiting. */
  approved?: Money | null;
  withdrawable?: Money | null;
  bank?: GsCodBank | null;
  items?: GsCodWithdrawal[] | null;
  total?: number | null;
}

/**
 * One money step of a COD statement (COD-PAY-1 Move): `label` is the plain words to show. `kind` wallet_cover,
 * invoice_setoff, wallet_topup or bank_payout; `status` pending or done; `tds` is the TDS the store deducts on an
 * invoice it settles.
 */
export interface GsCodMove {
  id: string;
  seq?: number | null;
  kind?: string | null;
  label?: string | null;
  amount?: Money | null;
  tds?: Money | null;
  invoice_number?: string | null;
  /** pending, done or void (a failed set-off or top-up a person moved to the bank). */
  status?: string | null;
  /** When the step was recorded as done (a bank step: when a person recorded the transfer, not the transfer day). */
  done_at?: string | null;
  /** A bank step: the day the transfer was made, YYYY-MM-DD (ship views/door.rs CodMoveOwnerView paid_on). */
  paid_on?: string | null;
  /** Why the step is void. */
  void_reason?: string | null;
}

/**
 * A COD statement as the store sees it (COD-PAY-1 OwnerStatement, growcord-rs .runs/COD-PAY-1/API.md "The store"):
 * approved (being paid) or paid. collected minus deducted is net_due; charges is wallet_paid plus deducted. Only what
 * Growcord Ship charged the store, never a courier's cost. `lines` and `moves` come with the one-statement read only.
 * Money stays the wire's `{minor, currency}` (read with keepMoney).
 */
export interface GsCodStatement {
  id: string;
  cycle?: string | null;
  /** YYYY-MM-DD, both included. */
  period_from?: string | null;
  period_to?: string | null;
  as_of?: string | null;
  currency?: string | null;
  /** approved or paid. */
  status?: string | null;
  parcels?: number | null;
  collected?: Money | null;
  charges?: Money | null;
  wallet_paid?: Money | null;
  deducted?: Money | null;
  net_due?: Money | null;
  wallet_cover?: Money | null;
  invoices?: Money | null;
  invoices_tds?: Money | null;
  topup?: Money | null;
  /** What goes, or went, to the store's bank. */
  bank?: Money | null;
  done_cover?: Money | null;
  done_topup?: Money | null;
  done_bank?: Money | null;
  done_invoices?: Money | null;
  approved_at?: string | null;
  /** The bank transfer's reference (UTR), once paid. */
  paid_reference?: string | null;
  /** YYYY-MM-DD, once paid. */
  paid_on?: string | null;
  paid_at?: string | null;
  terms_version?: string | null;
  lines?: GsCodLine[] | null;
  moves?: GsCodMove[] | null;
}

/**
 * Where the store's COD goes (COD-RTO-1, ship views/door.rs CodChoiceOwnerView): `bank` (Pay to bank, the default) or
 * `wallet` (Add to wallet automatically: all of it, credited on its pay day even before the courier pays), the store's
 * two choices; `part` (a fixed amount of each payout, or a percent) only as Growcord Ship's team records it. `words`
 * says it in plain words with every clause that acts first; `chosen` is false while the store has chosen nothing.
 */
export interface GsCodChoice {
  /** accept, or revoke for instructions withdrawn. */
  kind?: string | null;
  /** bank, wallet, part (or withdrawn). */
  choice?: string | null;
  /** A part: fixed or percent. */
  part_mode?: string | null;
  amount?: Money | null;
  /** A part's share in basis points (1250 is 12.5 percent). */
  percent_bp?: number | null;
  words?: string | null;
  chosen?: boolean | null;
  /** COD first brings a wallet below zero back to zero (kept when the store switches from Wallet to Pay to bank). */
  setoff_wallet?: boolean | null;
  /** COD first pays Growcord invoices already due. */
  setoff_invoices?: boolean | null;
  accepted_by_name?: string | null;
  accepted_at?: string | null;
  /** How it was recorded: click (on this page), or how Growcord Ship's team recorded it. */
  method?: string | null;
}

/**
 * Parcels with the same due day whose money stands the same way (COD-RTO-1 CodDueRowOwnerView). `state`: upcoming,
 * due (the Wallet choice: goes into the wallet), waiting_courier (due, waiting for the courier's payout for the
 * bank), on_statement, bank_pending, credited, paid or taken_back. `statement_id` once on a statement.
 */
export interface GsCodDueRow {
  /** YYYY-MM-DD: the pay day, the first payout day on or after the delivered day plus the cycle. */
  due_on?: string | null;
  state?: string | null;
  statement_id?: string | null;
  delivered_from?: string | null;
  delivered_to?: string | null;
  parcels?: number | null;
  collected?: Money | null;
  /** Shipping charges kept out of the COD (not paid from the wallet already). */
  kept_out?: Money | null;
  net?: Money | null;
  /** wallet, bank or part. */
  goes_to?: string | null;
  /** YYYY-MM-DD. */
  credited_on?: string | null;
  /** YYYY-MM-DD. */
  paid_on?: string | null;
}

/** The store's COD remittance page (COD-RTO-1, GET /cod-remittance, CodRemittanceOwnerView). Money as on the wire. */
export interface GsCodRemittance {
  /** The store may choose where its COD goes (it pays its shipping from its wallet). */
  available?: boolean | null;
  currency?: string | null;
  today?: string | null;
  /** D+N. */
  cycle?: string | null;
  cycle_days?: number | null;
  /** When COD is paid, in plain words: "Paid every Monday, Wednesday and Friday for parcels delivered at least 7 days before." */
  cycle_words?: string | null;
  /** Growcord Ship's team paused this store's COD payouts: nothing is paid out, whatever the choice. */
  held?: boolean | null;
  choice?: GsCodChoice | null;
  /** The choices recorded, newest first. */
  history?: GsCodChoice[] | null;
  /** Growcord Ship moves COD into wallets on this server. */
  automatic?: boolean | null;
  bank_on_file?: boolean | null;
  rows?: GsCodDueRow[] | null;
  waiting_parcels?: number | null;
  waiting_collected?: Money | null;
  waiting_kept_out?: Money | null;
  waiting_net?: Money | null;
  due_now_net?: Money | null;
  on_the_way_parcels?: number | null;
  on_the_way?: Money | null;
  /** More parcels than one read shows. */
  more?: boolean | null;
}

/** What the store chooses (owner 7 Dec 2026): Pay to bank or Add to wallet automatically. */
export type GsCodChoiceAsk = { choice: 'bank' | 'wallet' };

/* ── the door ───────────────────────────────────────────────────────────── */

export const growshipAPI = {
  /** The account: shipper, pickup addresses, plan with its rate cards, whether booking is switched on. */
  account: (): Promise<GsAccount> => v2call<GsAccount>('GET', `${SHIP}/account`),

  /** Parcels, newest first. `from`/`to` are booking days (YYYY-MM-DD); `limit` up to 200. */
  consignments: async (f: {
    status?: string; board_status?: string; awb?: string; q?: string; from?: string; to?: string;
    open?: boolean; limit?: number; offset?: number;
  } = {}): Promise<GsPage<GsConsignment>> => pageOf<GsConsignment>(await v2call('GET', `${SHIP}/consignments`, { params: f })),

  /** One parcel whole: its charge lines, charge totals, timeline and proof of delivery. */
  consignment: (id: string): Promise<GsConsignment> => v2call<GsConsignment>('GET', `${SHIP}/consignments/${seg(id)}`),

  /** One of a parcel's own files (its proof of delivery, GS-POD-1) as bytes; the door decides who may read it. */
  document: (id: string, docId: string): Promise<Blob> =>
    v2call<Blob>('GET', `${SHIP}/consignments/${seg(id)}/documents/${seg(docId)}`, { responseType: 'blob' }),

  /** Fetch again (GS-POD-1): the proof of delivery asked for once more; Growcord Ship asks the courier within 15 minutes. Needs shipments.manage. */
  podFetch: (id: string): Promise<{ asked?: boolean | null; message?: string | null }> =>
    v2call('POST', `${SHIP}/consignments/${seg(id)}/pod/fetch`),

  /** Prices for a lane: one parcel of `weight_g` grams and `length_mm` x `breadth_mm` x `height_mm`. Needs shipments.manage. */
  quote: async (q: {
    origin_pincode: string; destination_pincode: string; weight_g: number;
    length_mm?: number; breadth_mm?: number; height_mm?: number;
    payment_mode: 'prepaid' | 'cod'; cod_amount?: number; declared_value?: number;
  }): Promise<GsQuote> => {
    const piece: Record<string, number> = { dead_weight_g: Math.round(q.weight_g) };
    if (q.length_mm) piece.length_mm = Math.round(q.length_mm);
    if (q.breadth_mm) piece.breadth_mm = Math.round(q.breadth_mm);
    if (q.height_mm) piece.height_mm = Math.round(q.height_mm);
    const body: Record<string, unknown> = {
      origin_pincode: q.origin_pincode,
      destination_pincode: q.destination_pincode,
      pieces: [piece],
      payment_mode: q.payment_mode,
      persist: false,
    };
    if (q.payment_mode === 'cod' && q.cod_amount && q.cod_amount > 0) body.cod_amount = toMoney(q.cod_amount);
    if (q.declared_value && q.declared_value > 0) body.declared_value = toMoney(q.declared_value);
    const d = await v2call<any>('POST', `${SHIP}/quote`, { data: body });
    return { ...(d ?? {}), options: Array.isArray(d?.options) ? d.options : [] };
  },

  /** The rate cards this account is priced on. */
  rateCards: async (): Promise<GsRateCard[]> => {
    const d = await v2call<any>('GET', `${SHIP}/rate-cards`);
    return Array.isArray(d) ? d : [];
  },

  /** Pickup addresses on Growcord Ship. */
  locations: async (): Promise<GsLocation[]> => {
    const d = await v2call<any>('GET', `${SHIP}/locations`);
    return Array.isArray(d) ? d : [];
  },

  /**
   * Ship's own record of the wallet movements, newest first (up to 200): each carries the AWB and the
   * platform wallet transaction it was taken through (`platform_ref`). `from` / `to` (store days, YYYY-MM-DD, both
   * included) keep the movements of those days only (lane GS-FIX-5; an older door applied them to its statement
   * alone and answered the newest movements). A whole period: `readWalletLegs`.
   */
  walletLegs: async (limit = 200, days: { from?: string; to?: string } = {}): Promise<GsWalletLeg[]> => {
    const d = await v2call<any>('GET', `${SHIP}/wallet`, {
      params: { limit, ...(days.from ? { from: days.from } : {}), ...(days.to ? { to: days.to } : {}) },
    });
    return Array.isArray(d?.legs) ? d.legs : [];
  },

  /**
   * A sheet of parcels as CSV text. A dry run (the default) prices and checks every row and books nothing. A real
   * run books row after row on the server in one call, so it is given ten minutes; when the answer is lost anyway,
   * the job list (`bulkJobs`) says what was booked. Never send the same sheet for real twice.
   */
  bulkRun: (b: { csv: string; filename?: string | null; dryRun: boolean; pickupLocationId?: string | null }): Promise<GsBulkRun> =>
    v2call<GsBulkRun>('POST', `${SHIP}/bulk`, {
      data: {
        csv: b.csv,
        ...(b.filename ? { filename: b.filename } : {}),
        dry_run: b.dryRun,
        ...(b.pickupLocationId ? { pickup_location_id: b.pickupLocationId } : {}),
      },
      ...(b.dryRun ? {} : { timeout: 10 * 60_000 }),
    }),

  /** Every sheet run so far, real and dry, newest first. */
  bulkJobs: async (): Promise<GsBulkRun[]> => {
    const d = await v2call<any>('GET', `${SHIP}/bulk`);
    return Array.isArray(d) ? d : [];
  },

  /** One sheet run with its rows. */
  bulkJob: (id: string): Promise<GsBulkRun> => v2call<GsBulkRun>('GET', `${SHIP}/bulk/${seg(id)}`),

  /** The pickup visits asked on Growcord Ship, between two days (YYYY-MM-DD) and of one status when given. */
  pickups: async (f: { from?: string; to?: string; status?: string } = {}): Promise<GsPickup[]> => {
    const d = await v2call<any>('GET', `${SHIP}/pickups`, { params: f });
    return Array.isArray(d) ? d : Array.isArray(d?.items) ? d.items : [];
  },
  /**
   * Cancels a pickup visit with the reason (GS-FEAT-1 F2): its parcels leave it, and the courier is told where its
   * system takes it (`courier_told`: api, phone or not_needed, with `courier_message`).
   */
  cancelPickup: (id: string, reason: string): Promise<any> => v2call('POST', `${SHIP}/pickups/${seg(id)}/cancel`, { data: { reason } }),
  /** Moves a pickup visit to another day or slot: the visit cancelled and a new one asked in one step. */
  movePickup: (id: string, b: { pickup_date: string; slot?: string; notes?: string; reason?: string }): Promise<any> =>
    v2call('POST', `${SHIP}/pickups/${seg(id)}/move`, { data: b }),

  /**
   * The store's COD statements (COD-PAY-1): approved and paid ones, without their parcels and money steps. Money is
   * kept as `{minor, currency}`, unlike the rest of this door.
   */
  codStatements: async (f: { limit?: number; offset?: number } = {}): Promise<GsPage<GsCodStatement>> =>
    pageOf<GsCodStatement>(await v2call('GET', `${SHIP}/cod-statements`, { params: f, keepMoney: true })),

  /** One COD statement whole: its parcels (`lines`) and money steps (`moves`). Money kept as `{minor, currency}`. */
  codStatement: (id: string): Promise<GsCodStatement> =>
    v2call<GsCodStatement>('GET', `${SHIP}/cod-statements/${seg(id)}`, { keepMoney: true }),

  /**
   * The store's COD remittance page in one read (COD-RTO-1): the cycle, where COD goes and its history, the COD by due
   * day with where it stands, and the COD still on the way. Money kept as `{minor, currency}`.
   */
  codRemittance: (): Promise<GsCodRemittance> =>
    v2call<GsCodRemittance>('GET', `${SHIP}/cod-remittance`, { keepMoney: true }),

  /**
   * Records where the store's COD goes, bank or wallet, as its own instruction (the person's name and e-mail, the
   * time, this request); the Shipping settings card (components/growship/CodRemittanceCard) is its one caller. Needs a
   * signed-in person of the store's own team with billing.manage, the permission the wallet's Add money uses. Answers
   * the page again.
   */
  chooseCod: (ask: GsCodChoiceAsk): Promise<GsCodRemittance> =>
    v2call<GsCodRemittance>('POST', `${SHIP}/cod-remittance/choice`, { data: ask, keepMoney: true }),

  /**
   * The parcels of one row of the COD remittance page (COD-REM-2): the row as the page gives it (`due_on`, `state`, and
   * `statement_id` for a row on a statement), oldest delivery first, up to 100 a page. Money kept as `{minor, currency}`.
   */
  codParcels: async (row: { due_on: string; state: string; statement_id?: string | null }, page: { limit?: number; offset?: number } = {}): Promise<GsCodParcelPage> => {
    const params: Record<string, unknown> = { due_on: row.due_on, state: row.state, ...page };
    if (row.statement_id) params.statement_id = row.statement_id;
    const d = await v2call<any>('GET', `${SHIP}/cod-remittance/parcels`, { params, keepMoney: true });
    const p = pageOf<GsCodParcel>(d);
    return { ...p, more: !!d?.more };
  },

  /**
   * The store's withdrawals to its bank account (COD-REM-2): what may be withdrawn now, the bank on file masked, the
   * requests newest first. Needs a signed-in person of the store with billing.manage. Money kept as `{minor, currency}`.
   */
  withdrawals: (page: { limit?: number; offset?: number } = {}): Promise<GsCodWithdrawals> =>
    v2call<GsCodWithdrawals>('GET', `${SHIP}/withdrawals`, { params: page, keepMoney: true }),

  /**
   * Asks Growcord Ship to pay `amount_minor` (minor units) of the wallet to the bank account on file; nothing moves until
   * Growcord Ship approves it. Answers the withdrawals again. Refusals carry a code: ship.withdrawal_over_balance (with
   * details.withdrawable_minor), ship.withdrawal_no_bank, ship.withdrawal_unavailable, ship.withdrawal_invalid.
   */
  withdraw: (ask: { amount_minor: number; note?: string }): Promise<GsCodWithdrawals> =>
    v2call<GsCodWithdrawals>('POST', `${SHIP}/withdrawals`, { data: ask, keepMoney: true }),

  /**
   * The store's bank account for COD (COD-REM-2), masked: holder, bank, IFSC, the account's last four, when it last
   * changed. Needs a signed-in person of the store with billing.manage.
   */
  remittanceBank: (): Promise<GsCodBank> => v2call<GsCodBank>('GET', `${SHIP}/remittance-bank`),

  /**
   * Adds or changes the store's bank account for COD: the server checks the IFSC through the one RBI lookup and keeps
   * the bank's name from it. Refusals carry a code: ship.bank_account_invalid (details.field holder or account_number),
   * ship.bank_ifsc_invalid, ship.bank_ifsc_unchecked. Answers the account masked.
   */
  saveRemittanceBank: (ask: GsCodBankAsk): Promise<GsCodBank> =>
    v2call<GsCodBank>('PUT', `${SHIP}/remittance-bank`, { data: ask }),

  /** Cancels a withdrawal that still waits for Growcord Ship. Answers the withdrawals again. */
  cancelWithdrawal: (id: string): Promise<GsCodWithdrawals> =>
    v2call<GsCodWithdrawals>('POST', `${SHIP}/withdrawals/${seg(id)}/cancel`, { data: {}, keepMoney: true }),
};

/**
 * Every parcel booked between two days (YYYY-MM-DD, inclusive), newest first, read 200 at a time (the door's most)
 * up to `cap`. `capped` says more were booked than were read.
 */
export async function readConsignments(f: { from: string; to: string }, cap = 2000): Promise<{ items: GsConsignment[]; capped: boolean }> {
  const out: GsConsignment[] = [];
  for (let offset = 0; ; offset += 200) {
    const p = await growshipAPI.consignments({ from: f.from, to: f.to, limit: 200, offset });
    out.push(...p.items);
    if (p.items.length < 200 || out.length >= p.total) return { items: out, capped: false };
    if (out.length >= cap) return { items: out, capped: true };
  }
}

/**
 * Ship's wallet movements of a period (store days, both included), newest first: read 200 at a time (the door's most),
 * each next read ending on the store day of the oldest movement read so far (read again in part, kept once by id),
 * up to `cap`. `capped` says not every movement of the period was read: more than `cap`, or more than one read holds
 * in a single day, or a door that does not window its movements (before lane GS-FIX-5: the newest 200, every read).
 */
export async function readWalletLegs(days: { from: string; to: string }, cap = 2000): Promise<{ legs: GsWalletLeg[]; capped: boolean }> {
  const byId = new Map<string, GsWalletLeg>();
  let to = days.to;
  for (;;) {
    const page = await growshipAPI.walletLegs(200, { from: days.from, to });
    let added = 0;
    for (const l of page) {
      if (l?.id && !byId.has(String(l.id))) { byId.set(String(l.id), l); added += 1; }
    }
    const legs = [...byId.values()].sort((a, b) => (Date.parse(String(b.created_at ?? '')) || 0) - (Date.parse(String(a.created_at ?? '')) || 0));
    if (page.length < 200) return { legs, capped: false };
    if (added === 0 || legs.length >= cap) return { legs, capped: true };
    const oldest = isoDate(legs[legs.length - 1].created_at);
    if (!oldest || oldest < days.from) return { legs, capped: false };
    to = oldest;
  }
}

/**
 * The parcel an order's wallet line belongs to, among `parcels`: by the order number (`shipper_reference`), one with
 * an AWB first, then one not cancelled, then the newest. Null when none carries the order.
 */
export function parcelOfOrder(parcels: GsConsignment[], order: string | null | undefined): GsConsignment | null {
  const o = String(order ?? '').trim();
  if (!o) return null;
  const mine = parcels.filter((c) => String(c.shipper_reference ?? '').trim() === o);
  const rank = (c: GsConsignment) => (c.awb ? 2 : 0) + (isCancelled(c) ? 0 : 1);
  return mine.sort((a, b) => rank(b) - rank(a) || String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')))[0] ?? null;
}

/** The header names Ship's sheet reader takes (`domain/bulk.rs`), for the blank template. */
export const GS_SHEET_HEADERS = [
  'To Name', 'To Phone', 'To Address', 'To City', 'To State', 'To Pincode',
  'Weight (g)', 'Length', 'Breadth', 'Height', 'Pieces',
  'Payment Mode', 'COD Amount', 'Declared Value', 'Invoice Number', 'Contents', 'Kind',
];

/* ── reading a parcel ───────────────────────────────────────────────────── */

/** The store's shipment row to its Growcord Ship parcel id (the booking stores it as `carrier_shipment_id`). */
export function consignmentIdOf(shipment: any): string | null {
  const pd = shipment?.providerData ?? shipment?.provider_data ?? {};
  const id = pd?.carrier_shipment_id ?? pd?.carrierShipmentId ?? null;
  return typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id) ? id : null;
}

/** A Growcord Ship parcel for a store shipment: by its stored id, else by its AWB. Null when none is found. */
export async function consignmentForShipment(shipment: any, awb: string | null): Promise<GsConsignment | null> {
  const id = consignmentIdOf(shipment);
  if (id) return growshipAPI.consignment(id);
  if (!awb) return null;
  const found = await growshipAPI.consignments({ awb, limit: 1 });
  return found.items[0]?.id ? growshipAPI.consignment(found.items[0].id) : null;
}

/** Paise to rupees for the opaque charge parts. */
export const paiseToRupees = (p: unknown): number | null => {
  const n = Number(p);
  return Number.isFinite(n) ? n / 100 : null;
};

/** The parts of a parcel's charges, in rupees, from its sell-side lines (null when it has none of that part). */
export interface GsChargeSplit {
  freight: number | null;
  cod: number | null;
  rto: number | null;
  gst: number | null;
  other: number | null;
  lines: number;
}

const isRto = (c: GsCharge) => /\b(rto|return|reverse)\b/i.test(`${c.kind ?? ''} ${c.label ?? ''}`.replace(/_/g, ' '));

/** Freight, COD fee, return (RTO) and GST from a parcel's charge lines; everything else is "other". */
export function chargeSplit(charges: GsCharge[] | null | undefined): GsChargeSplit {
  const out: GsChargeSplit = { freight: null, cod: null, rto: null, gst: null, other: null, lines: 0 };
  const add = (k: keyof Omit<GsChargeSplit, 'lines'>, minor: number) => {
    out[k] = Math.round(((out[k] ?? 0) + minor / 100) * 100) / 100;
  };
  for (const c of charges ?? []) {
    const minor = Number(c.amount_minor);
    if (!Number.isFinite(minor)) continue;
    out.lines += 1;
    const kind = String(c.kind ?? '').toLowerCase();
    if (isRto(c)) add('rto', minor);
    else if (kind === 'freight' || kind === 'fuel') add('freight', minor);
    else if (kind === 'cod_fee' || kind === 'cod') add('cod', minor);
    else if (kind === 'gst') add('gst', minor);
    else add('other', minor);
  }
  return out;
}

/** Cancelled, by the store or by Growcord Ship. */
export const isCancelled = (c: GsConsignment): boolean => c.status === 'cancelled' || !!c.cancelled_at;

/** Booked, but no courier took it: nothing was charged (`booking.rs`, pending_courier). */
export const neverCharged = (c: GsConsignment): boolean => c.status === 'pending_courier';

/** The sum of a parcel's adjustment lines in rupees, null when its lines are not read or it has none. */
export function adjustmentsOf(c: GsConsignment | undefined): number | null {
  if (!c || !Array.isArray(c.charges)) return null;
  const lines = c.charges.filter((l) => l.stage === 'adjustment');
  if (!lines.length) return null;
  return Math.round(lines.reduce((s, l) => s + (Number(l.amount_minor) || 0), 0)) / 100;
}

/**
 * The cancellation fee in rupees (0 when none was charged), from the parcel's lines; null when its lines are not
 * read. A cancelled parcel's freight goes back to the wallet less this fee (`booking.rs` cancel).
 */
export function cancellationFee(c: GsConsignment | undefined): number | null {
  if (!c || !Array.isArray(c.charges)) return null;
  const minor = c.charges
    .filter((l) => l.stage === 'adjustment' && /cancel/i.test(String(l.label ?? '')))
    .reduce((s, l) => s + (Number(l.amount_minor) || 0), 0);
  return Math.round(minor) / 100;
}

/**
 * What the parcel finally costs the store, in rupees, WITH GST: the backend's own charged figure
 * (`charged_with_gst`, growcord-rs charged::figure, which knows GST on top or inside). Cancelled: only the
 * cancellation fee, from the lines. Never taken by a courier: nothing. Not known: null (never a guess).
 * `whole` is the parcel read with its lines; without it a cancelled parcel's fee is not known (null).
 */
export function finalAmount(c: GsConsignment, whole?: GsConsignment): number | null {
  if (neverCharged(c)) return 0;
  if (isCancelled(c)) return cancellationFee(whole ?? c);
  const v = c.charged_with_gst ?? whole?.charged_with_gst;
  return v == null ? null : v;
}

/** The GST inside the final (`charged_gst`); null when not known or the parcel was cancelled. */
export function finalGst(c: GsConsignment, whole?: GsConsignment): number | null {
  if (neverCharged(c)) return 0;
  if (isCancelled(c)) return null;
  const v = c.charged_gst ?? whole?.charged_gst;
  return v == null ? null : v;
}

/* ── a parcel's return to origin (ANALYTICS-RTO-1) ───────────────────────── */

/**
 * Where a parcel's return to origin stands, from Ship's own status (`domain/lifecycle.rs`): `back` once it is back
 * at its origin (`rto_delivered`), `returning` while it comes back (`rto_initiated`, `rto_in_transit`), null for a
 * parcel that is not coming back. Growcord Ship charges the return once, when the parcel is back
 * (growcord-rs `jobs/rto_charge.rs`); the charge then shows in its lines as a sell `rto` line.
 */
export function rtoStage(c: GsConsignment): 'back' | 'returning' | null {
  const s = String(c.status ?? '').trim();
  if (s === 'rto_delivered') return 'back';
  if (s === 'rto_initiated' || s === 'rto_in_transit') return 'returning';
  return null;
}

/**
 * How Growcord Ship works out a parcel's return charge, in the store's words (growcord-rs `jobs/rto_charge.rs`:
 * Xpressbees the forward freight again; Delhivery the trip back alone, for the parcel's lane and final weight; any
 * other courier from the parcel's own booking). Never a cost or a margin.
 */
export function rtoChargeTip(c: GsConsignment): string {
  const courier = String(c.courier_name ?? '').toLowerCase();
  const how = courier.includes('xpressbees')
    ? 'Xpressbees: the forward freight of this parcel again.'
    : courier.includes('delhivery')
      ? 'Delhivery: the trip back alone (not both ways), for this parcel\'s route and final weight.'
      : 'Worked out from this parcel\'s own booking and its trip back.';
  return `${how} Charged once, when the parcel is back at its origin, with GST as on the booking. The COD fee is not charged on a parcel that comes back.`;
}

/** Why a returned parcel is not charged for its return (the (i) beside "Not charged"). */
export const RTO_NOT_CHARGED_TIP = 'A parcel that came back before Growcord Ship started charging returns, or a return that cost nothing, is not charged.';

/** A charge stage in words. */
export const STAGE_LABEL: Record<string, string> = {
  estimated: 'At booking',
  adjustment: 'Adjustment',
  final: 'Final',
  actual: 'Billed by the courier',
};

/** A parcel status in words, from Ship's own status code. */
export function gsStatusText(s: string | null | undefined): string {
  const t = String(s ?? '').trim();
  if (!t) return 'Not known';
  return t.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
}

/** Grams in words ("1.25 kg", "450 g"). */
export function gramsText(g: number | null | undefined): string {
  const n = Number(g);
  if (!Number.isFinite(n) || n <= 0) return '';
  return n >= 1000 ? `${(n / 1000).toLocaleString('en-IN', { maximumFractionDigits: 2 })} kg` : `${Math.round(n)} g`;
}

/** The refusal the door gives when Growcord Ship is not switched on for this store. */
export function isNotEnabled(e: any): boolean {
  const code = String(e?.response?.data?.code ?? e?.response?.data?.error?.code ?? '');
  return /not_enabled|provider_disabled/i.test(code);
}

/* ── bookings no courier took ───────────────────────────────────────────── */

/** The words for a booking no courier took: Growcord Ship gave the money back at once; it is not a parcel. */
export const NOT_TAKEN_TEXT = 'Not booked by the courier, refunded';

/** Growcord Ship's bookings no courier took (status pending_courier), newest first. One read. */
export async function notTakenBookings(limit = 100): Promise<GsConsignment[]> {
  return (await growshipAPI.consignments({ status: 'pending_courier', limit })).items;
}

/**
 * Which store shipment rows are such a booking: by the Growcord Ship id or number the booking stored, and only a row
 * with no AWB (a row with a waybill is a parcel, whatever an older record says).
 */
export function notTakenMatcher(list: GsConsignment[]): (shipment: any) => GsConsignment | null {
  const byId = new Map(list.map((c) => [String(c.id), c]));
  const byNumber = new Map(list.filter((c) => c.consignment_number).map((c) => [String(c.consignment_number), c]));
  return (shipment: any) => {
    const pd = shipment?.providerData ?? shipment?.provider_data ?? {};
    if (shipmentAwb(shipment)) return null;
    const id = String(pd?.carrier_shipment_id ?? pd?.carrierShipmentId ?? '');
    const num = String(pd?.carrier_order_id ?? pd?.carrierOrderId ?? '');
    return (id && byId.get(id)) || (num && byNumber.get(num)) || null;
  };
}

/**
 * The order number a Growcord Ship booking was made under: its reference without a second parcel's `-P2` or a
 * rebooking's `-R1` (growcord-rs `carriers/growcord_ship.rs` parcel_reference, `domain/cod_rebook.rs`).
 */
export function orderNumberOf(c: GsConsignment): string {
  return String(c.shipper_reference ?? '').trim().replace(/-[PR]\d+$/i, '');
}

/** What the store's board holds now for the order of a booking no courier took (SHIP-FALLBACK-1). */
export interface BookedElsewhere {
  /** The board row's provider (`shiprocket`: the store's own Shiprocket or Growcord's platform one, `accountSource`). */
  provider: string;
  /**
   * Whose account booked it, as the booking recorded it (`providerData.account_source`, growcord-rs
   * `domain/provider.rs`): `store` is the store's own account, `platform` Growcord's; null when not recorded.
   */
  accountSource: string | null;
  courier: string | null;
  awb: string;
}

/** Board statuses that are no booking (Ship's spent set, the part a fresh booking can be in). */
const NOT_A_BOOKING = new Set(['cancelled', 'canceled', 'failed']);

/**
 * SHIP-FALLBACK-1 (owner, 5 Dec 2026, on this card: "make sure shiprocket is used if growship is not available"): the
 * live booking with a waybill the store's board holds for the order of a booking no courier took, on another account
 * than Growcord Ship (the warehouse bench books the store's own Shiprocket by itself when Growcord Ship cannot,
 * GS-OWN-SR-1), else null. `rows` are board rows found for that order number. PURE.
 */
export function bookedElsewhereOf(c: GsConsignment, rows: any[]): BookedElsewhere | null {
  const order = orderNumberOf(c);
  if (!order) return null;
  for (const s of rows) {
    const o = Array.isArray(s?.orders) ? s.orders[0] : null;
    const number = String(o?.orderId ?? o?.order_id ?? '').trim();
    const provider = providerOf(s);
    const awb = shipmentAwb(s);
    if (number !== order || !awb || provider === 'growcord_ship' || NOT_A_BOOKING.has(String(s?.status ?? ''))) continue;
    const data = s?.providerData ?? s?.provider_data ?? {};
    const source = String(data?.account_source ?? data?.accountSource ?? '').trim();
    return { provider, accountSource: source || null, courier: shipmentCourier(s), awb };
  }
  return null;
}

/**
 * The card's words for a row booked on another account since (SHIP-FALLBACK-1). Review 1 N7: "your own" only for the
 * store's own account; a booking on Growcord's platform Shiprocket, or one that did not record whose, reads
 * "Booked on Shiprocket".
 */
export function bookedElsewhereText(b: BookedElsewhere): string {
  if (b.provider !== 'shiprocket') return 'Booked on another courier';
  return b.accountSource === 'store' ? 'Booked on your own Shiprocket' : 'Booked on Shiprocket';
}

/**
 * What the card knows of a shown row's order now (SHIP-FALLBACK-1 review 1 N8): a booking on another account, `none`
 * (its board look-up found none), or `unknown` (the look-up failed, or the row has no order number to look up).
 */
export type Elsewhere = BookedElsewhere | 'none' | 'unknown';

/**
 * Each shown row's state from its order's board look-ups: `found` maps an order number to the rows its look-up found,
 * or to null when that look-up failed. A booking found wins; a row whose look-up failed or never ran is `unknown`, so
 * a failed look-up never reads as "book again". PURE.
 */
export function elsewhereStates(shown: GsConsignment[], found: Map<string, any[] | null>): Record<string, Elsewhere> {
  const rows = Array.from(found.values()).flatMap((r) => r ?? []);
  const out: Record<string, Elsewhere> = {};
  for (const c of shown) {
    const order = orderNumberOf(c);
    out[c.id] = bookedElsewhereOf(c, rows) ?? (order && found.get(order) ? 'none' : 'unknown');
  }
  return out;
}

/** The card's words while a row's look-up runs, and when it could not run (review 1 N8). */
export const ELSEWHERE_CHECKING_TEXT = 'Checking';
export const ELSEWHERE_UNKNOWN_TEXT = 'Could not check';
export const ELSEWHERE_UNKNOWN_HINT = "Look on the order's page before booking it again.";
