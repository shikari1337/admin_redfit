/**
 * What a shipment row says, read the same way on every shipment screen (the board, the detail drawer,
 * the order's parcels): its tracking number, courier, provider name, COD amount, shipping charge and
 * the status moves that make sense from where it is. One reading, so the screens never disagree.
 *
 * The rows are ship's ShipmentView (growcord-rs apps/ship views/store.rs) after the legacy aliases
 * (snake and camel keys both present; Money already in rupees).
 */
import { fmtRupees } from '@/lib/money';
import { formatCarrierWhen } from '@/utils/date';

/** Board statuses past which a parcel is done: no dispatch action is offered on them. */
export const TERMINAL_STATUSES = ['delivered', 'cancelled', 'returned', 'rto_delivered', 'rto_failed'];

export const isTerminal = (status?: string | null): boolean => TERMINAL_STATUSES.includes(String(status || ''));

const pd = (s: any): Record<string, any> => (s?.providerData ?? s?.provider_data ?? {}) as Record<string, any>;

const str = (v: unknown): string | null => {
  const t = v === null || v === undefined ? '' : String(v).trim();
  return t ? t : null;
};

/**
 * The parcel's tracking number: the shipment's own column, else what its booking stored (a Shiprocket or
 * Delhivery AWB, or the tracking id typed for a manual parcel; 548 of the store's manual parcels carry it
 * only there).
 */
export function shipmentAwb(s: any): string | null {
  const p = pd(s);
  return str(s?.awb) ?? str(p.awb) ?? str(p.shiprocketAWB) ?? str(p.delhiveryWaybill) ?? str(p.manualTrackingId);
}

/**
 * A several-box parcel's boxes, in box order, each with its own waybill where the courier gave the boxes their own
 * (GS-BOXES-1: the booking's `pieces` and `piece_awbs`); empty for a parcel of one box.
 */
export function shipmentBoxes(s: any): Array<{ no: number; awb: string | null }> {
  const p = pd(s);
  const pieces: unknown[] = Array.isArray(p.pieces) ? p.pieces : [];
  if (pieces.length < 2) return [];
  const raw = p.piece_awbs ?? p.pieceAwbs;
  const awbs = (Array.isArray(raw) ? raw : []).map(str).filter((w): w is string => !!w);
  return pieces.map((_, i) => ({ no: i + 1, awb: awbs.length === pieces.length ? awbs[i] : null }));
}

/** Where the courier's tracking of a hand-sent parcel stands, in the server's words (`provider_data.track_state`). */
export const trackStateOf = (s: any): string | null => str(pd(s).track_state);

/** The courier that carries it: the booked courier, else the carrier named for a manual parcel. */
export function shipmentCourier(s: any): string | null {
  const p = pd(s);
  return str(s?.courierName ?? s?.courier_name) ?? str(p.courier) ?? str(p.manualCarrierName);
}

export const providerOf = (s: any): string => String(s?.shippingProvider ?? s?.shipping_provider ?? '');

