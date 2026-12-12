/**
 * Plain words and small sums of the International screens (INTL-ADMIN-CHK-1). Dates go through the admin's one date
 * module (`utils/date.ts`); money through `useAmounts` (the amount's own currency, the digits from the backend's
 * currency registry). Nothing here lists a country, a currency or a rate.
 */
import { todayIso, toDate } from '@/utils/date';

/**
 * How long is left before the stored deadline the SERVER sent (`capture_by`), from `now`: "2 days 4 hours", "35
 * minutes". Whether a row has lapsed is the server's own flag (`lapsed`), never read from this clock.
 */
export function timeLeftText(deadline: string | null | undefined, now: number): { text: string; passed: boolean; soon: boolean } | null {
  const at = toDate(deadline);
  if (!at) return null;
  const ms = at.getTime() - now;
  if (ms <= 0) return { text: 'Time is up, reload the list', passed: true, soon: false };
  const minutes = Math.floor(ms / 60_000);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const mins = minutes % 60;
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const text = days > 0 ? `${plural(days, 'day')} ${plural(hours, 'hour')}`
    : hours > 0 ? `${plural(hours, 'hour')} ${plural(mins, 'minute')}` : plural(mins, 'minute');
  return { text, passed: false, soon: ms < 12 * 3_600_000 };
}

/** Whole days from the store's today to a `YYYY-MM-DD` date (negative = already past); null when it is not a date. */
export function daysUntil(date: string | null | undefined): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(date ?? ''));
  if (!m) return null;
  const [ty, tm, td] = todayIso().split('-').map(Number);
  const a = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const b = Date.UTC(ty, tm - 1, td);
  return Math.round((a - b) / 86_400_000);
}

/** A status word as people read it ("requires_action" becomes "Requires action"). */
export function statusWords(status: string | null | undefined): string {
  const s = String(status ?? '').replace(/[_-]+/g, ' ').trim();
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : 'Not given';
}

/* ── the signed risk papers (INTL-ADMIN-BASIS-1) ─────────────────────────── */

/** The three kinds of paper the server accepts, in plain words, with what each one covers. */
export const PRESET_WORDS: Record<string, { name: string; about: string }> = {
  export_open: { name: 'Sell abroad, open', about: 'The company accepts the risk of selling to buyers in these countries on its own responsibility.' },
  personal_import: { name: 'Buyer imports for own use', about: 'The buyer is the importer and brings the goods in for personal use.' },
  b2b_importer: { name: 'Business importer', about: 'The buyer is a business that holds its own import papers.' },
};
export const presetName = (p: string | null | undefined): string => PRESET_WORDS[String(p)]?.name ?? statusWords(p);

/** The platform's reading of a paper, in plain words, with the chip colour. */
export const RISK_STATE_WORDS: Record<string, { text: string; tone: 'green' | 'amber' | 'red' | 'neutral' }> = {
  awaiting_confirmation: { text: 'Waiting for a second person to confirm', tone: 'amber' },
  active: { text: 'In force', tone: 'green' },
  past_review: { text: 'Review date has passed', tone: 'red' },
  not_yet_signed: { text: 'Signing date is still ahead', tone: 'amber' },
  withdrawn: { text: 'Withdrawn', tone: 'neutral' },
  superseded: { text: 'Replaced by a newer paper', tone: 'neutral' },
};
export const riskStateWords = (s: string | null | undefined) => RISK_STATE_WORDS[String(s)] ?? { text: statusWords(s), tone: 'neutral' as const };

/** What a history line says. */
export const RISK_EVENT_WORDS: Record<string, string> = {
  confirmed: 'Confirmed',
  renewed: 'Review date moved',
  withdrawn: 'Withdrawn',
  superseded: 'Replaced by a newer paper',
};

/** The first characters of a document's fingerprint, enough to compare by eye. */
export const shortFingerprint = (sha: string | null | undefined): string => (sha ? `${sha.slice(0, 10)}` : '');

/** The calendar day `n` days after a `YYYY-MM-DD` day. Empty when the input is not a date. */
export function addDays(iso: string | null | undefined, n: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso ?? ''));
  if (!m) return '';
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + n)).toISOString().slice(0, 10);
}
/** The longest a review day may be from the signing day (new paper) or from today (renewal), the server's own cap. */
export const REVIEW_MAX_DAYS = 365;

/** Country codes typed or pasted (comma, space, semicolon or line separated): upper case, no duplicates, in order. */
export function parseCodes(text: string): string[] {
  return Array.from(new Set(text.split(/[\s,;]+/).map((c) => c.trim().toUpperCase()).filter(Boolean)));
}
