/**
 * The country orders waiting for a check, a page at a time (`GET /country-checkout/orders?screening=pending`,
 * B-CHK-2 contract R1, orders.read). Reads only while `enabled` (the tab is shown), never on a timer. `notServed` is
 * true while the route answers the host's 404 (not live yet): the screen then says so and shows nothing derived.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { intlApi, type ScreenedPayment } from '@/lib/v2/intlCheckout';
import { listMeta } from '@/lib/v2/http';
import { isNotServed } from '@/lib/v2/erp';

const PAGE = 50;

export function useScreenedOrders(enabled: boolean) {
  const [rows, setRows] = useState<ScreenedPayment[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<unknown>(null);
  const seq = useRef(0);

  const load = useCallback(async (offset: number) => {
    const mine = ++seq.current;
    setLoading(true);
    setError(null);
    try {
      const page = await intlApi.screenedOrders({ screening: 'pending', limit: PAGE, offset });
      if (mine !== seq.current) return;
      setRows((old) => (offset ? [...old, ...page] : [...page]));
      setTotal(listMeta(page).total ?? page.length + offset);
    } catch (e) {
      if (mine === seq.current) { setError(e); if (!offset) setRows([]); }
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (enabled) void load(0);
    return () => { seq.current += 1; };
  }, [load, enabled]);

  return {
    rows, loading, error, notServed: !!error && isNotServed(error),
    hasMore: rows.length < total,
    reload: () => load(0),
    more: () => { void load(rows.length); },
  };
}