/** A provider code as words ("growcord_ship" reads "Growcord Ship"), unless the store's provider list names it. */
export function providerLabel(code: string | null | undefined, names?: Record<string, string>): string {
  const c = String(code || '').trim();
  if (!c) return 'Not set';
  if (names?.[c]) return names[c];
  return c.split(/[_\s-]+/).filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

/**
 * The courier collects this parcel with its booking, so it needs no pickup of its own: only when the row says so
 * (`pickup.collectsWithBooking === true`, in the pickup json beside scheduledDate, sent by the backend from a later
 * build). Never guessed from the courier's name here: an account can book without the pickup.
 */
export function collectsWithBooking(s: any): boolean {
  return s?.pickup?.collectsWithBooking === true;
}

/** When the courier collected the parcel, when the row carries it (`picked_up_at`, Growcord Ship's tracking); else null. */
export function pickedUpAtOf(s: any): string | null {
  return str(s?.picked_up_at ?? s?.pickedUpAt ?? s?.pickup?.pickedUpAt ?? s?.pickup?.picked_up_at);
}

const num = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** What the courier collects at the door on THIS parcel (rupees), or null for a prepaid parcel. */
export function shipmentCod(s: any): number | null {
  const p = pd(s);
  const n = num(s?.codSent ?? s?.cod_sent) ?? num(p.cod_amount ?? p.codAmount);
  return n !== null && n > 0 ? n : null;
}

/** The orders a parcel carries, as the board lists them (id, number, total). */
const linkedOrders = (s: any): any[] =>
  (Array.isArray(s?.orders) ? s.orders : []).filter((o: any) => o && typeof o === 'object');

/**
 * What the parcel's order is worth, and what this parcel carries (rupees). Owner 29 Nov 2026: the Growcord Ship
 * screens show the order value beside the COD amount. `order` adds up every order the parcel carries (null when
 * none states a total); `parcel` is the parcel's own declared value; `partial` says the parcel carries only part
 * of its order (a split order), so the two differ.
 */
export function shipmentValue(s: any): { order: number | null; parcel: number | null; partial: boolean } {
  const totals = linkedOrders(s)
    .map((o: any) => num(o.total ?? o.orderTotal ?? o.order_total))
    .filter((n: number | null): n is number => n !== null);
  const order = totals.length ? totals.reduce((a: number, b: number) => a + b, 0) : null;
  const parcel = num(s?.totalValue ?? s?.total_value);
  const partial = order !== null && parcel !== null && Math.abs(order - parcel) >= 0.01;
  return { order, parcel, partial };
}

/**
 * Each order a parcel carries with its own total (rupees, null when not stated), so a page total adds every order
 * once however the parcels share them.
 */
export const shipmentOrderTotals = (s: any): { id: string; total: number | null }[] =>
  linkedOrders(s)
    .map((o: any) => ({ id: String(o._id ?? o.id ?? o.orderId ?? o.order_id ?? ''), total: num(o.total ?? o.orderTotal ?? o.order_total) }))
    .filter((o: { id: string }) => o.id);

export type ChargeBasis = 'gst_included' | 'quoted' | 'entered';

export interface ShipCharge {
  /** What the store pays for the parcel, rupees. */
  total: number;
  freight: number | null;
  cod: number | null;
  gst: number | null;
  basis: ChargeBasis | string;
}

/** The parcel's shipping charge as the server read it from its quote; null when none is recorded. */
export function shipmentCharge(s: any): ShipCharge | null {
  const total = num(s?.shipCharge ?? s?.ship_charge);
  if (total === null) return null;
  return {
    total,
    freight: num(s?.shipChargeFreight ?? s?.ship_charge_freight),
    cod: num(s?.shipChargeCod ?? s?.ship_charge_cod),
    gst: num(s?.shipChargeGst ?? s?.ship_charge_gst),
    basis: String(s?.shipChargeBasis ?? s?.ship_charge_basis ?? ''),
  };
}

/** Where a charge comes from, in words. */
export function chargeBasisText(basis: string | null | undefined): string {
  switch (basis) {
    case 'gst_included': return 'Growcord Ship price, GST included';
    case 'quoted': return 'Courier quote at booking; the quote does not say whether GST is included';
    case 'entered': return 'Entered by staff';
    default: return '';
  }
}

/** One line: "₹96.40 incl. ₹14.70 GST" / "₹87.72 (GST not stated)" / "₹120.00 entered". */
export function chargeLine(c: ShipCharge | null): string {
  if (!c) return 'Not recorded';
  if (c.basis === 'gst_included' && c.gst !== null) return `${fmtRupees(c.total)} incl. ${fmtRupees(c.gst)} GST`;
  if (c.basis === 'quoted') return `${fmtRupees(c.total)} (GST not stated)`;
  return fmtRupees(c.total);
}

/** The history of a staff-entered charge (who set which amount, when, why), newest first. */
export function chargeHistory(s: any): Array<{ at: string | null; by: string | null; from: number | null; to: number | null; reason: string | null }> {
  const q = pd(s).quote;
  const list = Array.isArray(q?.history) ? q.history : [];
  return list.map((h: any) => ({ at: str(h?.at), by: str(h?.by), from: num(h?.from), to: num(h?.to), reason: str(h?.reason) })).reverse();
}

/**
 * Whether staff may state or correct this parcel's charge: a manual parcel always (its charge is what was
 * paid to the carrier), a booked parcel only when its booking stored no quote. A courier's own quote is never
 * overwritten (a different bill is a weight claim).
 */
export function chargeEditable(s: any): boolean {
  const c = shipmentCharge(s);
  return providerOf(s) === 'manual' || !c || c.basis === 'entered';
}

/** The statuses a parcel's pickup can still be cancelled or moved in: the backend's own four (GS-FEAT-1 F2). */
const PICKUP_CHANGEABLE = ['created', 'pending', 'shipped', 'pickup_scheduled'];

/**
 * A pickup the store may cancel or move (GS-FEAT-1 F2): a day is booked (`pickup.scheduledDate`) for a carrier parcel
 * the courier has not picked up yet. The one rule for the board's row and the shipment drawer.
 */
export function pickupChangeable(s: any): boolean {
  return providerOf(s) !== 'manual' && !!s?.pickup?.scheduledDate
    && PICKUP_CHANGEABLE.includes(String(s?.status || ''));
}

/** What a pickup cancel answered, in words: the courier's own when it gave any, else whether it was told. */
export function pickupCancelText(res: any): string {
  const told = String(res?.courierTold ?? res?.courier_told ?? '');
  const said = String(res?.courierMessage ?? res?.courier_message ?? '').trim();
  if (said) return said;
  if (told === 'phone') return 'Pickup cancelled here. Call the courier to cancel the visit: its system takes no cancellation.';
  return 'Pickup cancelled.';
}

/** A parcel the carrier has documents for: a booked (not manual) parcel with an AWB, still on its way. */
export function hasCarrierDocuments(s: any): boolean {
  return providerOf(s) !== 'manual' && !!shipmentAwb(s) && !isTerminal(s?.status);
}

/**
 * The status moves that make sense from where a parcel is (the board's words). A booked parcel's courier
 * reports most of these itself; a manual parcel moves only when staff move it, so its next step matters most.
 */
const NEXT: Record<string, string[]> = {
  pending: ['picked_up', 'in_transit', 'cancelled'],
  pickup_scheduled: ['picked_up', 'in_transit', 'cancelled'],
  picked_up: ['in_transit', 'out_for_delivery', 'delivered', 'rto_in_transit'],
  in_transit: ['out_for_delivery', 'delivered', 'ndr_failed_delivery', 'rto_in_transit'],
  out_for_delivery: ['delivered', 'ndr_failed_delivery', 'rto_in_transit'],
  ndr_failed_delivery: ['out_for_delivery', 'delivered', 'rto_in_transit'],
  rto_in_transit: ['rto_delivered', 'rto_failed'],
};

export function nextStatuses(status: string | null | undefined): string[] {
  return NEXT[String(status || '')] ?? [];
}

/**
 * The parcel can still be cancelled: the courier has not picked it up (the same moves the board's Set status
 * offers). The cancel itself always goes to the courier first (cancelShipmentAsked in ./cancelShipment).
 */
export const canCancelShipment = (s: any): boolean => nextStatuses(s?.status).includes('cancelled');

/** The one step a person most likely takes next on this parcel, in words (null when the courier drives it). */
export function nextStep(s: any): string | null {
  const status = String(s?.status || '');
  const manual = providerOf(s) === 'manual';
  if (status === 'pending' && !manual && !s?.pickup?.scheduledDate) return 'Schedule the pickup';
  if (status === 'ndr_failed_delivery') {
    if (!needsNdrAnswer(s)) return null;
    if (manual) return 'Call your carrier about the failed delivery, then move the parcel';
    const acts = ndrActionsFor(s);
    if (acts.length === 0) return 'This courier takes no answers online: call the courier, then set the status';
    return `Answer the failed delivery: ${joinWords(acts.map((a) => NDR_ACTION_WORDS[a]))}`;
  }
  if (manual && ['pending', 'picked_up', 'in_transit', 'out_for_delivery'].includes(status)) return 'Mark delivered when the carrier confirms';
  if (manual && status === 'rto_in_transit') return 'Mark returned when it reaches you';
  return null;
}

const joinWords = (w: string[]): string => (w.length <= 1 ? w.join('') : `${w.slice(0, -1).join(', ')} or ${w[w.length - 1]}`);

/* ── Failed delivery (NDR) ─────────────────────────────────────────────────────────────────── */

/** The answers a courier may take on a failed delivery (ship `ndr_actions`). */
export type NdrAction = 'reattempt' | 'reschedule' | 'change_phone' | 'change_address' | 'rto';

/** Every answer, in the order a person weighs them: deliver again first, send back last. */
export const NDR_ACTIONS: NdrAction[] = ['reattempt', 'reschedule', 'change_phone', 'change_address', 'rto'];

/** The three answers offered before the server said what each carrier takes: kept whenever it does not say. */
export const NDR_DEFAULT_ACTIONS: NdrAction[] = ['reattempt', 'change_phone', 'rto'];

/** Each answer in a few words, lower case, for sentences. */
export const NDR_ACTION_WORDS: Record<NdrAction, string> = {
  reattempt: 'try again',
  reschedule: 'another day',
  change_phone: 'new phone',
  change_address: 'new address',
  rto: 'return',
};

/** The answers this carrier takes, as the server lists them (`ndr_actions`); null when the server does not say. */
export function ndrActionsOf(s: any): NdrAction[] | null {
  const raw = s?.ndrActions ?? s?.ndr_actions;
  if (!Array.isArray(raw)) return null;
  const set = new Set(raw.map((x: unknown) => String(x ?? '').trim().toLowerCase()));
  return NDR_ACTIONS.filter((a) => set.has(a));
}

/**
 * The answers to offer on this parcel now: only on a failed delivery, never on a manual parcel (its carrier is called
 * directly), and only what the carrier takes. When the server does not list them, today's three.
 */
export function ndrActionsFor(s: any): NdrAction[] {
  if (String(s?.status || '') !== 'ndr_failed_delivery' || providerOf(s) === 'manual') return [];
  // Today's three answers always stay on the parcel (owner, 24 Nov: never remove a control staff use); the carrier's
  // own list adds what it takes beyond them.
  const listed = new Set<NdrAction>([...NDR_DEFAULT_ACTIONS, ...(ndrActionsOf(s) ?? [])]);
  return NDR_ACTIONS.filter((a) => listed.has(a));
}

/**
 * Each answer as the refusal sentence names it, so a disabled button says what it itself cannot do (TICKET-DESK-24
 * A5a: "Another day" and "New address" used to say "re-attempt"). A new phone is never refused, so it has none.
 */
const NDR_REFUSED_WORDS: Record<Exclude<NdrAction, 'change_phone'>, string> = {
  reattempt: 're-attempt',
  reschedule: 'request for another delivery day',
  change_address: 'new address',
  rto: 'return request',
};

/** A submitted re-attempt the courier has yet to confirm, in the words every staff screen shows. */
export const NDR_PENDING_WORDS = 'Re-attempt submitted, awaiting courier confirmation';

/**
 * Why this answer cannot reach the courier: a re-attempt already awaits its confirmation, or the carrier's own list
 * says it does not take it; null when it can.
 * A new phone is always saved and goes with a re-attempt when the carrier has no phone change, so it is never refused.
 */
export function ndrRefusal(s: any, action: NdrAction): string | null {
  if (action === 'reattempt' && ndrPendingOf(s)) return NDR_PENDING_WORDS;
  const listed = ndrActionsOf(s);
  if (!listed || listed.includes(action) || action === 'change_phone') return null;
  return `This courier takes no ${NDR_REFUSED_WORDS[action]} online: ask for it on the courier's own panel.`;
}

const text = (v: unknown): string | null => (typeof v === 'string' || typeof v === 'number' ? str(v) : null);

export interface NdrAttempt {
  attempt: number | null;
  reason: string | null;
  at: string | null;
  action: string | null;
  /** The try's kind as Ship classified it (ship ndr.rs attempt_entry `kind`, RETURN_KIND_WORDS), null when not stored. */
  kind: string | null;
  /** The courier marked this try as not attempted (`courierNoTry`, or the kind not_attempted). */
  courierNoTry: boolean;
}

export interface NdrDetails {
  reason: string | null;
  attempts: number | null;
  raisedAt: string | null;
  /** Set once the failed delivery is answered and closed. */
  resolvedAt: string | null;
  actionTaken: string | null;
  lastCheckedAt: string | null;
  history: NdrAttempt[];
  /** How many tries the courier marked as not attempted (NDR-ACT-1), for the store to raise with the courier. */
  courierNoTry: number;
}

/** The failed-delivery record (`ndr_details`), read the same for every carrier; null when there is none. */
export function ndrDetailsOf(s: any): NdrDetails | null {
  const d = s?.ndrDetails ?? s?.ndr_details;
  if (!d || typeof d !== 'object' || Array.isArray(d)) return null;
  const hist = Array.isArray(d.history) ? d.history : [];
  return {
    reason: text(d.reason),
    attempts: num(d.attempts),
    raisedAt: text(d.raisedAt ?? d.raised_at),
    resolvedAt: text(d.resolvedAt ?? d.resolved_at),
    actionTaken: text(d.actionTaken ?? d.action_taken),
    lastCheckedAt: text(d.lastCheckedAt ?? d.last_checked_at),
    courierNoTry: Math.max(
      num(d.courierNoTry) ?? 0,
      hist.filter((h: any) => h && typeof h === 'object' && (h.courierNoTry === true || h.kind === 'not_attempted')).length,
    ),
    history: hist.map((h: any): NdrAttempt => (typeof h === 'string'
      ? { attempt: null, reason: str(h), at: null, action: null, kind: null, courierNoTry: false }
      : {
        attempt: num(h?.attempt ?? h?.attempts),
        reason: text(h?.reason ?? h?.remarks),
        at: text(h?.raisedAt ?? h?.raised_at ?? h?.at ?? h?.date),
        action: text(h?.action ?? h?.actionTaken ?? h?.action_taken),
        kind: text(h?.kind),
        courierNoTry: h?.courierNoTry === true || h?.courier_no_try === true || h?.kind === 'not_attempted',
      })),
  };
}

/** Hours a re-attempt the courier has yet to confirm holds back a second one (ship domain/ndr.rs REATTEMPT_PENDING_HOURS). */
const NDR_PENDING_HOURS = 24;

/** A re-attempt was submitted for the current failed try and the courier has yet to confirm it (ship domain/ndr.rs pending_reattempt). */
export function ndrPendingOf(s: any, now: number = Date.now()): boolean {
  const d = s?.ndrDetails ?? s?.ndr_details;
  if (String(s?.status || '') !== 'ndr_failed_delivery' || !d || typeof d !== 'object') return false;
  if (d.carrierPending !== true || d.actionTaken !== 'reattempt' || d.resolvedAt) return false;
  const asked = shipTimeMs(d.actionAt);
  return asked !== null && now < asked + NDR_PENDING_HOURS * 3_600_000;
}

/** A failed delivery still waiting for an answer: the status says so, the record is not closed and no re-attempt is pending. */
export function needsNdrAnswer(s: any): boolean {
  return String(s?.status || '') === 'ndr_failed_delivery' && !ndrDetailsOf(s)?.resolvedAt && !ndrPendingOf(s);
}

export interface NdrCustomerAnswer {
  action: string | null;
  phone: string | null;
  address: string | null;
  landmark: string | null;
  /** The day the customer picked for another delivery (`YYYY-MM-DD`, a store day), null for every other answer. */
  date: string | null;
  note: string | null;
  at: string | null;
  /** Whether the courier was told when the customer answered; null when not recorded. */
  carrierNotified: boolean | null;
}

/** What the customer answered on the delivery-help link (`ndr_customer_answer`, kept as `provider_data.ndr_customer_request`). */
export function ndrCustomerAnswerOf(s: any): NdrCustomerAnswer | null {
  const raw = s?.ndrCustomerAnswer ?? s?.ndr_customer_answer ?? pd(s).ndr_customer_request ?? pd(s).ndrCustomerRequest;
  if (typeof raw === 'string') return str(raw) ? { action: null, phone: null, address: null, landmark: null, date: null, note: str(raw), at: null, carrierNotified: null } : null;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const told = raw.carrierNotified ?? raw.carrier_notified;
  return {
    action: text(raw.action),
    phone: text(raw.phone),
    address: text(raw.address),
    landmark: text(raw.landmark),
    date: text(raw.date),
    note: text(raw.note),
    at: text(raw.at ?? raw.answeredAt ?? raw.answered_at),
    carrierNotified: typeof told === 'boolean' ? told : null,
  };
}

/** What a customer can answer on the delivery help link, in words: the one list every staff screen reads (NDR-ASK-1). */
export const CUSTOMER_ANSWER_WORDS = {
  not_attempted: 'The courier did not come',
  refused: 'Refused the parcel',
  reschedule: 'Deliver on another day',
  reattempt: 'Try again',
  change_phone: 'New phone',
  change_address: 'New address',
} as const;

/** One customer answer's code in words; a code this list does not know is spelled out, never shown raw. */
export function customerAnswerWords(action: string): string {
  return Object.prototype.hasOwnProperty.call(CUSTOMER_ANSWER_WORDS, action)
    ? CUSTOMER_ANSWER_WORDS[action as keyof typeof CUSTOMER_ANSWER_WORDS]
    : words(action);
}

/** The customer's answer in words: "New phone 98...", "New address: ...", "Try again", "Deliver on Dec 31, 2026". */
export function customerAnswerLine(a: NdrCustomerAnswer): string {
  const bits: string[] = [];
  const said = a.action ? customerAnswerWords(a.action) : null;
  if (a.action === 'change_phone' && a.phone) bits.push(`${said} ${a.phone}`);
  else if (a.action === 'change_address' && a.address) bits.push(`${said}: ${a.address}${a.landmark ? ` (landmark: ${a.landmark})` : ''}`);
  else if (a.action === 'reschedule' && a.date) bits.push(`Deliver on ${formatCarrierWhen(a.date, a.date)}`);
  else if (said) bits.push(said);
  if (a.note) bits.push(a.note);
  return bits.join('; ') || 'Answered';
}

/** The delivery phone staff gave the courier on a failed delivery (`provider_data.ndr_phone`). */
export function ndrPhoneOf(s: any): string | null {
  const p = pd(s);
  return text(p.ndr_phone ?? p.ndrPhone);
}

/** The courier holds no open failed delivery for the parcel (ship domain/ndr.rs NO_OPEN_CASE_CODE, TICKET-DESK-24 R4). */
export const NDR_NO_OPEN_CASE = 'courier_no_open_case';

/** What the server adds to a courier's refusal of a failed delivery request (TICKET-DESK-24 R4, GT-1062). */
export interface NdrRefusalFacts {
  /** The courier has no failed delivery open for the parcel, so it takes no request until its next failed try. */
  noOpenCase: boolean;
  /** When the courier last took a request of the same kind for the parcel, as its record keeps it; null when none. */
  lastAcceptedAt: string | null;
}

/**
 * The refusal facts, read from a refused request's `details` (the 422 of the re-attempt, return, address and another
 * day routes, ship shipments.rs ndr_refusal) or from the phone route's answer (CarrierActionView). The one place these
 * field names are read: `carrier_reason_code` (or the 422's `code`) and `last_accepted_at`.
 */
export function ndrRefusalFactsOf(v: unknown): NdrRefusalFacts {
  const o = (v && typeof v === 'object' && !Array.isArray(v) ? v : {}) as Record<string, unknown>;
  const code = text(o.carrier_reason_code) ?? text(o.code);
  return { noOpenCase: code === NDR_NO_OPEN_CASE, lastAcceptedAt: text(o.last_accepted_at) };
}

/** The refusal facts of a failed request: the admin's http layer keeps the 422's `details` (lib/v2/client.ts legacyErrorBody). */
export const ndrRefusalFactsOfError = (e: any): NdrRefusalFacts => ndrRefusalFactsOf(e?.response?.data?.details);

/**
 * In plain words, a request the courier cannot take because it has no failed delivery open for the parcel. The middle
 * sentence only when the record says when the earlier request was taken and `fmt` can read that time.
 */
export function noOpenCaseWords(lastAcceptedAt: string | null, fmt: (iso: string) => string): string {
  const when = lastAcceptedAt ? fmt(lastAcceptedAt).trim() : '';
  return [
    'The courier has no failed delivery open for this parcel, so it cannot take this request now.',
    when ? `Your earlier request was accepted on ${when}.` : '',
    'You can send a new one after the courier\'s next failed attempt.',
  ].filter(Boolean).join(' ');
}

export interface NdrOutcome { notified: boolean; pending: boolean; text: string; detail: string | null }

/**
 * What an NDR call came to, in the words the person reads: told the courier, submitted and still to be confirmed
 * (`pending`), or only saved and why. `fmt` writes a time
 * for the person (the earlier request's, when the courier has no failed delivery open).
 */
export function ndrOutcome(res: any, action: NdrAction, fmt: (iso: string) => string): NdrOutcome {
  const r = res && typeof res === 'object' && !Array.isArray(res) ? res : {};
  const flag = r.carrierNotified ?? r.carrier_notified;
  const ca = r.carrierAction ?? r.carrier_action;
  const caObj = ca && typeof ca === 'object' && !Array.isArray(ca) ? ca : null;
  // Before `carrierNotified`, the re-attempt and return routes answered only when the courier said yes.
  const notified = typeof flag === 'boolean' ? flag : (action === 'reattempt' || action === 'rto');
  const sent = text(caObj ? (caObj.action ?? caObj.name) : ca);
  const detail = sent ? `Courier action: ${sent}` : null;
  const pending = notified && (r.carrierPending ?? r.carrier_pending) === true;
  if (pending) {
    // A new phone or address reached the courier; the re-attempt before it is what still waits.
    const changed = action === 'change_phone' ? 'New phone submitted. ' : action === 'change_address' ? 'New address submitted. ' : '';
    return { notified, pending, text: `${changed}${NDR_PENDING_WORDS}`, detail };
  }
  if (notified) return { notified, pending, text: 'Sent to the courier', detail };
  const refused = ndrRefusalFactsOf(r);
  if (refused.noOpenCase) {
    return { notified, pending, text: `Saved, the courier was not told. ${noOpenCaseWords(refused.lastAcceptedAt, fmt)}`, detail };
  }
  const reason = text(r.carrierReason ?? r.carrier_reason ?? r.carrierNote ?? r.carrier_note ?? r.carrierError ?? r.carrier_error
    ?? caObj?.reason ?? caObj?.message ?? caObj?.note ?? r.reason ?? r.note);
  return { notified, pending, text: `Saved, the courier was not told: ${reason || 'the server gave no reason'}`, detail };
}

/* ── Why it came back (RTO-REASON-1) ───────────────────────────────────────────────────────── */

/** The statuses of a parcel coming back, back, or lost on the way back. */
export const RTO_STATUSES = ['rto_in_transit', 'rto_delivered', 'rto_failed'];

export const isRto = (status?: string | null): boolean => RTO_STATUSES.includes(String(status || ''));

/**
 * What kind of failed delivery it was, from the courier's words (ship `domain::ndr::kind_of`, THE classifier, which
 * `return_facts::kind_of` and the failed delivery queue both answer): refused, buyer_cancelled (the buyer gave the
 * code to cancel), not_reachable, not_available, not_attempted (the courier did not try), address, out_of_area,
 * future_date, other, or none (no failed delivery on record).
 */
export type ReturnKind =
  | 'refused' | 'buyer_cancelled' | 'not_reachable' | 'not_available' | 'not_attempted' | 'address' | 'out_of_area'
  | 'future_date' | 'other' | 'none';

export interface ReturnTry { at: string | null; reason: string | null; location: string | null }

export interface ReturnFacts {
  /** The last failed delivery's reason, in the courier's words. */
  reason: string | null;
  kind: ReturnKind | string;
  /** Delivery tries, each counted once. */
  attempts: number;
  tries: ReturnTry[];
  /** Who answered the failed deliveries: none, buyer, staff, or auto (only the automatic re-attempt). */
  answered: string;
  firstFailedAt: string | null;
  rtoAt: string | null;
}

/** Why a parcel came back, as Ship read it from the parcel (`return_facts`); null when the server sent none. */
export function returnFactsOf(s: any): ReturnFacts | null {
  const f = s?.returnFacts ?? s?.return_facts;
  if (!f || typeof f !== 'object' || Array.isArray(f)) return null;
  const tries = Array.isArray(f.tries) ? f.tries : [];
  return {
    reason: text(f.reason),
    kind: text(f.kind) ?? 'none',
    attempts: num(f.attempts) ?? 0,
    tries: tries
      .filter((t: any) => t && typeof t === 'object')
      .map((t: any) => ({ at: text(t.at), reason: text(t.reason), location: text(t.location) })),
    answered: text(f.answered) ?? 'none',
    firstFailedAt: text(f.firstFailedAt ?? f.first_failed_at),
    rtoAt: text(f.rtoAt ?? f.rto_at),
  };
}

/** Each kind in words: the one list for the shipment drawer, the board's return line and the failed delivery queue. */
export const RETURN_KIND_WORDS: Record<string, string> = {
  refused: 'Buyer refused the parcel',
  buyer_cancelled: 'Buyer cancelled with the delivery code',
  not_reachable: 'Buyer could not be reached',
  not_available: 'Buyer not available',
  not_attempted: 'Courier did not try',
  address: 'Address problem',
  out_of_area: 'Outside the courier\'s delivery area',
  future_date: 'Buyer asked for a later day',
  other: 'Other',
  none: 'No failed delivery on record',
};

/** A kind in words (an unknown kind reads as Other). */
export const kindWords = (kind: string | null | undefined): string => RETURN_KIND_WORDS[String(kind ?? '')] ?? RETURN_KIND_WORDS.other;

/** Who answered the failed deliveries, in words. */
export function returnAnsweredWords(answered: string): string {
  if (answered === 'staff') return 'answered by staff';
  if (answered === 'buyer') return 'answered by buyer';
  if (answered === 'auto') return 'answered automatically';
  return 'not answered';
}

const triesWords = (n: number): string => (n === 1 ? '1 try' : `${n} tries`);

/** How the line opens, by where the parcel is: still on its way back, back, or lost on the way back. */
function returnLead(status?: string | null): string {
  if (status === 'rto_in_transit') return 'Coming back';
  if (status === 'rto_failed') return 'Lost on the way back';
  return 'Returned';
}

/**
 * One line on a parcel that came back: "Returned: Consignee Uncontactable, 1 try, not answered" ("Coming back:" while
 * on its way, "Lost on the way back:" when lost). A courier that did not try says so; a parcel that never failed a
 * delivery says that instead.
 */
export function returnLine(f: ReturnFacts, status?: string | null): string {
  const lead = returnLead(status);
  const who = returnAnsweredWords(f.answered);
  if (f.attempts <= 0 && f.kind === 'none') return `${lead}: no failed delivery on record`;
  if (f.kind === 'not_attempted') {
    return f.attempts > 1
      ? `${lead}: courier did not try on the last of ${triesWords(f.attempts)}, ${who}`
      : `${lead}: courier did not try, ${who}`;
  }
  return `${lead}: ${f.reason || 'reason not given'}, ${triesWords(f.attempts)}, ${who}`;
}

/* ── Context the board carries ─────────────────────────────────────────────────────────────── */

const words = (code: string): string => code.split(/[_\s-]+/).filter(Boolean).map((w, i) => (i === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w)).join(' ');

/** The courier's latest words on the parcel (`tracking_status`) and when it said them (`last_tracking_update`). */
export function courierUpdate(s: any): { words: string; at: string | null } | null {
  const w = text(s?.trackingStatus ?? s?.tracking_status);
  return w ? { words: w, at: text(s?.lastTrackingUpdate ?? s?.last_tracking_update) } : null;
}

export interface ShipmentTag { key: string; label: string; title: string; tone: 'info' | 'warn' | 'bad' | 'neutral' }

/** What sets a parcel apart, as small tags: a return pickup, international, dangerous goods, on hold, several packages. */
export function shipmentTags(s: any): ShipmentTag[] {
  const tags: ShipmentTag[] = [];
  const kind = text(s?.shipmentKind ?? s?.shipment_kind);
  if (kind && kind !== 'forward') {
    tags.push({ key: 'kind', label: kind === 'return_pickup' ? 'Return pickup' : words(kind), title: 'The courier collects this parcel from the customer and brings it back to you', tone: 'info' });
  }
  const dest = text(s?.destinationCountry ?? s?.destination_country);
  const origin = text(s?.originCountry ?? s?.origin_country);
  if (text(s?.kind) === 'international' || (dest && origin && dest.toUpperCase() !== origin.toUpperCase())) {
    tags.push({ key: 'intl', label: dest ? `International, to ${dest.toUpperCase()}` : 'International', title: 'Crosses a border: customs papers travel with it', tone: 'info' });
  }
  if (s?.containsDg === true || s?.contains_dg === true) {
    tags.push({ key: 'dg', label: 'Dangerous goods', title: 'Declared as dangerous goods: only couriers that carry them may take it', tone: 'warn' });
  }
  const hold = text(s?.hold);
  if (hold && hold.toLowerCase() !== 'none') {
    tags.push({ key: 'hold', label: 'On hold', title: `On hold: ${words(hold)}`, tone: 'bad' });
  }
  const n = num(s?.packageCount ?? s?.package_count);
  if (n !== null && n > 1) tags.push({ key: 'pkgs', label: `${n} packages`, title: `This shipment travels as ${n} packages`, tone: 'neutral' });
  return tags;
}

/** Whether a board row matches a search typed on the page (used only when the server cannot search). */
export function shipmentMatches(s: any, q: string): boolean {
  const needle = q.trim().toLowerCase();
  if (!needle) return true;
  const digits = needle.replace(/\D/g, '');
  const orders: any[] = Array.isArray(s?.orders) ? s.orders : [];
  const hay = [
    shipmentAwb(s), s?.shipmentNumber ?? s?.shipment_number, ndrPhoneOf(s),
    ...orders.flatMap((o) => (o && typeof o === 'object' ? [o.orderId ?? o.order_id, o.customerName ?? o.customer_name] : [o])),
  ].map((v) => (v === null || v === undefined ? '' : String(v)));
  return hay.some((h) => h.toLowerCase().includes(needle) || (digits.length >= 4 && h.replace(/\D/g, '').includes(digits)));
}

/* ── The buyer's phone, the Followed up mark and the notes of a parcel's orders (TICKET-DESK-24 A4, GT-1086) ── */

/**
 * The buyer's delivery phone as the server shows it to this reader (ship R2 `customer_phone`): whole to someone who may
 * read orders, else masked ("******3210"). `tel` is set only for a whole number (digits with an optional leading plus,
 * spaces, hyphens, dots or brackets between them; never an asterisk or a letter); a masked one is text only.
 */
export interface ShownPhone { text: string; tel: string | null }

export function shownPhoneOf(v: unknown): ShownPhone | null {
  const s = text(v);
  if (!s) return null;
  const compact = s.replace(/[\s().-]/g, '');
  return { text: s, tel: /^\+?\d{6,15}$/.test(compact) ? compact : null };
}

/** A shown phone that is masked (it holds an asterisk): only that one says why the whole number is not shown. */
export const isMaskedPhone = (p: ShownPhone | null): boolean => !!p && !p.tel && p.text.includes('*');

/** An order's newest "Followed up" mark (ship R3 `follow_up`): when, and who (the name, else the e-mail). */
export interface FollowUpMark { at: string | null; by: string | null }

/** One order of a parcel as the Ship list reads it (the R2 and R3 fields of the row's `orders[]`). */
export interface ParcelOrder {
  /** The order's id, for its notes and its mark. */
  id: string;
  /** The order number the store reads. */
  number: string | null;
  customerName: string | null;
  phone: ShownPhone | null;
  /** How many notes the order holds; null from a server without the count. */
  notesCount: number | null;
  followUp: FollowUpMark | null;
}

/** The parcel's orders, oldest first as the server lists them: the one place the R2 and R3 field names are read. */
export function parcelOrdersOf(s: any): ParcelOrder[] {
  const list: any[] = Array.isArray(s?.orders) ? s.orders : [];
  const out: ParcelOrder[] = [];
  for (const o of list) {
    if (!o || typeof o !== 'object') continue;
    const id = text(o.id ?? o._id);
    if (!id) continue;
    const f = o.follow_up && typeof o.follow_up === 'object' && !Array.isArray(o.follow_up) ? o.follow_up : null;
    const count = typeof o.notes_count === 'number' && Number.isFinite(o.notes_count) ? o.notes_count : null;
    out.push({
      id,
      number: text(o.order_id ?? o.orderId),
      customerName: text(o.customer_name ?? o.customerName),
      phone: shownPhoneOf(o.customer_phone),
      notesCount: count,
      followUp: f ? { at: text(f.at), by: text(f.by_name) } : null,
    });
  }
  return out;
}

/**
 * A time as the Ship server reads it (ship `js.rs` parse_js_date), in milliseconds; null when it reads as none. A number
 * is milliseconds; a text with a zone reads as written; a text without one reads as UTC (a bare date as its midnight),
 * where the browser would read it in its own zone. One reader, so this list and the server's `follow_up=due` agree on
 * which came first.
 */
export function shipTimeMs(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) && Math.abs(v) <= 8.64e15 ? Math.round(v) : null;
  if (typeof v !== 'string') return null;
  const t = v.trim();
  if (!/^\d{4}-\d{2}-\d{2}/.test(t)) return null;
  let iso = `${t}T00:00:00Z`;
  if (t.length > 10) {
    if (t[10] !== 'T' && t[10] !== 't' && t[10] !== ' ') return null;
    const time = t.slice(11);
    iso = `${t.slice(0, 10)}T${time}${/(?:[zZ]|[+-]\d{2}(?::?\d{2})?)$/.test(time) ? '' : 'Z'}`;
  }
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * When the parcel's newest failed try happened, as the Ship server works it out for `follow_up=due` (ship
 * `domain/ndr.rs` latest_failure_ms): the newest of the record's history times (an entry's `at`, else its `raised_at`)
 * and its `raisedAt`, as an ISO time; null when none reads as a time. The server then falls back to when the parcel
 * entered its failed delivery, which a board row does not carry. The record is read here as the server reads it, not
 * through ndrDetailsOf, which prefers an entry's `raisedAt` to its `at`.
 */
