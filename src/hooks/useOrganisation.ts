/**
 * The hooks the organisation and store dashboards share (INTL-ADMIN-1): the period, the organisation reads, a
 * store's name by its id, and where a store's orders open. The scope itself (which stores, switched on or not) is
 * `useOrgScope.ts`, the one hook the admin's shell reads.
 */
import { useCallback, useMemo } from 'react';
import { daysBetween } from '@/components/dashboard/periods';
import { usePeriodFilter } from '@/hooks/usePeriodFilter';
import { useLoad } from '@/pages/panels/erp/shared';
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
  const unread: UnreadStore[] = useMemo(
    () => mergeUnread(analytics.data?.unread, ops.data?.unread, orders.data?.unread, products.data?.unread, customers.data?.unread),
    [analytics.data, ops.data, orders.data, products.data, customers.data],
  );
  return { analytics, ops, orders, products, customers, unread };
}

export type OrgFigures = ReturnType<typeof useOrgFigures>;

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
