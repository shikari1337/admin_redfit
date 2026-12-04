/**
 * Fake delivery attempts (lane FAKE-ATTEMPT-1, owner 4 Dec 2026: "add option of fake delivery attempt to report and
 * create tickets"): a failed try the courier marked without really trying, reported by a person and raised with the
 * courier as a complaint. Pure: the reading of the server's answers and the words each state shows. The calls live in
 * components/shipments/FakeAttempt.tsx (the report dialog, the chip) and FakeAttemptList.tsx (the list).
 *
 * The server (growcord-rs ship, store session; plan .runs/FAKE-ATTEMPT-1/PLAN.md "Store API"), all under /api/v2/ship:
 * - POST /shipments/{id}/ndr/fake-attempt {attempt, note?, reattempt, proofImageUrl?} answers 201 {complaint}; 409 when
 *   that try already has an open complaint; 400 when the try does not exist or the parcel is delivered or returned.
 * - GET /shipments/{id}/complaints answers {items}.
 * - GET /ndr/complaints?status=open|needs_hand|raised|closed|all&carrier=&page=&limit= answers {items, total, counts}.
 * - POST /ndr/complaints/{cid}/raised {courierRef?, note?}: a person raised it on the courier's panel.
 * - POST /ndr/complaints/{cid}/close {outcome, note?}.
 * - The failed delivery queue's items carry complaint {id, status, courierRef} (or null) and fakeSuggested.
 * The complaint's words are written by the server from the try; screens never write them.
 */

export type ComplaintStatus = 'queued' | 'sending' | 'raised' | 'needs_hand' | 'failed' | 'answered' | 'closed';
export type ComplaintOutcome = 'upheld' | 'rejected' | 'no_answer';
/** Raised on the store's own courier account, or by Growcord Ship on its own account for a Growcord Ship parcel. */
export type ComplaintVia = 'own' | 'growcord_ship';

/** How a person raises it on the courier's own panel (from the carrier catalogue, never typed in a screen). */
export interface ComplaintByHand { panelUrl: string | null; steps: string[] }

export interface Complaint {
  id: string;
  shipmentId: string;
  orderNumber: string | null;
  awb: string | null;
  /** The parcel's carrier code (as the board's carrier filter names it). */
  carrier: string | null;
  carrierName: string | null;
  via: ComplaintVia;
  attempt: number | null;
  tryAt: string | null;
  /** The courier's words for the try. */
  tryReason: string | null;
  tryKind: string | null;
  /** What staff wrote when reporting it. */
  note: string | null;
  status: string;
  courierRef: string | null;
  courierStatus: string | null;
  courierAnswer: string | null;
  outcome: string | null;
  /** The complaint's words, written by the server from the try. */
  text: string | null;
  byHand: ComplaintByHand | null;
  reportedBy: string | null;
  reportedAt: string | null;
  raisedAt: string | null;
  closedAt: string | null;
  lastError: string | null;
  reattemptAsked: boolean;
}

/** The complaint as the failed delivery queue names it on a row. */
export interface ComplaintRef {
  id: string;
  status: string;
  courierRef: string | null;
  via: ComplaintVia | null;
  outcome: string | null;
}

/** How many complaints each filter holds. */
export interface ComplaintCounts { open: number; needs_hand: number; raised: number; closed: number; all: number }

export interface ComplaintList { items: Complaint[]; total: number; counts: ComplaintCounts | null }

const str = (v: unknown): string | null => {
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t ? t : null;
};
const int = (v: unknown): number | null => {
  const n = typeof v === 'string' && v.trim() ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? Math.trunc(n) : null;
};
const obj = (v: unknown): Record<string, unknown> | null =>
  (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
/** A field by its camel name, else its snake name (the queue answers snake, the complaint routes camel). */
const field = (o: Record<string, unknown>, camel: string): unknown => {
  if (o[camel] !== undefined) return o[camel];
  return o[camel.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)];
};
const viaOf = (v: unknown): ComplaintVia | null => {
  const t = str(v);
  if (t === 'growcord_ship') return 'growcord_ship';
  if (t === 'own') return 'own';
  return null;
};

function byHandOf(v: unknown): ComplaintByHand | null {
  const o = obj(v);
  if (!o) return null;
  const raw = Array.isArray(o.steps) ? o.steps : [];
  const steps = raw.map(str).filter((s): s is string => !!s);
  const panelUrl = str(field(o, 'panelUrl'));
  const safe = panelUrl && /^https?:\/\//i.test(panelUrl) ? panelUrl : null;
  return safe || steps.length ? { panelUrl: safe, steps } : null;
}

