/**
 * Money of the International screens, shown in its own currency with the digits the backend's currency registry
 * serves (`minor_digits`, read by `useCurrencies`). Only while the registry has not answered, or has no digits for a
 * code, the amount is shown as the server sent it, in the smallest unit and in words ("12345 SGD, in the smallest
 * unit"), never as a decimal amount: the browser's own digits can differ from the ones money is stored in. This holds
 * in every confirm too, so a money action never shows a guessed amount.
 */
import { useCallback } from 'react';
import type { Money } from '@/lib/v2/money';
import { useCurrencies } from '@/lib/v2/reference';

export function useAmounts() {
  const currencies = useCurrencies();
  const money = useCallback((m: Money): string => {
    const code = String(m.currency || '').toUpperCase();
    const d = currencies.find((c) => c.code === code)?.digits;
    if (typeof d !== 'number') return `${Math.trunc(Number(m.minor))} ${code}, in the smallest unit`;
    let s = String(Math.trunc(Number(m.minor)));
    const neg = s.startsWith('-');
    if (neg) s = s.slice(1);
    s = s.padStart(d + 1, '0');
    const major = Number(`${neg ? '-' : ''}${s.slice(0, s.length - d)}${d ? `.${s.slice(s.length - d)}` : ''}`);
    try {
      return new Intl.NumberFormat('en-IN', { style: 'currency', currency: code, minimumFractionDigits: d, maximumFractionDigits: d }).format(major);
    } catch {
      return `${major.toFixed(d)} ${code}`;
    }
  }, [currencies]);
  /** An amount as `*_minor` beside its currency; "Not given" when either is missing. */
  const text = useCallback((minor: number | null | undefined, currency: string | null | undefined): string =>
    (typeof minor === 'number' && currency ? money({ minor, currency }) : 'Not given'), [money]);
  return { money, text };
}