export function latestFailedAtOf(s: any): string | null {
  const d = s?.ndr_details ?? s?.ndrDetails;
  if (!d || typeof d !== 'object' || Array.isArray(d)) return null;
  const times: number[] = [];
  for (const h of Array.isArray(d.history) ? d.history : []) {
    const at = h && typeof h === 'object' ? shipTimeMs(h.at) ?? shipTimeMs(h.raised_at) : null;
    if (at !== null) times.push(at);
  }
  const raised = shipTimeMs(d.raisedAt);
  if (raised !== null) times.push(raised);
  return times.length ? new Date(Math.max(...times)).toISOString() : null;
}

/** The parcel's newest mark over all its orders (the board's "not followed up yet" filter asks any of them). */
export function parcelFollowUpOf(orders: ParcelOrder[]): FollowUpMark | null {
  let best: FollowUpMark | null = null;
  for (const o of orders) {
    if (o.followUp && (!best || (shipTimeMs(o.followUp.at) ?? 0) > (shipTimeMs(best.at) ?? 0))) best = o.followUp;
  }
  return best;
}

/**
 * A staff member as the Ship list names them, by first name only: the first word of the name, or from an e-mail the
 * first word of the part before the @. null when nothing is left.
 */
export function staffFirstName(v: unknown): string | null {
  const s = text(v);
  if (!s) return null;
  const at = s.indexOf('@');
  const base = (at >= 0 ? s.slice(0, at).split(/[._+\-\d]+/) : s.split(/\s+/)).find((w) => w.length > 0) ?? '';
  return base ? base.charAt(0).toUpperCase() + base.slice(1) : null;
}

