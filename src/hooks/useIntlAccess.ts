/**
 * Who sees the "International" entry and which of its tabs (INTL-ADMIN-CHK-1, lane A-CHK-1 design D1). The entry is
 * shown only when this admin's own store is a home store with at least one country store under it (the same fact the
 * header's scope switcher reads, `useOrgScope`) and the person holds a permission one of the tabs needs. Each tab is
 * shown by its own gate, which is the permission of the route that fills it (the inventory
 * `.runs/INTL-2/A-CHK-1-routes.md`); the server stays the authority. Light imports: the sidebar loads this on every
 * page.
 */
import { useMemo } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useOrgScope } from '@/hooks/useOrgScope';
import type { OrgStore } from '@/lib/v2/org';

export type IntlTabKey = 'orders' | 'stock' | 'prices' | 'payments' | 'returns' | 'legal';

/** The tabs a home store sees before its first country store exists (the signed papers come first). */
const BEFORE_COUNTRY_STORES: readonly IntlTabKey[] = ['legal'];

/** The tabs in their order, with the permissions of which ANY ONE shows the tab. */
export const INTL_TABS: ReadonlyArray<{ key: IntlTabKey; label: string; perms: readonly string[] }> = [
  { key: 'orders', label: 'Orders to check', perms: ['orders.read'] },
  { key: 'stock', label: 'Export stock', perms: ['products.read'] },
  { key: 'prices', label: 'Prices', perms: ['products.read', 'accounting.post'] },
  { key: 'payments', label: 'Payments', perms: ['orders.read', 'settings.manage'] },
  { key: 'returns', label: 'Returns policy', perms: ['settings.read'] },
  { key: 'legal', label: 'Legal basis', perms: ['settings.manage'] },
];

export interface IntlAccess {
  /** Whether the organisation read has answered (the entry is hidden until it has). */
  ready: boolean;
  /** This admin's own store when it is a home store, else null. */
  home: OrgStore | null;
  /** The country stores of the organisation this session reaches. */
  countryStores: OrgStore[];
  tabs: ReadonlyArray<{ key: IntlTabKey; label: string }>;
  /** The entry shows: a home store with one tab this person may open (all tabs with a country store, else the legal basis). */
  show: boolean;
}

export function useIntlAccess(): IntlAccess {
  const scope = useOrgScope();
  const { hasPerm } = useAuth();
  return useMemo(() => {
    if (scope.kind !== 'on') return { ready: false, home: null, countryStores: [], tabs: [], show: false };
    const home = scope.current && scope.current.form === 'operating' ? scope.current : null;
    const countryStores = scope.data.stores.filter((s) => s.form === 'shopfront');
    const tabs = INTL_TABS
      .filter((t) => countryStores.length > 0 || BEFORE_COUNTRY_STORES.includes(t.key))
      .filter((t) => t.perms.some((p) => hasPerm(p)))
      .map(({ key, label }) => ({ key, label }));
    return { ready: true, home, countryStores, tabs, show: !!home && tabs.length > 0 };
  }, [scope, hasPerm]);
}
