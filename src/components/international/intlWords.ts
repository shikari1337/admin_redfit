/**
 * Plain words and small sums of the International screens (INTL-ADMIN-CHK-1). Dates go through the admin's one date
 * module (`utils/date.ts`) and money through `formatMoney` (lib/v2/money.ts: the amount's own currency, that
 * currency's own digits); nothing here lists a country, a currency or a rate.
 */
import { formatMoney } from '@/lib/v2/money';
import { moneyOf, moneyOfPair } from '@/lib/v2/intlCheckout';
import { todayIso, toDate } from '@/utils/date';

/** An amount in its own currency; "Not given" when the pair is not there. */
export const amountText = (minor: number | null | undefined, currency: string | null | undefined): string => {
  const m = moneyOfPair(minor, currency);
  return m ? formatMoney(m) : 'Not given';
};
export const paymentAmount = (minor: number, currency: string): string => formatMoney(moneyOf(minor, currency));

const HOUR = 3_600_000;

/** When an authorisation lapses: its time plus the country store's capture window (hours), or null when either is unknown. */
export function lapsesAt(authorisedAt: string | null, windowHours: number | null | undefined): Date | null {
  const at = toDate(authorisedAt);
  if (!at || typeof windowHours !== 'number') return null;
  return new Date(at.getTime() + windowHours * HOUR);
}

/** How long is left before `at`, from `now`: "2 days 4 hours", "35 minutes", or "Lapsed". */
export function timeLeftText(at: Date, now: number): { text: string; lapsed: boolean; soon: boolean } {
  const ms = at.getTime() - now;
  if (ms <= 0) return { text: 'Lapsed', lapsed: true, soon: false };
  const minutes = Math.floor(ms / 60_000);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  const mins = minutes % 60;
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const text = days > 0 ? `${plural(days, 'day')} ${plural(hours, 'hour')}`
    : hours > 0 ? `${plural(hours, 'hour')} ${plural(mins, 'minute')}` : plural(mins, 'minute');
  return { text, lapsed: false, soon: ms < 12 * HOUR };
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
