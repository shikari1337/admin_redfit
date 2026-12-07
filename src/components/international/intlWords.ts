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
