/**
 * The organisation scope of this session (INTL-ADMIN-1), the one hook the admin's SHELL reads (the header's scope
 * switcher and the sidebar entry), so it imports nothing a page does not need: the dashboards' own hooks are
 * `useOrganisation.ts`. Kept apart because the shell is in the first chunk every page loads; with the dashboards'
 * hooks in the same file that chunk grew from 1.05 MB to 2.43 MB (the period control and the ERP kit came along).
 *
 *   loading  the one read (`orgStoresOnce`) has not answered yet
 *   failed   any refusal: 401, 403 (not organisation staff, no reach, a missing permission), the host's 404 "No such
 *            route" (switch off), a fault. A dashboard tells "not switched on yet" (`isNotServed` in lib/v2/erp.ts)
 *            from the rest (shown with its code); the shell shows nothing at all, and nothing here raises a toast,
 *            ends the session or redirects (the call goes through `v2http`, which acts only on a store's staff
 *            refusal, not through the legacy instance's error handler)
 *   on       the stores this session reaches, and `current`: this admin's own store when it is one of them
 *
 * Every user of the hook shares one answer: a dashboard's Try again (`retryOrgStores`) re-asks for all of them.
 */
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import {
  orgStoresOnce, orgStoresSettled, retryOrgStores, subscribeOrgStores, type OrgStore, type OrgStores,
} from '@/lib/v2/org';
import { tenantNow } from '@/lib/v2/tenant';

export type OrgScope =
  | { kind: 'loading' }
  | { kind: 'failed'; error: unknown }
  | { kind: 'on'; data: OrgStores; current: OrgStore | null };

function scopeOf(settled: { data: OrgStores } | { error: unknown } | null): OrgScope {
  if (!settled) return { kind: 'loading' };
  if ('data' in settled) {
    const slug = tenantNow()?.slug;
    return { kind: 'on', data: settled.data, current: settled.data.stores.find((s) => !!slug && s.slug === slug) ?? null };
  }
  return { kind: 'failed', error: settled.error };
}

/** The organisation scope of this session, and `retry` (asks the server again, for every screen). */
export function useOrgScope(): OrgScope & { retry: () => void } {
  // The same snapshot for a server render (scripts/nav-proof.mjs renders the sidebar): there it is loading.
  const settled = useSyncExternalStore(subscribeOrgStores, orgStoresSettled, orgStoresSettled);
  // The first user asks; later ones share the answer (a refusal is handled by `orgStoresOnce` itself).
  useEffect(() => { orgStoresOnce().catch(() => undefined); }, []);
  return useMemo(() => ({ ...scopeOf(settled), retry: retryOrgStores }), [settled]);
}
