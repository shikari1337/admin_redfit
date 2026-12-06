/**
 * ORGANISATION: one dashboard over every store of the organisation (INTL-ADMIN-1, program INTL-LAUNCH; owner 6 Dec
 * 2026: "single dashboard to manage organisaition devel dashbaorrd, store level dashbaord connected to wms (org
 * level)").
 *
 *   Stores          each store this session reaches: form (home or country), country, currency, status, its live
 *                   addresses (`hosts`, lane B; "Domain: set by Growcord" on a server without them), catalogue, buyers
 *   Figures         per store and in total over the period: orders, paid, cancelled, gross, paid amount (in the
 *                   currency the answer gives), and the open work now: awaiting dispatch and its oldest age
 *   Newest orders   across the stores, each with its store
 *   Warehouses      one section (OrgWarehouses.tsx): stock by warehouse and the floor by store from the WMS overview,
 *                   else each country store's serving warehouse; and WMS
 *
 * Every read is the organisation's (`lib/v2/org.ts`); a store a read could not read is listed, never hidden. With
 * the server's switch off the page says "Not switched on yet".
 */
import React, { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { Building2 } from 'lucide-react';
import {
  Chip, Page, PageHeader, SectionCard, StatCard, StatGrid, StatusChip, TableShell, TBody, Td, Th, THead, Tr,
} from '@/components/erp';
import { Loading, Notice } from '@/pages/panels/erp/shared';
import { rangeLabel } from '@/components/dashboard/periods';
import { fmtNumber } from '@/lib/money';
import { moneyTotals, type OrgStore } from '@/lib/v2/org';
import { useOrgFigures, useOrgPeriod, useStoreNames, type OrgFigures } from '@/hooks/useOrganisation';
import { useOrgScope } from '@/hooks/useOrgScope';
import { FormChip, OrgNameText, ReadFailure, StoreHostsLine, UnreadNotice } from '@/components/organisation/OrgParts';
import { countryName, moneyListText, moneyText, waitText } from '@/components/organisation/orgWords';
import { OrdersTable, PeriodControl, ReadFailures, figure } from '@/components/organisation/OrgTables';
import { WarehousesSection } from '@/components/organisation/OrgWarehouses';
import { orgStorePath } from '@/components/organisation/ScopeSwitcher';

const TITLE = 'Organisation';
const ABOUT = 'Every store of the organisation in one place: figures, orders, buyers, catalogue and the warehouses that ship them.';

/** The totals over every store that answered (counts summed; money one total per currency). */
function useTotals(f: OrgFigures) {
  return useMemo(() => {
    const sales = f.analytics.data?.stores ?? [];
    return {
      orders: f.analytics.data?.orders ?? null,
      paidOrders: sales.reduce((n, s) => n + s.paid_orders, 0),
      cancelled: sales.reduce((n, s) => n + s.cancelled_orders, 0),
      gross: moneyTotals(sales.map((s) => s.gross)),
      paid: moneyTotals(sales.map((s) => s.paid)),
      oldest: (f.ops.data?.stores ?? []).reduce<number | null>(
        (m, s) => (s.oldest_awaiting_hours === null ? m : m === null ? s.oldest_awaiting_hours : Math.max(m, s.oldest_awaiting_hours)), null,
      ),
    };
  }, [f.analytics.data, f.ops.data]);
}

const StoresTable: React.FC<{ stores: readonly OrgStore[]; current: OrgStore | null; f: OrgFigures }> = ({ stores, current, f }) => (
  <TableShell>
    <table className="w-full text-sm">
      <THead>
        <Th>Store</Th><Th>Form</Th><Th>Country</Th><Th>Currency</Th><Th>Status</Th><Th>Domain</Th>
        <Th num>Products</Th><Th num>Listed packs</Th><Th num>Buyers</Th><Th num>Buyers, 30 days</Th>
      </THead>
      <TBody>
        {stores.map((s) => (
          <Tr key={s.store_id}>
            <Td>
              <Link to={orgStorePath(s.store_id)} className="font-medium text-gray-900 hover:underline">{s.name}</Link>
              {current?.store_id === s.store_id && <Chip className="ml-2">This admin</Chip>}
              {!s.openable && <div className="text-xs text-amber-700">Listed, not read: its registry facts do not open</div>}
            </Td>
            <Td><FormChip form={s.form} /></Td>
            <Td muted>{countryName(s.country)}</Td>
            <Td muted>{s.currency ?? 'Not set'}</Td>
            <Td><StatusChip status={s.status} /></Td>
            <Td><StoreHostsLine store={s} /></Td>
            <Td num>{figure(f.products, s.store_id, (r) => `${fmtNumber(r.products_active)} of ${fmtNumber(r.products)}`)}</Td>
            <Td num>{figure(f.products, s.store_id, (r) => (r.listed_packs === null || r.listed_packs === undefined ? <span className="text-gray-400">Not counted</span> : fmtNumber(r.listed_packs)))}</Td>
            <Td num>{figure(f.customers, s.store_id, (r) => fmtNumber(r.buyers))}</Td>
            <Td num>{figure(f.customers, s.store_id, (r) => fmtNumber(r.buyers_30d))}</Td>
          </Tr>
        ))}
      </TBody>
    </table>
  </TableShell>
);

const FiguresTable: React.FC<{ stores: readonly OrgStore[]; f: OrgFigures; totals: ReturnType<typeof useTotals>; ok: boolean }> = ({ stores, f, totals, ok }) => (
  <TableShell>
    <table className="w-full text-sm">
      <THead>
        <Th>Store</Th><Th num>Orders</Th><Th num>Paid orders</Th><Th num>Cancelled</Th><Th num>Gross</Th><Th num>Paid</Th>
        <Th num>Awaiting dispatch</Th><Th num>Oldest waiting</Th>
      </THead>
      <TBody>
        {stores.map((s) => (
          <Tr key={s.store_id}>
            <Td><Link to={orgStorePath(s.store_id)} className="font-medium text-gray-900 hover:underline">{s.name}</Link></Td>
            <Td num>{ok ? figure(f.analytics, s.store_id, (r) => fmtNumber(r.orders)) : ''}</Td>
            <Td num>{ok ? figure(f.analytics, s.store_id, (r) => fmtNumber(r.paid_orders)) : ''}</Td>
            <Td num>{ok ? figure(f.analytics, s.store_id, (r) => fmtNumber(r.cancelled_orders)) : ''}</Td>
            <Td num>{ok ? figure(f.analytics, s.store_id, (r) => moneyText(r.gross)) : ''}</Td>
            <Td num>{ok ? figure(f.analytics, s.store_id, (r) => moneyText(r.paid)) : ''}</Td>
            <Td num>{figure(f.ops, s.store_id, (r) => fmtNumber(r.awaiting_dispatch))}</Td>
            <Td num>{figure(f.ops, s.store_id, (r) => waitText(r.oldest_awaiting_hours))}</Td>
          </Tr>
        ))}
        <tr className="border-t-2 border-gray-200 bg-gray-50 font-semibold">
          <td className="px-4 py-2.5 text-gray-900">All stores</td>
          <td className="px-4 py-2.5 text-right tabular-nums">{ok && f.analytics.data ? fmtNumber(totals.orders) : ''}</td>
          <td className="px-4 py-2.5 text-right tabular-nums">{ok && f.analytics.data ? fmtNumber(totals.paidOrders) : ''}</td>
          <td className="px-4 py-2.5 text-right tabular-nums">{ok && f.analytics.data ? fmtNumber(totals.cancelled) : ''}</td>
          <td className="px-4 py-2.5 text-right tabular-nums">{ok && f.analytics.data ? moneyListText(totals.gross) : ''}</td>
          <td className="px-4 py-2.5 text-right tabular-nums">{ok && f.analytics.data ? moneyListText(totals.paid) : ''}</td>
          <td className="px-4 py-2.5 text-right tabular-nums">{f.ops.data ? fmtNumber(f.ops.data.awaiting_dispatch) : ''}</td>
          <td className="px-4 py-2.5 text-right tabular-nums">{f.ops.data ? waitText(totals.oldest) : ''}</td>
        </tr>
      </TBody>
    </table>
  </TableShell>
);

const OrganisationBody: React.FC<{ stores: OrgStore[]; current: OrgStore | null }> = ({ stores, current }) => {
  const period = useOrgPeriod();
  const f = useOrgFigures(undefined, period, true);
  const totals = useTotals(f);
  const nameOf = useStoreNames(stores);
  const span = rangeLabel(period.filter.range);
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <PeriodControl period={period} />
        {period.why && <span className="text-sm text-amber-700">{period.why}</span>}
      </div>
      <UnreadNotice unread={f.unread} nameOf={nameOf} />
      <ReadFailures figures={f} />

      <StatGrid cols={3}>
        <StatCard label="Orders" value={period.ok && f.analytics.data ? fmtNumber(totals.orders) : ''} sub={period.ok ? span : period.why} />
        <StatCard label="Paid orders" value={period.ok && f.analytics.data ? fmtNumber(totals.paidOrders) : ''} sub={period.ok && f.analytics.data ? `${fmtNumber(totals.cancelled)} cancelled` : undefined} />
        <StatCard label="Gross" value={period.ok && f.analytics.data ? moneyListText(totals.gross) : ''} sub={period.ok && f.analytics.data ? `${moneyListText(totals.paid)} paid` : undefined} />
        <StatCard label="Awaiting dispatch" tone={f.ops.data && f.ops.data.awaiting_dispatch > 0 ? 'warn' : 'default'} value={f.ops.data ? fmtNumber(f.ops.data.awaiting_dispatch) : ''} sub={f.ops.data ? `Oldest: ${waitText(totals.oldest)}` : undefined} />
        <StatCard label="On hold" value={f.ops.data ? fmtNumber(f.ops.data.on_hold) : ''} sub={f.ops.data ? `${fmtNumber(f.ops.data.cancellation_requests)} cancellation and ${fmtNumber(f.ops.data.return_requests)} return requests` : undefined} />
        <StatCard label="Stores" value={fmtNumber(stores.length)} sub={`${fmtNumber(stores.filter((s) => s.form === 'shopfront').length)} country stores`} />
      </StatGrid>

      <SectionCard title="Stores" description="Each store of the organisation this session reaches. Open one for its own dashboard." flush>
        <StoresTable stores={stores} current={current} f={f} />
      </SectionCard>

      <SectionCard title="Figures per store" description={period.ok ? `Orders and money for ${span}; open work as of now.` : 'Open work as of now. Pick a period for the orders and money.'} flush>
        <FiguresTable stores={stores} f={f} totals={totals} ok={period.ok} />
      </SectionCard>

      <SectionCard title="Newest orders" description="The latest orders across every store, newest first." flush>
        <OrdersTable orders={f.orders} scope={{ stores, current }} nameOf={nameOf} showStore />
      </SectionCard>

      <WarehousesSection stores={stores} current={current} />
    </>
  );
};

const OrganisationDashboard: React.FC = () => {
  const scope = useOrgScope();
  return (
    <Page>
      <PageHeader icon={Building2} title={<>{TITLE}{scope.kind === 'on' && <OrgNameText org={scope.data} before=": " />}</>} description={ABOUT} />
      {scope.kind === 'loading' && <Loading label="Reading the organisation's stores" />}
      {scope.kind === 'failed' && <ReadFailure error={scope.error} what="The organisation dashboard" onRetry={scope.retry} />}
      {scope.kind === 'on' && (
        scope.data.stores.length === 0
          ? <Notice tone="info">This session reaches no store of the organisation yet.</Notice>
          : <OrganisationBody stores={scope.data.stores} current={scope.current} />
      )}
    </Page>
  );
};

export default OrganisationDashboard;
