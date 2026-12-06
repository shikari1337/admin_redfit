/**
 * The hooks the organisation and store dashboards share (INTL-ADMIN-1): the period, the organisation reads, a
 * store's name by its id, and where a store's orders open. The scope itself (which stores, switched on or not) is
 * `useOrgScope.ts`, the one hook the admin's shell reads.
 */
import { useCallback, useMemo } from 'react';
import { daysBetween } from '@/components/dashboard/periods';
import { usePeriodFilter } from '@/hooks/usePeriodFilter';
import { useLoad } from '@/pages/panels/erp/shared';
import { effectivePermissionsFor, hasPermIn } from '@/lib/rbac';
import { SALES_DAYS_MAX, mergeUnread, orgApi, type OrgStore, type UnreadStore } from '@/lib/v2/org';

/**
 * The dashboards' period: the admin's period control (`usePeriodFilter`, kept in the address), opening on This month.
 * The organisation sales read takes two days at most 366 days apart; any other choice (All time, a longer custom
 * range) says so instead of asking.
 */
export function useOrgPeriod() {
  const filter = usePeriodFilter({ defaultPeriod: 'month' });
  const { from, to } = filter;
  const days = from && to ? daysBetween(from, to) + 1 : 0;
  const ok = days >= 1 && days <= SALES_DAYS_MAX;
  const why = ok
    ? null
    : days > SALES_DAYS_MAX
      ? `Pick a period of at most ${SALES_DAYS_MAX} days (this one has ${days}).`
      : `Pick a period of at most ${SALES_DAYS_MAX} days: the organisation's figures are read for a period, not for all time.`;
  return { filter, from, to, ok, why };
}

/**
 * The reads both dashboards show, for every reached store or one (`storeId`): sales over the period, open work now,
 * the newest orders, catalogue and buyers, and every store any of them could not read.
 */
export function useOrgFigures(storeId: string | undefined, period: { from: string; to: string; ok: boolean }, enabled: boolean) {
  const { from, to, ok } = period;
  const analytics = useLoad(() => orgApi.analytics(from, to, storeId), [from, to, storeId], enabled && ok);
  const ops = useLoad(() => orgApi.ops(storeId), [storeId], enabled);
  const orders = useLoad(() => orgApi.orders(storeId, 20), [storeId], enabled);
  const products = useLoad(() => orgApi.products(storeId), [storeId], enabled);
  const customers = useLoad(() => orgApi.customers(storeId), [storeId], enabled);
  // A period the sales read does not take leaves its last answer behind (`useLoad` keeps data when disabled): its
  // unread stores are not this page's any more (review 1 N4).
  const unread: UnreadStore[] = useMemo(
    () => mergeUnread(ok ? analytics.data?.unread : undefined, ops.data?.unread, orders.data?.unread, products.data?.unread, customers.data?.unread),
    [ok, analytics.data, ops.data, orders.data, products.data, customers.data],
  );
  return { analytics, ops, orders, products, customers, unread };
}

export type OrgFigures = ReturnType<typeof useOrgFigures>;

/**
 * The organisation whose stores these are, and what this person may change there (review 1 N8; lane B's writes):
 * the person's own membership (`/identity/me`), read once per dashboard. `name` falls back to the slug.
 * `canManage`: the session reaches every store (`reach` of `/org/stores`) and the membership grants `settings.manage`,
 * by the admin's one permission rule (`effectivePermissionsFor`, `hasPermIn`: implied reads, the wildcard). The
 * server stays the authority; this only decides whether a form is offered. `manageWhy` says why it is not.
 */
export function useOrgMembership(scope: { org_id: string; reach: string }) {
  const membership = useLoad(() => orgApi.membership(scope.org_id), [scope.org_id]);
  const m = membership.data;
  const name = m?.name || m?.slug || null;
  const perms = useMemo(() => effectivePermissionsFor('', m?.permissions ?? []), [m]);
  const everyStore = scope.reach === 'organisation';
  const granted = hasPermIn(perms, 'settings.manage');
  const canManage = everyStore && granted;
  const manageWhy = canManage
    ? null
    : !everyStore
      ? 'Domains are set by the organisation\'s staff who reach every store.'
      : membership.loading
        ? null
        : m
          ? 'Changing domains needs the settings.manage permission in your organisation membership.'
          : 'Your organisation membership could not be read, so changing domains is not offered here.';
  return { membership, name, canManage, manageWhy };
}

/** A store's name by its id, else the slug the answer named, else the id. */
export function useStoreNames(stores: readonly OrgStore[]): (storeId: string, slug?: string) => string {
  const byId = useMemo(() => new Map(stores.map((s) => [s.store_id, s.name || s.slug])), [stores]);
  return useCallback((storeId: string, slug?: string) => byId.get(storeId) ?? (slug || storeId), [byId]);
}

/**
 * The one home store of the organisation (form `operating`), when there is exactly one: a country store sells from
 * it, and its orders, stock and dispatch are worked in its admin. Null when there are none or several.
 */
export function homeStoreOf(stores: readonly OrgStore[]): OrgStore | null {
  const homes = stores.filter((s) => s.form === 'operating');
  return homes.length === 1 ? homes[0] : null;
}

/**
 * Whether a store's orders open in THIS admin's order pages: the store is this admin's own, or it is a country store
 * and this admin's store is the organisation's one home store (country orders live in the home store's books).
 */
export function opensHere(store: OrgStore | undefined, scope: { stores: readonly OrgStore[]; current: OrgStore | null }): boolean {
  if (!store || !scope.current) return false;
  if (store.store_id === scope.current.store_id) return true;
  const home = homeStoreOf(scope.stores);
  return store.form === 'shopfront' && !!home && home.store_id === scope.current.store_id;
}
