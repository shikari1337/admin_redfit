/**
 * A STORE's dashboard inside the organisation (INTL-ADMIN-1), for a country store above all: the same organisation
 * reads narrowed to this store (sales over the period, open work, newest orders, catalogue, buyers, its own price
 * rows), its domains (every period; added and ended by the organisation, lane B), its serving warehouse in the home
 * store (WMS), the settings group International read only, and the way into the admin pages where its orders, stock
 * and dispatch are worked (the home store's). The header names the organisation (review 1 N8).
 *
 * Route `/organisation/stores/:storeId`. A store this session does not reach says so; nothing is guessed.
 */
import React from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Store } from 'lucide-react';
import { Btn, Page, PageHeader, SectionCard, StatCard, StatGrid } from '@/components/erp';
import { Loading, Notice, useLoad } from '@/pages/panels/erp/shared';
import { rangeLabel } from '@/components/dashboard/periods';
import { fmtNumber } from '@/lib/money';
import { mergeUnread, orgApi, type OrgStore, type OrgStores } from '@/lib/v2/org';
import { homeStoreOf, useOrgFigures, useOrgMembership, useOrgPeriod, useStoreNames } from '@/hooks/useOrganisation';
import { useOrgScope } from '@/hooks/useOrgScope';
import { OrgNameText, ReadFailure, StoreHostsLine, UnreadNotice } from '@/components/organisation/OrgParts';
import { countryName, formLabel, moneyText, waitText } from '@/components/organisation/orgWords';
import { OrdersTable, PeriodControl, ReadFailures } from '@/components/organisation/OrgTables';
import { ServingWarehouseCard } from '@/components/organisation/ServingWarehouses';
import { StoreDomains } from '@/components/organisation/StoreDomains';
import { IntlSettingsGroups } from '@/components/organisation/IntlSettingsGroups';
import { ORG_PATH } from '@/components/organisation/ScopeSwitcher';

const Fact: React.FC<{ k: string; children: React.ReactNode }> = ({ k, children }) => (
  <>
    <dt className="text-gray-500">{k}</dt>
    <dd className="text-gray-900">{children}</dd>
  </>
);

/** Where this store's work is done in the admin: its own pages, or its home store's. */
const WorkHere: React.FC<{ store: OrgStore; stores: readonly OrgStore[]; current: OrgStore | null }> = ({ store, stores, current }) => {
  if (current && store.store_id === current.store_id) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-gray-600">This admin is this store&apos;s own.</span>
        <Btn asChild size="sm"><Link to="/dashboard">Open this store&apos;s dashboard</Link></Btn>
      </div>
    );
  }
  const home = store.form === 'shopfront' ? homeStoreOf(stores) : null;
  if (home) {
    const here = current?.store_id === home.store_id;
    return (
      <div className="space-y-2">
        <p className="text-sm text-gray-600">
          This country store sells from {home.name}. Its orders, stock and dispatch are worked in {here ? 'this admin' : `${home.name}'s admin`}.
        </p>
        {here && (
          <div className="flex flex-wrap gap-2">
            <Btn asChild size="sm" variant="outline"><Link to="/orders">Orders</Link></Btn>
            <Btn asChild size="sm" variant="outline"><Link to="/dashboard">Home store dashboard</Link></Btn>
          </div>
        )}
      </div>
    );
  }
  return <p className="text-sm text-gray-600">This store&apos;s pages are worked in its own admin.</p>;
};

