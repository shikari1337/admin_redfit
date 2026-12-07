/**
 * The country payments of this store's account, newest first, a page at a time (`GET /store/country-payments`,
 * payments country.rs:504). One reader for the Orders to check tab (status `authorised`) and the Payments tab. It
 * asks only while `enabled` (the tab is shown) and never on a timer.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { intlApi, type CountryPayment } from '@/lib/v2/intlCheckout';

const PAGE = 100;

export function useCountryPayments(status: string | undefined, enabled: boolean) {
  const [rows, setRows] = useState<CountryPayment[]>([]);
  const [next, setNext] = useState<number | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<unknown>(null);
  const seq = useRef(0);

  const load = useCallback(async (before?: number) => {
    const mine = ++seq.current;
    setLoading(true);
    setError(null);
    try {
      const page = await intlApi.countryPayments({ ...(status ? { status } : {}), limit: PAGE, ...(before ? { before_ms: before } : {}) });
      if (mine !== seq.current) return;
      setRows((old) => (before ? [...old, ...page.payments] : page.payments));
      setNext(page.next_before_ms ?? null);
    } catch (e) {
      if (mine === seq.current) { setError(e); if (!before) setRows([]); }
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [status]);

  useEffect(() => {
    if (enabled) void load();
    return () => { seq.current += 1; };
  }, [load, enabled]);

  return {
    rows, loading, error, hasMore: next !== null,
    reload: () => load(),
    more: () => { if (next !== null) void load(next); },
  };
}
