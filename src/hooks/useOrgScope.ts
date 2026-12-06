/**
 * The organisation scope of this session (INTL-ADMIN-1), the one hook the admin's SHELL reads (the header's scope
 * switcher and the sidebar entry), so it imports nothing a page does not need: the dashboards' own hooks are
 * `useOrganisation.ts`. Kept apart because the shell is in the first chunk every page loads; with the dashboards'
 * hooks in the same file that chunk grew from 1.05 MB to 2.43 MB (the period control and the ERP kit came along).
 *
 *   loading  the one read (`orgStoresOnce`) has not answered yet
 *   failed   any refusal; a dashboard tells "not switched on yet" (the host's 404 "No such route", `isNotServed` in
 *            lib/v2/erp.ts) from the rest (not organisation staff, a missing permission, a fault: shown with its code)
 *   on       the stores this session reaches, and `current`: this admin's own store when it is one of them
 *
 * Unless it is `on`, the switcher and the sidebar entry render nothing.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { forgetOrgStores, orgStoresOnce, orgStoresSettled, type OrgStore, type OrgStores } from '@/lib/v2/org';
import { tenantNow } from '@/lib/v2/tenant';

export type OrgScope =
  | { kind: 'loading' }
  | { kind: 'failed'; error: unknown }
  | { kind: 'on'; data: OrgStores; current: OrgStore | null };

function scopeOf(settled: { data: OrgStores } | { error: unknown }): OrgScope {
  if ('data' in settled) {
    const slug = tenantNow()?.slug;
    return { kind: 'on', data: settled.data, current: settled.data.stores.find((s) => !!slug && s.slug === slug) ?? null };
  }
  return { kind: 'failed', error: settled.error };
}

/** The organisation scope of this session, and `retry` (asks the server again). */
export function useOrgScope(): OrgScope & { retry: () => void } {
  const [state, setState] = useState<OrgScope>(() => {
    const settled = orgStoresSettled();
    return settled ? scopeOf(settled) : { kind: 'loading' };
  });
  const [round, setRound] = useState(0);
  useEffect(() => {
    let live = true;
    orgStoresOnce().then(
      (data) => { if (live) setState(scopeOf({ data })); },
      (error: unknown) => { if (live) setState(scopeOf({ error })); },
    );
    return () => { live = false; };
  }, [round]);
  const retry = useCallback(() => {
    forgetOrgStores();
    setState({ kind: 'loading' });
    setRound((n) => n + 1);
  }, []);
  return useMemo(() => ({ ...state, retry }), [state, retry]);
}