const StoreBody: React.FC<{ store: OrgStore; org: OrgStores; current: OrgStore | null }> = ({ store, org, current }) => {
  const stores = org.stores;
  const period = useOrgPeriod();
  const { canManage, manageWhy } = useOrgMembership(org);
  const f = useOrgFigures(store.store_id, period, true);
  const prices = useLoad(() => orgApi.prices(store.store_id), [store.store_id]);
  const registry = useLoad(orgApi.international, []);
  const nameOf = useStoreNames(stores);
  const sales = f.analytics.data?.stores.find((r) => r.store_id === store.store_id) ?? null;
  const ops = f.ops.data?.stores.find((r) => r.store_id === store.store_id) ?? null;
  const cat = f.products.data?.stores.find((r) => r.store_id === store.store_id) ?? null;
  const buyers = f.customers.data?.stores.find((r) => r.store_id === store.store_id) ?? null;
  const priceRow = prices.data?.stores.find((r) => r.store_id === store.store_id) ?? null;
  const unread = mergeUnread(f.unread, prices.data?.unread);
  const span = rangeLabel(period.filter.range);

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <PeriodControl period={period} />
        {period.why && <span className="text-sm text-amber-700">{period.why}</span>}
      </div>
      <UnreadNotice unread={unread} nameOf={nameOf} />
      <ReadFailures figures={f} />
      {prices.error ? <ReadFailure error={prices.error} what="Price rows" onRetry={() => void prices.reload()} /> : null}

      <SectionCard title="Store" description="What the organisation read says about this store.">
        <div className="grid gap-6 lg:grid-cols-2">
          <dl className="grid grid-cols-[9rem_1fr] gap-x-4 gap-y-2 text-sm">
            <Fact k="Form">{formLabel(store.form)}</Fact>
            <Fact k="Country">{countryName(store.country)}</Fact>
            <Fact k="Currency">{store.currency ?? 'Not set'}</Fact>
            <Fact k="Locale">{store.locale ?? 'Not set'}</Fact>
            <Fact k="Regulatory mode">{store.regulatory_mode ?? 'Not set'}</Fact>
            <Fact k="Status">{store.status}</Fact>
            <Fact k="Read">{store.openable ? 'Yes' : 'No: its registry facts do not open, so it is listed but never read'}</Fact>
            <Fact k="Live addresses"><StoreHostsLine store={store} /></Fact>
          </dl>
          <WorkHere store={store} stores={stores} current={current} />
        </div>
      </SectionCard>

      <StatGrid cols={4}>
        <StatCard label="Orders" value={period.ok && sales ? fmtNumber(sales.orders) : ''} sub={period.ok ? span : period.why} />
        <StatCard label="Paid orders" value={period.ok && sales ? fmtNumber(sales.paid_orders) : ''} sub={period.ok && sales ? `${fmtNumber(sales.cancelled_orders)} cancelled` : undefined} />
        <StatCard label="Gross" value={period.ok && sales ? moneyText(sales.gross) : ''} sub={period.ok && sales ? `${moneyText(sales.paid)} paid` : undefined} />
        <StatCard label="Awaiting dispatch" tone={ops && ops.awaiting_dispatch > 0 ? 'warn' : 'default'} value={ops ? fmtNumber(ops.awaiting_dispatch) : ''} sub={ops ? `Oldest: ${waitText(ops.oldest_awaiting_hours)}` : undefined} />
        <StatCard label="Products" value={cat ? fmtNumber(cat.products_active) : ''} sub={cat ? `active of ${fmtNumber(cat.products)}` : undefined} />
        <StatCard label="Listed packs" value={cat ? (cat.listed_packs === null || cat.listed_packs === undefined ? 'Not counted' : fmtNumber(cat.listed_packs)) : ''} sub={cat && cat.indexed_packs !== null && cat.indexed_packs !== undefined ? `${fmtNumber(cat.indexed_packs)} in search` : undefined} />
        <StatCard label="Buyers" value={buyers ? fmtNumber(buyers.buyers) : ''} sub={buyers ? `${fmtNumber(buyers.buyers_30d)} in the last 30 days` : undefined} />
        <StatCard
          label="Price rows"
          value={prices.loading ? '' : priceRow ? (priceRow.rows === null || priceRow.rows === undefined ? 'Catalogue prices' : fmtNumber(priceRow.rows)) : ''}
          sub={priceRow && priceRow.active_rows !== null && priceRow.active_rows !== undefined ? `${fmtNumber(priceRow.active_rows)} active${priceRow.currency ? `, in ${priceRow.currency}` : ''}` : undefined}
        />
      </StatGrid>

      <SectionCard title="Newest orders" description="This store's latest orders, newest first." flush>
        <OrdersTable orders={f.orders} scope={{ stores, current }} nameOf={nameOf} showStore={false} />
      </SectionCard>

      <StoreDomains store={store} canManage={canManage} manageWhy={manageWhy} />

      <ServingWarehouseCard store={store} current={current} />

      <IntlSettingsGroups registry={registry} store={store} />
    </>
  );
};

const OrgStoreDashboard: React.FC = () => {
  const { storeId = '' } = useParams<{ storeId: string }>();
  const scope = useOrgScope();
  const store = scope.kind === 'on' ? scope.data.stores.find((s) => s.store_id === storeId) ?? null : null;
  const back = <Btn asChild variant="outline" size="sm"><Link to={ORG_PATH}><ArrowLeft aria-hidden />All stores</Link></Btn>;
  return (
    <Page>
      <PageHeader
        icon={Store}
        title={store?.name ?? 'Store'}
        description={store && scope.kind === 'on'
          ? <>{[formLabel(store.form), store.country ? countryName(store.country) : '', store.currency ?? ''].filter(Boolean).join(', ')}<OrgNameText org={scope.data} before=". Organisation: " /></>
          : 'A store of the organisation.'}
        actions={back}
      />
      {scope.kind === 'loading' && <Loading label="Reading the organisation's stores" />}
      {scope.kind === 'failed' && <ReadFailure error={scope.error} what="Store dashboards" onRetry={scope.retry} />}
      {scope.kind === 'on' && !store && (
        <Notice tone="warn">This is not a store of the organisation that this session reaches.</Notice>
      )}
      {scope.kind === 'on' && store && <StoreBody key={store.store_id} store={store} org={scope.data} current={scope.current} />}
    </Page>
  );
};

export default OrgStoreDashboard;
