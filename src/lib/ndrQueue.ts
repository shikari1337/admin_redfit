/**
 * The failed delivery queue and the automatic re-attempt (lane NDR-ACT-1, owner 4 Dec 2026: "why rto are coming even
 * just after 1 delivery attempt ... setup all missing logics, backend, and ui"). Pure: the words and the reading of the
 * server's answers. The reads and the save live in components/shipments/NdrQueue.tsx and NdrAutoCard.tsx. The kinds
 * in words are the one list, components/shipments/shipmentFacts.ts RETURN_KIND_WORDS.
 *
 * - The queue is `GET /api/v2/ship/ndr/queue` (shipments.read; growcord-rs ship api/ndr_queue.rs): the store's open
 *   failed deliveries, the newest failed try first, each with the courier's words, the hours since, the kind, who
 *   answered and the automatic re-attempt's state, by the same rule the job follows (ship domain/ndr.rs auto_plan).
 * - The setting is the settings registry key `ndrAuto` ({ reattempt, afterHours }; off and 12 hours unless set), read
 *   by the ship job ship_ndr_auto.
 */

import { customerAnswerWords } from '../components/shipments/shipmentFacts';
import { type ComplaintRef, complaintRefOf } from './fakeAttempt';

/** One failed delivery as the queue lists it. */
export interface NdrQueueItem {
  id: string;
  shipmentNumber: string | null;
  awb: string | null;
  courier: string | null;
  provider: string | null;
  status: string | null;
  /** The courier's words for the failed try. */
  reason: string | null;
  attempts: number | null;
  /** The latest try's number in the parcel's failed delivery history (FAKE-ATTEMPT-1: the try a report names). */
  attempt: number | null;
  failedAt: string | null;
  /** Whole hours since the try failed. */
  hoursSince: number | null;
  kind: string;
  /** How many tries the courier marked as not attempted. */
  courierNoTry: number;
  answered: boolean;
  answeredBy: string | null;
  answeredAt: string | null;
  /** What was answered: a buyer's answer in words (CUSTOMER_ANSWER_WORDS), any other as the server sends it. */
  answer: string | null;
  autoState: string;
  autoDueAt: string | null;
  autoWords: string | null;
  autoTries: number;
  orders: Array<{ id: string; orderId: string | null; customerName: string | null }>;
  /** The fake attempt complaint on the latest try (FAKE-ATTEMPT-1), or null. */
  complaint: ComplaintRef | null;
  /** The server suggests reporting the latest try as fake (the courier did not try, or the buyer said nobody came). */
  fakeSuggested: boolean;
}

export interface NdrQueue {
  items: NdrQueueItem[];
  /** How many the list has (waiting only, or every open one). */
  total: number;
  /** How many wait for an answer. */
  waiting: number;
  /** Every open failed delivery. */
  open: number;
  autoReattempt: boolean;
  autoAfterHours: number;
}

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

/** The answer on a queue row; only the buyer's own is put in words, as a staff answer has its own codes. */
const answerOf = (i: any): string | null => {
  const answer = str(i?.answer);
  return answer && (str(i?.answered_by) ?? '').startsWith('customer') ? customerAnswerWords(answer) : answer;
};

/** The server's queue answer read safely (a missing field is empty, never a crash). */
export function ndrQueueOf(d: any): NdrQueue {
  const items: any[] = Array.isArray(d?.items) ? d.items : [];
  return {
    items: items.map((i) => ({
      id: str(i?.id) ?? '',
      shipmentNumber: str(i?.shipment_number),
      awb: str(i?.awb),
      courier: str(i?.courier),
      provider: str(i?.provider),
      status: str(i?.status),
      reason: str(i?.reason),
      attempts: int(i?.attempts),
      attempt: int(i?.attempt),
      failedAt: str(i?.failed_at),
      hoursSince: int(i?.hours_since),
      kind: str(i?.kind) ?? 'other',
      courierNoTry: int(i?.courier_no_try) ?? 0,
      answered: i?.answered === true,
      answeredBy: str(i?.answered_by),
      answeredAt: str(i?.answered_at),
      answer: answerOf(i),
      autoState: str(i?.auto_state) ?? 'no_record',
      autoDueAt: str(i?.auto_due_at),
      autoWords: str(i?.auto_words),
      autoTries: int(i?.auto_tries) ?? 0,
      orders: (Array.isArray(i?.orders) ? i.orders : []).map((o: any) => ({
        id: str(o?.id) ?? '', orderId: str(o?.order_id), customerName: str(o?.customer_name),
      })),
      complaint: complaintRefOf(i?.complaint),
      fakeSuggested: i?.fakeSuggested === true || i?.fake_suggested === true,
    })).filter((i) => i.id),
    total: int(d?.total) ?? 0,
    waiting: int(d?.waiting) ?? 0,
    open: int(d?.open) ?? 0,
    autoReattempt: d?.auto_reattempt === true,
    autoAfterHours: int(d?.auto_after_hours) ?? NDR_AUTO_DEFAULTS.afterHours,
  };
}

