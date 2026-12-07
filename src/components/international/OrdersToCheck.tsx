/**
 * Orders to check (INTL-ADMIN-CHK-1, design D2): the first order of a buyer in a country store is placed on a card
 * AUTHORISATION and waits for a person. "Clear and capture" takes the money; "Refuse and release" lets the buyer's
 * card go and cancels the order (never re-priced). One order at a time, each behind a confirm and a reason.
 *
 * The list is `GET /country-checkout/orders?screening=pending` (B-CHK-2 contract R1, orders.read): each row carries
 * the deadline stored at authorisation (`capture_by`) and the server's own `lapsed` flag. The time left is drawn from
 * that stored deadline and redrawn each minute while the tab is shown, without a read; a lapsed row says so in words
 * from the server's flag, never from this clock. "Clear and capture" is never switched off by a time: the server
 * refuses a lapsed authorisation with its own message, which the confirm shows. Until the route is live (404) the tab
 * says so and shows nothing derived.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { Btn, Chip, EmptyRow, SectionCard, TableShell, TBody, Td, Th, THead, Tr } from '@/components/erp';
import { Loading, Notice, ReasonDialog } from '@/pages/panels/erp/shared';
import { useAuth } from '@/contexts/AuthContext';
import { useScreenedOrders } from '@/hooks/useScreenedOrders';
import { useStoreNames } from '@/hooks/useOrganisation';
import { decideScreening, REASON, type ScreenedPayment } from '@/lib/v2/intlCheckout';
import type { OrgStore } from '@/lib/v2/org';
import { formatDateTime } from '@/utils/date';
import { OrgFailure, ReadFailure } from '@/components/organisation/OrgParts';
import { timeLeftText } from './intlWords';
import { useAmounts } from './useAmounts';

type Decision = 'clear' | 'refuse';

export const OrdersToCheck: React.FC<{ stores: readonly OrgStore[] }> = ({ stores }) => {
  const { hasPerm } = useAuth();
  const canDecide = hasPerm('orders.approve');
  const nameOf = useStoreNames(stores);
  const fmt = useAmounts();
  const list = useScreenedOrders(true);
  const [asking, setAsking] = useState<{ row: ScreenedPayment; decision: Decision } | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [done, setDone] = useState('');
  const rows = list.rows;

  // The time left is drawn again each minute, without a read, while this tab is shown.
  const [now, setNow] = useState(() => Date.now());
  const ticking = useMemo(() => rows.length > 0, [rows.length]);
  useEffect(() => {
    if (!ticking) return undefined;
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, [ticking]);

  const decide = async (reason: string) => {
    if (!asking) return;
    setBusy(true);
    setFailure(null);
    try {
      await decideScreening(asking.row.order_id, { decision: asking.decision, reason });
      setDone(asking.decision === 'clear'
        ? `Order ${asking.row.order_number ?? ''} was cleared and its payment captured.`
        : `Order ${asking.row.order_number ?? ''} was refused: its authorisation is released and the order is cancelled.`);
      setAsking(null);
      await list.reload();
    } catch (e) {
      setFailure(e);
    } finally {
      setBusy(false);
    }
  };

  const open = (row: ScreenedPayment, decision: Decision) => { setFailure(null); setDone(''); setAsking({ row, decision }); };
  const amount = asking ? fmt.text(asking.row.amount_minor, asking.row.currency) : '';

  return (
    <SectionCard
      title={<span className="inline-flex items-center gap-1.5"><ShieldCheck className="h-4 w-4 text-gray-400" aria-hidden />Orders to check</span>}
      description="A buyer's first order in a country store is held until a person checks it. Its card is authorised, not yet charged."
      flush
    >
      {done && <Notice tone="good" className="m-4">{done}</Notice>}
      {!canDecide && <p className="px-5 pt-3 text-xs text-gray-500">You do not have permission to clear or refuse orders.</p>}
      {list.notServed ? (
        <p className="px-5 py-4 text-sm text-gray-700">This list arrives with the next release. Nothing is shown until then.</p>
      ) : list.error ? (
        <ReadFailure error={list.error} what="Orders to check" onRetry={() => void list.reload()} className="m-4" />
      ) : list.loading && rows.length === 0 ? (
        <Loading label="Reading the orders to check" className="px-5" />
      ) : (
        <>
          <TableShell className="rounded-none border-0 shadow-none">
            <table className="w-full text-sm">
              <THead>
                <Th>Order</Th>
                <Th>Country store</Th>
                <Th num>Amount</Th>
                <Th>Authorised</Th>
                <Th>Time left</Th>
                <Th><span className="sr-only">Actions</span></Th>
              </THead>
              <TBody>
                {rows.length === 0 && (
                  <EmptyRow colSpan={6}>Nothing waits for a check. A buyer's first order in a country store appears here once its card is authorised.</EmptyRow>
                )}
                {rows.map((p) => {
                  const left = p.lapsed ? null : timeLeftText(p.capture_by, now);
                  return (
                    <Tr key={p.order_id}>
                      <Td className="font-medium text-gray-900">{p.order_number ?? p.order_id}</Td>
                      <Td muted>{nameOf(p.store_id)}</Td>
                      <Td num>{fmt.text(p.amount_minor, p.currency)}</Td>
                      <Td muted className="whitespace-nowrap">{formatDateTime(p.authorised_at, 'Not given')}</Td>
                      <Td>
                        {p.lapsed
                          ? <Chip tone="red">Lapsed: the capture window has passed</Chip>
                          : left
                            ? <Chip tone={left.passed ? 'amber' : left.soon ? 'amber' : 'neutral'}>{left.text}</Chip>
                            : <span className="text-gray-400">Not given</span>}
                      </Td>
                      <Td className="whitespace-nowrap text-right">
                        <div className="inline-flex gap-2">
                          <Btn size="sm" disabled={!canDecide} onClick={() => open(p, 'clear')}>Clear and capture</Btn>
                          <Btn size="sm" variant="dangerOutline" disabled={!canDecide} onClick={() => open(p, 'refuse')}>Refuse and release</Btn>
                        </div>
                      </Td>
                    </Tr>
                  );
                })}
              </TBody>
            </table>
          </TableShell>
          {list.hasMore && (
            <div className="p-4">
              <Btn variant="outline" size="sm" onClick={list.more} disabled={list.loading}>{list.loading ? 'Reading' : 'Show more orders'}</Btn>
            </div>
          )}
        </>
      )}
      <ReasonDialog
        open={!!asking}
        title={asking?.decision === 'clear' ? 'Clear and capture this order' : 'Refuse and release this order'}
        confirmLabel={asking?.decision === 'clear' ? 'Clear and capture' : 'Refuse and release'}
        label={asking?.decision === 'clear' ? 'Why this order is cleared' : 'Why this order is refused'}
        min={REASON.min}
        max={REASON.max}
        danger={asking?.decision === 'refuse'}
        busy={busy}
        onClose={() => { if (!busy) setAsking(null); }}
        onConfirm={(reason) => void decide(reason)}
      >
        {asking?.decision === 'clear' ? (
          <p>The buyer's card is charged {amount} now. The order is confirmed and a receipt is drawn. This cannot be undone here; a later refund is a separate step.</p>
        ) : (
          <p>The buyer's card is not charged: the {amount} held on it is released. The order is cancelled and is never re-priced. The buyer must place a new order to buy.</p>
        )}
        {failure ? <OrgFailure error={failure} /> : null}
      </ReasonDialog>
    </SectionCard>
  );
};

export default OrdersToCheck;
