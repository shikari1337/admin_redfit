/**
 * The parcels of one row of the COD remittance page (lane COD-REM-2, owner 9 Dec 2026: "agains each cod show oder
 * containing cod and fees"): each parcel's order (a link to it), AWB, delivered day, COD, and what Growcord Ship charged
 * for it (shipping, COD fee, GST), what is kept out of its COD, and the net. Read when the drawer opens (GET
 * /api/v2/ship/cod-remittance/parcels, the server groups them exactly as it groups the page's rows), a page at a time.
 * The store's own charges only, never a courier's cost; money as on the wire, `{minor, currency}`.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import InfoTip from '@/components/common/InfoTip';
import { Btn, TableShell, THead, Th, TBody, Tr, Td, EmptyRow, TableSkeleton, Pagination } from '../../components/erp';
import { errorText } from '../../services/api';
import { dayText } from '@/lib/v2/erp';
import type { Money } from '@/lib/v2/money';
import { growshipAPI, isNotEnabled, orderNumberOf, type GsCodDueRow, type GsCodParcel } from '@/lib/v2/growship';
import { ErrorNotice } from '../payments/common';
import { money } from '../payments/data';

/** The words of Kept out, the same on the page and in this drawer (COD-REM-2 PLAN.md D1). */
export const KEPT_OUT_TIP =
  'Growcord Ship charges for these parcels that your wallet did not pay when they were booked, taken from the COD instead. Zero when the wallet paid them.';

const PAGE_SIZE = 50;
const amount = (m: Money | null | undefined): string => (m ? money(m.minor, m.currency) : '');
const day = (d: string | null | undefined): string => dayText(d, '');
const same = (a: Money | null | undefined, b: Money | null | undefined): boolean =>
  !a || !b || (Number(a.minor) === Number(b.minor) && a.currency === b.currency);

/** The order a parcel was booked under (the shared rule: its reference without a second parcel's or a rebooking's mark). */
const orderOf = (p: GsCodParcel): string =>
  (p.order_number ? orderNumberOf({ id: p.consignment_id ?? '', shipper_reference: p.order_number }) : '');

const Label: React.FC<{ text: string; tip: string }> = ({ text, tip }) => (
  <span className="inline-flex items-center gap-1">{text}<InfoTip text={tip} /></span>
);

export const CodParcelsDrawer: React.FC<{
  /** The row whose parcels are shown; null: closed. */
  row: GsCodDueRow | null;
  /** The row's state in words. */
  stateText?: string;
  onClose: () => void;
  /** Opens the row's statement, for a row on a statement the store can open. */
  onOpenStatement?: (id: string) => void;
}> = ({ row, stateText, onClose, onOpenStatement }) => {
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<GsCodParcel[] | null>(null);
  const [total, setTotal] = useState(0);
  const [more, setMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The page starts at 1 for each row: the parent mounts one drawer per row (its key).
  const load = useCallback(() => {
    if (!row?.due_on || !row.state) return undefined;
    let live = true;
    setItems(null); setError(null);
    growshipAPI.codParcels(
      { due_on: row.due_on, state: row.state, statement_id: row.statement_id },
      { limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE },
    )
      .then((p) => { if (live) { setItems(p.items); setTotal(p.total); setMore(p.more); } })
      .catch((e) => {
        if (!live) return;
        setItems([]); setTotal(0);
        setError(isNotEnabled(e) ? 'Growcord Ship is not switched on for this store yet.' : errorText(e, 'The parcels of this row could not be read.'));
      });
    return () => { live = false; };
  }, [row, page]);
  useEffect(load, [load]);

  const statementId = row?.statement_id ?? null;
  return (
    <Sheet open={!!row} onOpenChange={(o) => { if (!o) onClose(); }}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-5xl">
        <SheetHeader>
          <SheetTitle>COD due on {day(row?.due_on)}</SheetTitle>
          <SheetDescription>
            {stateText ? `${stateText}. ` : ''}Each parcel with its order, its cash on delivery and what Growcord Ship charged for it.
          </SheetDescription>
        </SheetHeader>
        <div className="mt-4 space-y-3">
          {error && <ErrorNotice message={error} onRetry={load} />}
          {statementId && onOpenStatement && (
            <Btn type="button" variant="outline" size="sm" onClick={() => onOpenStatement(statementId)}>Open the statement</Btn>
          )}
          <TableShell>
            <table className="w-full text-sm">
              <THead>
                <Th>Order</Th>
                <Th>AWB</Th>
                <Th>Delivered</Th>
                <Th num><Label text="COD" tip="The cash on delivery of the parcel. When the courier collected another amount, that amount is shown under it." /></Th>
                <Th num><Label text="Shipping" tip="What Growcord Ship charged to ship the parcel, without the COD fee and GST." /></Th>
                <Th num>COD fee</Th>
                <Th num>GST</Th>
                <Th num><Label text="Kept out" tip={KEPT_OUT_TIP} /></Th>
                <Th num><Label text="Net" tip="The cash collected less what is kept out: what reaches your wallet or your bank account." /></Th>
              </THead>
              {items === null ? <TableSkeleton cols={9} rows={5} /> : (
                <TBody>
                  {items.length === 0 && !error && <EmptyRow colSpan={9}>No parcel in this row.</EmptyRow>}
                  {items.map((p, i) => {
                    const order = orderOf(p);
                    return (
                      <Tr key={p.consignment_id ?? p.awb ?? i}>
                        <Td className="whitespace-nowrap">
                          {order
                            ? <Link to={`/orders/${encodeURIComponent(order)}`} className="font-medium text-blue-700 hover:underline">{p.order_number}</Link>
                            : (p.reference ?? '')}
                        </Td>
                        <Td className="whitespace-nowrap font-mono text-xs">{p.awb ?? ''}</Td>
                        <Td muted className="whitespace-nowrap">{day(p.delivered_on)}</Td>
                        <Td num className="whitespace-nowrap">
                          {amount(p.cod)}
                          {!same(p.cod, p.collected) && <div className="text-[11px] text-gray-500">Collected {amount(p.collected)}</div>}
                        </Td>
                        <Td num>{amount(p.shipping)}</Td>
                        <Td num>{amount(p.cod_fee)}</Td>
                        <Td num>{amount(p.gst)}</Td>
                        <Td num>{amount(p.kept_out)}</Td>
                        <Td num className="font-medium">{amount(p.net)}</Td>
                      </Tr>
                    );
                  })}
                </TBody>
              )}
            </table>
          </TableShell>
          {more && (
            <p className="text-xs text-gray-500">More parcels than one read holds: some are not shown here.</p>
          )}
          <Pagination page={page} pageSize={PAGE_SIZE} total={total} onPage={setPage} />
        </div>
      </SheetContent>
    </Sheet>
  );
};

export default CodParcelsDrawer;