/** One complaint read safely (a missing field is empty, never a crash); null without an id. */
export function complaintOf(v: unknown): Complaint | null {
  const o = obj(v);
  const id = o ? str(o.id) : null;
  if (!o || !id) return null;
  const via = viaOf(o.via) ?? 'own';
  return {
    id,
    shipmentId: str(field(o, 'shipmentId')) ?? '',
    orderNumber: str(field(o, 'orderNumber')),
    awb: str(o.awb),
    carrier: str(o.carrier),
    carrierName: str(field(o, 'carrierName')),
    via,
    attempt: int(o.attempt),
    tryAt: str(field(o, 'tryAt')),
    tryReason: str(field(o, 'tryReason')),
    tryKind: str(field(o, 'tryKind')),
    note: str(o.note),
    status: str(o.status) ?? 'queued',
    courierRef: str(field(o, 'courierRef')),
    courierStatus: str(field(o, 'courierStatus')),
    courierAnswer: str(field(o, 'courierAnswer')),
    outcome: str(o.outcome),
    text: str(o.text),
    // The store never sees Growcord Ship's courier account: no panel for its parcels, whatever the answer holds.
    byHand: via === 'growcord_ship' ? null : byHandOf(field(o, 'byHand')),
    reportedBy: str(field(o, 'reportedBy')),
    reportedAt: str(field(o, 'reportedAt')),
    raisedAt: str(field(o, 'raisedAt')),
    closedAt: str(field(o, 'closedAt')),
    lastError: str(field(o, 'lastError')),
    reattemptAsked: field(o, 'reattemptAsked') === true,
  };
}

/** The queue row's complaint, or null. */
export function complaintRefOf(v: unknown): ComplaintRef | null {
  const o = obj(v);
  const id = o ? str(o.id) : null;
  if (!o || !id) return null;
  return {
    id,
    status: str(o.status) ?? 'queued',
    courierRef: str(field(o, 'courierRef')),
    via: viaOf(o.via),
    outcome: str(o.outcome),
  };
}

const STATUSES: ComplaintStatus[] = ['queued', 'sending', 'raised', 'needs_hand', 'failed', 'answered', 'closed'];

/** The counts the list answers ({status: n}, open and all when it gives them, else added up). */
export function complaintCountsOf(v: unknown): ComplaintCounts | null {
  const o = obj(v);
  if (!o) return null;
  const n = (k: string): number => Math.max(0, int(o[k]) ?? 0);
  const closed = n('closed');
  const all = int(o.all) ?? STATUSES.reduce((sum, k) => sum + n(k), 0);
  const open = int(o.open) ?? Math.max(0, all - closed);
  return { open, needs_hand: n('needs_hand'), raised: n('raised'), closed, all };
}

/** A list answer read safely: {items, total, counts}, or the items as a list carrying them. */
export function complaintListOf(d: unknown): ComplaintList {
  const o = d as { items?: unknown; total?: unknown; counts?: unknown } | null | undefined;
  const raw: unknown[] = Array.isArray(d) ? d : Array.isArray(o?.items) ? (o!.items as unknown[]) : [];
  const items = raw.map(complaintOf).filter((c): c is Complaint => !!c);
  return { items, total: int(o?.total) ?? items.length, counts: complaintCountsOf(o?.counts) };
}

/** Still open: not closed yet (a try with an open complaint cannot be reported again). */
export const isOpenComplaint = (status: string | null | undefined): boolean => String(status ?? '') !== 'closed';

/** The complaint about one try: the open one, else the newest closed one; null when none. */
export function complaintForAttempt(list: Complaint[], attempt: number): Complaint | null {
  const mine = list.filter((c) => c.attempt === attempt);
  return mine.find((c) => isOpenComplaint(c.status)) ?? mine[0] ?? null;
}

/** Parcel statuses whose tries can no longer be reported (the server answers 400 on them). */
const DONE = ['delivered', 'cancelled', 'returned', 'rto_delivered'];

/** Whether a try on a parcel in this status may be reported as fake. */
export const fakeReportAllowed = (shipmentStatus: string | null | undefined): boolean => !DONE.includes(String(shipmentStatus ?? ''));

/** The outcomes a person closes a complaint with, in words. */
export const COMPLAINT_OUTCOMES: Array<{ key: ComplaintOutcome; label: string }> = [
  { key: 'upheld', label: 'Upheld: the courier agreed' },
  { key: 'rejected', label: 'Rejected by the courier' },
  { key: 'no_answer', label: 'No answer from the courier' },
];

const OUTCOME_WORDS: Record<string, string> = {
  upheld: 'upheld',
  rejected: 'rejected by the courier',
  no_answer: 'no answer from the courier',
};

export type ChipTone = 'info' | 'warn' | 'bad' | 'good' | 'neutral';

export interface ComplaintChipWords { label: string; tone: ChipTone; title: string }

const words = (code: string): string => {
  const t = code.split(/[_\s-]+/).filter(Boolean).join(' ');
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : 'Reported';
};