/** How long ago the try failed, from the server's whole hours. */
export function sinceWords(hours: number | null | undefined): string {
  if (hours === null || hours === undefined || !Number.isFinite(hours) || hours < 0) return 'Failed, time not known';
  if (hours < 1) return 'Failed less than an hour ago';
  if (hours < 48) return `Failed ${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.floor(hours / 24);
  return `Failed ${days} days ago`;
}

/** Who answered, in words. */
export function answeredWords(i: Pick<NdrQueueItem, 'answered' | 'answeredBy'>): string | null {
  if (!i.answered) return null;
  const by = String(i.answeredBy ?? '').trim();
  if (by === 'job') return 'Answered automatically';
  if (by === 'customer' || by.startsWith('customer')) return 'Answered by the buyer';
  if (by === 'courier panel') return 'Answered on the courier\'s own panel';
  if (!by || by === 'staff') return 'Answered by the team';
  return `Answered by ${by}`;
}

/** The automatic re-attempt's state for one parcel, in words; null when there is nothing to say. */
export function autoStateWords(i: Pick<NdrQueueItem, 'autoState' | 'autoDueAt' | 'autoWords' | 'autoTries'>, fmtTime: (iso: string) => string): string | null {
  switch (i.autoState) {
    case 'due':
      return 'Automatic re-attempt: asking the courier on the next run';
    case 'waiting':
      return i.autoDueAt ? `Automatic re-attempt at ${fmtTime(i.autoDueAt)} if nobody answers` : 'Automatic re-attempt if nobody answers';
    case 'sent':
      return 'Automatic re-attempt sent to the courier';
    case 'refused':
      return `The courier refused the automatic re-attempt${i.autoWords ? `: ${i.autoWords}` : ''}`;
    case 'unsure':
      return 'The courier did not answer the automatic re-attempt in time and may have taken it: check the courier\'s panel or answer it yourself';
    case 'gave_up':
      return `The automatic re-attempt could not reach the courier after ${i.autoTries} tries: answer it yourself`;
    case 'not_eligible':
      return 'Needs a person: never re-attempted on its own';
    case 'not_offered':
      return 'This courier takes no re-attempt online: answer on the courier\'s own panel';
    case 'too_old':
      return 'Failed more than 72 hours ago, so it is not asked automatically: answer it yourself';
    default:
      return null;
  }
}

/* ── the store setting ndrAuto ──────────────────────────────────────────── */

export const NDR_AUTO_KEY = 'ndrAuto';

export interface NdrAutoSetting {
  /** Ask the courier to try again when nobody answers. */
  reattempt: boolean;
  /** Hours after the failed try. */
  afterHours: number;
}

export const NDR_AUTO_DEFAULTS: NdrAutoSetting = { reattempt: false, afterHours: 12 };
export const NDR_AUTO_HOURS = { min: 1, max: 48 } as const;
/** A try that failed longer ago is never asked automatically: the courier is already sending it back (ship ndr.rs AUTO_HOLD_HOURS). */
export const NDR_AUTO_HOLD_HOURS = 72;

const on = (v: unknown): boolean => v === true || (typeof v === 'string' && v.trim().toLowerCase() === 'true');

/** A stored value read as the backend reads it (ship domain/ndr.rs AutoSetting::of): off unless true, hours 1 to 48. */
export function ndrAutoOf(v: unknown): NdrAutoSetting {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const reattempt = on(o.reattempt);
  const h = int(o.afterHours);
  const afterHours = h === null ? NDR_AUTO_DEFAULTS.afterHours : Math.min(NDR_AUTO_HOURS.max, Math.max(NDR_AUTO_HOURS.min, h));
  return { reattempt, afterHours };
}

/**
 * What a buyer's own answer may start without a person (NDR-ASK-1). Kept apart from NdrAutoSetting, which is about
 * nobody answering; both are fields of the one key `ndrAuto`.
 */
export interface NdrBuyerSetting {
  /** The buyer says nobody came: report the try to the courier. */
  buyerComplaint: boolean;
  /** The buyer says they refused the parcel: ask the courier to return it. */
  buyerRefusalRto: boolean;
}

export const NDR_BUYER_DEFAULTS: NdrBuyerSetting = { buyerComplaint: true, buyerRefusalRto: true };

/** On unless stored as false: the buyer's two switches (owner, 30 Dec 2026). */
const onUnlessOff = (v: unknown): boolean => v !== false && !(typeof v === 'string' && v.trim().toLowerCase() === 'false');

/** The two switches read as the backend reads them: on unless the store set them off. */
export function ndrBuyerOf(v: unknown): NdrBuyerSetting {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  return { buyerComplaint: onUnlessOff(o.buyerComplaint), buyerRefusalRto: onUnlessOff(o.buyerRefusalRto) };
}
