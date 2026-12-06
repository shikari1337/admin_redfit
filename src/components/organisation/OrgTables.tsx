/**
 * The tables and controls both dashboards show (INTL-ADMIN-1): the period control, the failures of each read, the
 * newest orders with their store, and one figure cell that says when its read is still out, failed or skipped the
 * store (never a zero that looks real).
 */
import React from 'react';
import { Link } from 'react-router-dom';
import { EmptyRow, StatusChip, TableShell, TBody, Td, Th, THead, Tr } from '@/components/erp';
import { PeriodPicker } from '@/components/dashboard/PeriodPicker';
import { Loading, type Loaded } from '@/pages/panels/erp/shared';
import { formatDateTime } from '@/utils/date';
import { isNotServed } from '@/lib/v2/erp';
import { opensHere, type OrgFigures, type useOrgPeriod } from '@/hooks/useOrganisation';
import type { OrgOrders, OrgStore } from '@/lib/v2/org';
import { NotSwitchedOn, OrgFailure } from './OrgParts';
import { moneyText } from './orgWords';

/** The period control of a dashboard. */
export const PeriodControl: React.FC<{ period: ReturnType<typeof useOrgPeriod> }> = ({ period }) => (
  <PeriodPicker
    value={period.filter.period}
    range={period.filter.range}
    custom={period.filter.custom}
    rangeOf={period.filter.rangeOf}
    onChange={(key, c) => period.filter.setPeriod(key, c)}
  />
);

/** One line per read that failed, in the order the page shows them; a read that is not switched on says so once. */
export const ReadFailures: React.FC<{ figures: OrgFigures }> = ({ figures }) => {
  const reads: Array<[string, Loaded<unknown>]> = [
    ['Sales', figures.analytics],
    ['Open work', figures.ops],
    ['Newest orders', figures.orders],
    ['Catalogue', figures.products],
    ['Buyers', figures.customers],
  ];
  const failed = reads.filter(([, r]) => !!r.error);
  if (failed.length === 0) return null;
  const off = failed.filter(([, r]) => isNotServed(r.error));
  return (
    <div className="space-y-2">
      {off.length > 0 && <NotSwitchedOn what={off.map(([w]) => w).join(', ')} />}
      {failed.filter(([, r]) => !isNotServed(r.error)).map(([what, r]) => (
        <OrgFailure key={what} error={r.error} what={what} onRetry={() => void r.reload()} />
      ))}
    </div>
  );
};

/**
 * A figure of one store from one read: "Reading" while it is out, nothing when the read failed (its failure is shown
 * above), "Not read" when the read answered without this store (it is in the unread notice).
 */
export function figure<T extends { store_id: string }>(
  read: Loaded<{ stores: T[] }>,
  storeId: string,
  show: (row: T) => React.ReactNode,
): React.ReactNode {
  if (read.loading) return <span className="text-gray-400">Reading</span>;
  if (!read.data) return '';
  const row = read.data.stores.find((r) => r.store_id === storeId);
  return row ? show(row) : <span className="text-gray-400">Not read</span>;
}

/** The newest orders, with the store each belongs to; a number opens the order when its store's orders live here. */
export const OrdersTable: React.FC<{
  orders: Loaded<OrgOrders>;
  scope: { stores: readonly OrgStore[]; current: OrgStore | null };
  nameOf: (storeId: string, slug?: string) => string;
  showStore: boolean;
}> = ({ orders, scope, nameOf, showStore }) => {
  if (orders.loading) return <Loading label="Reading the newest orders" />;
  if (orders.error) return null;
  const rows = orders.data?.orders ?? [];
  const cols = showStore ? 6 : 5;
  return (
    <TableShell>
      <table className="w-full text-sm">
        <THead>
          <Th>Order</Th>
          {showStore && <Th>Store</Th>}
          <Th>Status</Th>
          <Th>Payment</Th>
          <Th num>Total</Th>
          <Th>Placed</Th>
        </THead>
        <TBody>
          {rows.length === 0 && <EmptyRow colSpan={cols}>No orders yet.</EmptyRow>}
          {rows.map((o) => {
            const store = scope.stores.find((s) => s.store_id === o.store_id);
            return (
              <Tr key={`${o.store_id}:${o.order_id}`}>
                <Td className="font-medium">
                  {opensHere(store, scope)
                    ? <Link to={`/orders/${encodeURIComponent(o.order_id)}`} className="text-gray-900 hover:underline">{o.number}</Link>
                    : o.number}
                </Td>
                {showStore && <Td muted>{nameOf(o.store_id, o.store)}</Td>}
                <Td><StatusChip status={o.status} /></Td>
                <Td><StatusChip status={o.payment_status} /></Td>
                <Td num>{moneyText(o.total)}</Td>
                <Td muted className="whitespace-nowrap">{formatDateTime(o.created_at)}</Td>
              </Tr>
            );
          })}
        </TBody>
      </table>
    </TableShell>
  );
};
