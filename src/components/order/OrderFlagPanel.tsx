/**
 * Why an order is flagged, in full, and the way out (ORDER-FLAG-1, owner 2 Dec 2026 on SM-14053:
 * "why this order is flagged show all information in order detail page"). Before this the page
 * had only a "Flagged" badge and a chip, with the reason inside a hover tooltip (both stay).
 *
 * Every flag shows its reason, who or which step raised it, and when. The warehouse floor's
 * invoice flag (FLOOR-1: the order already carries an invoice number typed by staff or written
 * back by the ERP, so Growcord issues no second invoice on top of it) offers its two answers:
 * - keep that number as the order's bill, when the buyer got that bill (it went in the parcel).
 *   This clears the flag; the server ends the wait, issues no Growcord invoice, and writes who
 *   kept which number on the timeline;
 * - clear the typed number, when the buyer never got that bill. This is the billing card's own
 *   save with an empty number; the store's own invoice follows within about 5 minutes.
 * Any other flag can be removed here, as the orders list's bulk bar does.
 */
import React, { useState } from 'react';
import { Flag } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ordersAPI, invoicesAPI } from '../../services/api';
import { formatDateTime } from '../../utils/date';

/** `orders.flagged_by` of the floor's invoice flag (growcord-rs `floor_verified.rs` FLOOR_FLAG). */
const FLOOR_INVOICE = 'floor invoice';

const pick = (o: any, ...keys: string[]): any => {
  for (const k of keys) {
    const v = o?.[k];
    if (v !== undefined && v !== null && v !== '') return v;
  }
  return undefined;
};

/** Who raised a flag, in words. */
export function flagSourceLabel(by?: string | null): string {
  if (!by) return 'Staff';
  if (by === FLOOR_INVOICE) return 'Warehouse floor, invoice check';
  return by;
}

interface OrderFlagPanelProps {
  order: any;
  /** The id the order routes take (the page's own `:id`). */
  orderKey: string;
  /** Reload the order after an answer. */
  onChanged: () => Promise<void> | void;
  /** The page's toast. */
  notify: (t: { title: string; description?: string; variant?: 'destructive' }) => void;
}