/**
 * Who wrote an order note, named as the Ship list names staff: the first name from its author's name, else from the
 * e-mail; "Staff" when neither gives one (the notes box shows notes people write, so never "System").
 */
export function noteAuthorOf(n: any): string {
  return staffFirstName(n?.author_name ?? n?.authorName) ?? staffFirstName(n?.author_email ?? n?.authorEmail) ?? 'Staff';
}

const markWho = (f: FollowUpMark): string | null => staffFirstName(f.by);
const markWhen = (f: FollowUpMark, fmt: (iso: string) => string): string => (f.at ? fmt(f.at).trim() : '');

/** The mark in words: "Followed up by Asha, 22 Dec 2026, 15:00"; null when the parcel has none. */
export function followUpWords(f: FollowUpMark | null, fmt: (iso: string) => string): string | null {
  if (!f) return null;
  const who = markWho(f);
  const when = markWhen(f, fmt);
  return `Followed up${who ? ` by ${who}` : ''}${when ? `, ${when}` : ''}`;
}

/** A mark as one value, to tell whether the row has read a newer one since a save (followUpLine's `savedOver`). */
export const followUpKey = (f: FollowUpMark | null): string => (f ? `mark|${f.at ?? ''}|${f.by ?? ''}` : 'none');

/** What the Ship list says about a parcel's follow up. */
export interface FollowUpLine {
  /** done: shown in green; due: in the warning colour, the buyer still waits for a call. */
  tone: 'done' | 'due';
  text: string;
  /** Under a "since the last failed try" line, the last mark ("Last: Asha, 20 Dec 2026, 14:30"); else null. */
  last: string | null;
}

