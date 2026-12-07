/**
 * Orders to check (INTL-ADMIN-CHK-1, design D2): the first order of a buyer in a country store is placed on a card
 * AUTHORISATION and waits for a person. "Clear and capture" takes the money; "Refuse and release" lets the buyer's
 * card go and cancels the order (never re-priced). One order at a time, each behind a confirm and a reason.
 *
 * The list: the backend has no list of orders waiting for a check (inventory `A-CHK-1-routes.md`); the payments side
 * lists every country payment, and an authorised one that already has an order is exactly a first order held for
 * screening (repeat buyers are captured at once). So this reads `GET /store/country-payments?status=authorised`
 * (orders.read) and shows the rows that carry an order. The time left is the authorisation time plus the country
 * store's capture window (`GET /store/country-stores`, settings.manage); the payment itself carries no deadline
 * (BACKEND REQUEST 1), so without that permission the time left reads "Not known".
 */
import React, { useMemo, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { Btn, Chip, EmptyRow, SectionCard, TableShell, TBody, Td, Th, THead, Tr } from '@/components/erp';
import InfoTip from '@/components/common/InfoTip';
import { Loading, Notice, ReasonDialog, useLoad } from '@/pages/panels/erp/shared';
import { useAuth } from '@/contexts/AuthContext';
import { useCountryPayments } from '@/hooks/useCountryPayments';
import { useStoreNames } from '@/hooks/useOrganisation';
import { decideScreening, intlApi, REASON, type CountryPayment } from '@/lib/v2/intlCheckout';
import type { OrgStore } from '@/lib/v2/org';
import { formatDateTime } from '@/utils/date';
import { OrgFailure, ReadFailure } from '@/components/organisation/OrgParts';
import { amountText, lapsesAt, paymentAmount, timeLeftText } from './intlWords';

type Decision = 'clear' | 'refuse';

export const OrdersToCheck: React.FC<{ stores: readonly OrgStore[] }> = ({ stores }) => {
  const { hasPerm } = useAuth();
  const canDecide = hasPerm('orders.approve');
  const nameOf = useStoreNames(stores);
  const pay = useCountryPayments('authorised', true);
  const canSeeWindows = hasPerm('settings.manage');
  const windows = useLoad(async () => (await intlApi.countryStores()).stores, [], canSeeWindows);
  const [asking, setAsking] = useState<{ row: CountryPayment; decision: Decision } | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [done, setDone] = useState('');

  const hours = useMemo(
    () => new Map((windows.data ?? []).map((w) => [w.store_id, w.capture_window_hours])),
    [windows.data],
  );
  // An authorised payment with no order yet is a checkout still in progress: it is not this tab's.
  const rows = useMemo(() => pay.rows.filter((p) => !!p.order_id), [pay.rows]);
  const now = Date.now();

  const decide = async (reason: string) => {
    if (!asking?.row.order_id) return;
    setBusy(true);
    setFailure(null);
    try {
      await decideScreening(asking.row.order_id, { decision: asking.decision, reason });
      setDone(asking.decision === 'clear'
        ? `Order ${asking.row.order_number ?? ''} was cleared and its payment captured.`
        : `Order ${asking.row.order_number ?? ''} was refused: its authorisation is released and the order is cancelled.`);
      setAsking(null);
      await pay.reload();
    } catch (e) {
      setFailure(e);
    } finally {
      setBusy(false);
    }
  };

  const open = (row: CountryPayment, decision: Decision) => { setFailure(null); setDone(''); setAsking({ row, decision }); };
  const amount = asking ? paymentAmount(asking.row.amount_minor, asking.row.currency) : '';

  return (
    <SectionCard
      title={<span className="inline-flex items-center gap-1.5"><ShieldCheck className="h-4 w-4 text-gray-400" aria-hidden />Orders to check</span>}
      description="A buyer's first order in a country store is held until a person checks it. Its card is authorised, not yet charged."
      flush
    >
      {done && <Notice tone="good" className="m-4">{done}</Notice>}
      {!canDecide && <p className="px-5 pt-3 text-xs text-gray-500">Clearing or refusing an order needs the orders.approve permission in this store.</p>}
      {pay.error ? (
        <ReadFailure error={pay.error} what="Orders to check" onRetry={pay.reload} className="m-4" />
      ) : pay.loading && pay.rows.length === 0 ? (
        <Loading label="Reading the orders to check" className="px-5" />
      ) : (
        <>
          {windows.error && (
            <p className="px-5 pt-3 text-xs text-amber-700">The capture windows could not be read, so the time left is not shown.</p>
          )}
          <TableShell className="rounded-none border-0 shadow-none">
            <table className="w-full text-sm">
              <THead>
                <Th>Order</Th>
                <Th>Country store</Th>
                <Th num>Amount</Th>
                <Th num>In the books</Th>
                <Th>Authorised</Th>
                <Th>
                  Time left <InfoTip text="The authorisation lapses at its time plus the store's capture window. When it has lapsed the card is released by itself and the order is cancelled." />
                </Th>
                <Th><span className="sr-only">Actions</span></Th>
              </THead>
              <TBody>
                {rows.length === 0 && (
                  <EmptyRow colSpan={7}>Nothing waits for a check. A buyer's first order in a country store appears here once its card is authorised.</EmptyRow>
                )}
                {rows.map((p) => {
                  const lapse = lapsesAt(p.authorised_at, p.country_store_id ? hours.get(p.country_store_id) : undefined);
                  const left = lapse ? timeLeftText(lapse, now) : null;
                  return (
                    <Tr key={p.intent_id}>
                      <Td className="font-medium text-gray-900">{p.order_number ?? p.order_id}</Td>
                      <Td muted>{p.country_store_id ? nameOf(p.country_store_id) : 'Not given'}</Td>
                      <Td num>{paymentAmount(p.amount_minor, p.currency)}</Td>
                      <Td num muted>{p.books_currency ? amountText(p.books_minor, p.books_currency) : ''}</Td>
                      <Td muted className="whitespace-nowrap">{formatDateTime(p.authorised_at, 'Not given')}</Td>
                      <Td>
                        {left
                          ? <Chip tone={left.lapsed ? 'red' : left.soon ? 'amber' : 'neutral'}>{left.text}</Chip>
                          : <span className="text-gray-400">Not known</span>}
                      </Td>
                      <Td className="whitespace-nowrap text-right">
                        <div className="inline-flex gap-2">
                          <Btn size="sm" disabled={!canDecide || !!left?.lapsed} onClick={() => open(p, 'clear')}>Clear and capture</Btn>
                          <Btn size="sm" variant="dangerOutline" disabled={!canDecide} onClick={() => open(p, 'refuse')}>Refuse and release</Btn>
                        </div>
                      </Td>
                    </Tr>
                  );
                })}
              </TBody>
            </table>
          </TableShell>
          {pay.hasMore && (
            <div className="p-4">
              <Btn variant="outline" size="sm" onClick={pay.more} disabled={pay.loading}>{pay.loading ? 'Reading' : 'Show older payments'}</Btn>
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