const OrderFlagPanel: React.FC<OrderFlagPanelProps> = ({ order, orderKey, onChanged, notify }) => {
  const [busy, setBusy] = useState<'keep' | 'clear' | 'remove' | 'issue' | null>(null);
  if (!pick(order, 'isFlagged', 'is_flagged')) return null;

  const reason: string | undefined = pick(order, 'flagReason', 'flag_reason');
  const by: string | undefined = pick(order, 'flaggedBy', 'flagged_by');
  const at = pick(order, 'flaggedAt', 'flagged_at');
  const waiting = pick(order, 'invoiceWaiting', 'invoice_waiting') === true;
  const number: string | undefined = pick(order, 'invoiceNumber', 'invoice_number');
  const source: string | undefined = pick(order, 'invoiceNumberSource', 'invoice_number_source');
  const numberFrom = source === 'erp' ? 'written back by the ERP' : 'typed by staff';

  const fail = (title: string, e: any) => notify({
    variant: 'destructive',
    title,
    description: e?.response?.data?.message || e?.response?.data?.error?.message || e?.message || 'Please try again',
  });

  const keep = async () => {
    if (!window.confirm(
      `Keep invoice ${number ?? ''} as this order's bill?\n\n`
      + 'Use this when the buyer got this bill (for example it went in the parcel). '
      + 'Growcord will not issue its own invoice for this order, and the flag is removed.',
    )) return;
    setBusy('keep');
    try {
      await ordersAPI.setFlag(String(order._id || order.id || orderKey), false, undefined, true);
      notify({ title: 'Flag removed', description: `Invoice ${number ?? ''} is kept as the order's bill.` });
      await onChanged();
    } catch (e) {
      fail('Could not keep the invoice', e);
    } finally {
      setBusy(null);
    }
  };

  const clearNumber = async () => {
    if (!window.confirm(
      `Clear invoice number ${number ?? ''} from this order?\n\n`
      + 'Only when the buyer never received this bill: Growcord then issues the store\'s own invoice '
      + 'within about 5 minutes. If the buyer already has this bill, they would hold two invoices for one sale.',
    )) return;
    setBusy('clear');
    try {
      await invoicesAPI.saveDetails(orderKey, { invoiceNumber: '' });
      notify({ title: 'Typed number cleared', description: 'The store\'s own invoice follows within about 5 minutes; the flag then clears by itself.' });
      await onChanged();
    } catch (e) {
      fail('Could not clear the number', e);
    } finally {
      setBusy(null);
    }
  };

  // The typed number is already gone: the store's invoice follows by itself within about 5 minutes,
  // or now (the same explicit choice; the server issues it and clears the flag).
  const issueNow = async () => {
    setBusy('issue');
    try {
      await ordersAPI.setFlag(String(order._id || order.id || orderKey), false, undefined, true);
      notify({ title: 'Invoice issued', description: 'The store\'s own invoice is on the order and the flag is removed.' });
      await onChanged();
    } catch (e) {
      fail('Could not issue the invoice', e);
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    setBusy('remove');
    try {
      await ordersAPI.setFlag(String(order._id || order.id || orderKey), false);
      notify({ title: 'Flag removed' });
      await onChanged();
    } catch (e) {
      fail('Could not remove the flag', e);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-900" role="status">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="inline-flex items-center gap-1.5 font-semibold">
          <Flag className="h-4 w-4" aria-hidden /> Flagged
        </span>
        <span className="text-xs text-red-800">
          by <span className="font-semibold">{flagSourceLabel(by)}</span>
          {at ? <> on <span className="font-semibold tabular-nums">{formatDateTime(at)}</span></> : null}
        </span>
      </div>
      <p className="mt-1.5 whitespace-pre-line">{reason || 'No reason was given.'}</p>

      {waiting && !number ? (
        <div className="mt-2.5 border-t border-red-200 pt-2.5">
          <p className="text-xs text-red-800">
            The typed number is cleared, so the store's own invoice is issued within about 5 minutes and this flag then clears by itself.
          </p>
          <div className="mt-2">
            <Button size="sm" className="h-8" onClick={issueNow} disabled={busy !== null}>
              {busy === 'issue' ? 'Issuing…' : 'Issue the store\'s invoice now'}
            </Button>
          </div>
        </div>
      ) : waiting ? (
        <div className="mt-2.5 border-t border-red-200 pt-2.5">
          <p className="text-xs text-red-800">
            This order already carries invoice <span className="font-mono font-semibold">{number ?? '(none)'}</span>,
            {' '}{numberFrom}. Growcord does not issue a second invoice on top of it, so the order waits for you to choose.
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button size="sm" className="h-8" onClick={keep} disabled={busy !== null || !number}>
              {busy === 'keep' ? 'Keeping…' : `Keep ${number ?? 'this number'} as the bill`}
            </Button>
            <Button size="sm" variant="outline" className="h-8 border-red-300 bg-white" onClick={clearNumber} disabled={busy !== null || !number}>
              {busy === 'clear' ? 'Clearing…' : 'Clear the number, issue the store\'s invoice'}
            </Button>
          </div>
          <p className="mt-1.5 text-[11px] text-red-700">
            Keep it when the buyer got this bill (for example it went in the parcel). Clear it only when they never did.
          </p>
        </div>
      ) : (
        <div className="mt-2">
          <Button size="sm" variant="outline" className="h-8 border-red-300 bg-white" onClick={remove} disabled={busy !== null}>
            {busy === 'remove' ? 'Removing…' : 'Remove flag'}
          </Button>
        </div>
      )}
    </div>
  );
};

export default OrderFlagPanel;