/**
 * The follow-up line of a parcel; null when there is nothing to say. `waiting`: a failed delivery, where no mark says
 * "Not followed up yet". `failedAt`: its newest failed try. A mark at or after it counts (any mark when it is not known),
 * a mark before it says "Not followed up since the last failed try" with the mark under it: as the server's
 * `follow_up=due` decides (ship `domain/ndr.rs` follow_up_due, which also counts a mark with no readable time as none).
 * `savedOver`: the key (followUpKey) of the mark the row held when a save on this screen was confirmed; while the row
 * still holds it, "Followed up just now". Only a confirmed save says so, never one on its way.
 */
export function followUpLine(
  f: FollowUpMark | null,
  o: { waiting: boolean; failedAt?: string | null; savedOver?: string | null },
  fmt: (iso: string) => string,
): FollowUpLine | null {
  if (typeof o.savedOver === 'string' && followUpKey(f) === o.savedOver) return { tone: 'done', text: 'Followed up just now', last: null };
  if (!f) return o.waiting ? { tone: 'due', text: 'Not followed up yet', last: null } : null;
  const words = followUpWords(f, fmt) ?? 'Followed up';
  if (o.waiting) {
    const at = shipTimeMs(f.at);
    const failed = shipTimeMs(o.failedAt ?? null);
    if (at === null || (failed !== null && at < failed)) {
      const last = [markWho(f), markWhen(f, fmt)].filter(Boolean).join(', ');
      return { tone: 'due', text: 'Not followed up since the last failed try', last: last ? `Last: ${last}` : null };
    }
  }
  return { tone: 'done', text: words, last: null };
}