/** A complaint's state as a chip: queued, sending, raised (with the courier's reference), needs a person, failed, closed. */
export function complaintChip(c: { status: string; courierRef?: string | null; outcome?: string | null; via?: string | null }): ComplaintChipWords {
  const gs = c.via === 'growcord_ship';
  switch (c.status) {
    case 'queued':
      return { label: 'Fake attempt reported', tone: 'info', title: 'Waiting to be sent to the courier.' };
    case 'sending':
      return { label: 'Sending to the courier', tone: 'info', title: 'The complaint is going to the courier now.' };
    case 'raised':
      return {
        label: c.courierRef ? `Raised with the courier, ref ${c.courierRef}` : 'Raised with the courier',
        tone: 'info',
        title: 'The courier has the complaint. Close it here when the courier answers.',
      };
    case 'needs_hand':
      return gs
        ? { label: 'Growcord Ship is raising it', tone: 'info', title: 'Growcord Ship raises it with the courier on its own account.' }
        : { label: 'Raise it on the courier\'s panel', tone: 'warn', title: 'This courier takes complaints on its own panel only. Open Failed Delivery, Fake attempts, for the words and the steps.' };
    case 'failed':
      return { label: 'Complaint not sent', tone: 'bad', title: 'The courier did not take it. Open Failed Delivery, Fake attempts, to see why.' };
    case 'answered':
      return { label: 'The courier answered', tone: 'info', title: 'Read the answer and close the complaint.' };
    case 'closed': {
      const out = c.outcome ? OUTCOME_WORDS[c.outcome] : null;
      return {
        label: out ? `Closed, ${out}` : 'Closed',
        tone: c.outcome === 'upheld' ? 'good' : c.outcome === 'rejected' ? 'bad' : 'neutral',
        title: 'The complaint is closed.',
      };
    }
    default:
      return { label: words(c.status), tone: 'neutral', title: '' };
  }
}

/** The list's filters, in the order a person works them. */
export const COMPLAINT_FILTERS: Array<{ key: 'open' | 'needs_hand' | 'raised' | 'closed' | 'all'; label: string; title: string }> = [
  { key: 'open', label: 'Open', title: 'Every complaint not closed yet' },
  { key: 'needs_hand', label: 'Raise by hand', title: 'Couriers that take complaints on their own panel only: copy the words, raise it there, then mark it raised' },
  { key: 'raised', label: 'Raised', title: 'The courier has the complaint' },
  { key: 'closed', label: 'Closed', title: 'Upheld, rejected or never answered' },
  { key: 'all', label: 'All', title: 'Every complaint' },
];

export type ComplaintFilter = (typeof COMPLAINT_FILTERS)[number]['key'];

/**
 * Delhivery One's Support, Raise Issue takes up to 10 AWBs typed at a time (help.delhivery.com docs/support-tickets;
 * plan FAKE-ATTEMPT-1). Delhivery has no complaint API, so its complaints are raised there by hand.
 */
export const DELHIVERY_RAISE_ISSUE_MAX = 10;
const DELHIVERY = 'delhivery';

/** A complaint a person raises on the store's own Delhivery account. */
export const isDelhiveryByHand = (c: Complaint): boolean =>
  c.status === 'needs_hand' && c.via === 'own' && String(c.carrier ?? '').trim().toLowerCase() === DELHIVERY;

/** The AWBs of the Delhivery complaints waiting for a person, each once, in groups Raise Issue takes. */
export function delhiveryAwbBatches(list: Complaint[], size = DELHIVERY_RAISE_ISSUE_MAX): string[][] {
  const awbs = [...new Set(list.filter(isDelhiveryByHand).map((c) => c.awb).filter((a): a is string => !!a))];
  const out: string[][] = [];
  for (let i = 0; i < awbs.length; i += size) out.push(awbs.slice(i, i + size));
  return out;
}

/** What the report sends: blanks left out. */
export interface FakeAttemptBody { attempt: number; reattempt: boolean; note?: string; proofImageUrl?: string }

export function fakeAttemptBody(attempt: number, reattempt: boolean, note: string, proofImageUrl: string): FakeAttemptBody {
  const body: FakeAttemptBody = { attempt, reattempt };
  if (note.trim()) body.note = note.trim();
  if (proofImageUrl.trim()) body.proofImageUrl = proofImageUrl.trim();
  return body;
}

/** A proof link the courier can open: an http or https address. */
export const proofUrlOk = (url: string): boolean => /^https?:\/\/\S+$/i.test(url.trim());

/** What the dialog says about the complaint's words before they exist. */
export const FAKE_TEXT_NOTE = 'Growcord writes the complaint for the courier from this try: the AWB, when it failed, the courier\'s words and your note. You see the words once you confirm.';
