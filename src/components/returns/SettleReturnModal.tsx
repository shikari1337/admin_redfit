import React, { useEffect, useMemo, useState } from 'react';
import { X, Loader2, AlertTriangle, RefreshCw, Wallet, PackagePlus, Store } from 'lucide-react';
import { api } from '../../services/api';
import { payload } from '@/lib/unwrap';
import { inrMinor } from '../../components/erp';
import { MARKETPLACE_REFUND, refundedByMarketplace } from './returnWords';

/**
 * SETTLE A RETURN — the one screen where a return turns into money or goods.
 *
 * Its job is to make the consequence legible BEFORE the button is pressed,
 * because all three outcomes are hard to walk back: a credit note is issued
 * (gapless number, GST reversed, posted), a refund request opens against the
 * store's real gateway account, and a replacement is a real order that will be
 * picked and shipped.
 *
 * It never computes money. Every figure shown comes from the return document's
 * own server-derived `eligible_amount_minor` — the customer's asking price is
 * displayed separately, and never as the payable amount. With charges on the
 * return (RET-PICKUP-2), the server's preview gives the goods credit, each
 * charge and the net amount that is refunded or credited.
 */

export type Resolution = 'refund' | 'replacement' | 'store_credit';

interface Line {
  id: string;
  sku?: string | null;
  name?: string | null;
  qty_received: number;
  qty_expected: number;
  resolution?: string | null;
  eligible_amount_minor?: string | number | null;
  variation_id?: string | null;
}

interface Props {
  returnDoc: any;
  onClose: () => void;
  onSettled: (result: any) => void;
}

const OPTIONS: Array<{
  code: Resolution; label: string; icon: React.ElementType; blurb: string; consequence: string;
}> = [
  {
    code: 'refund', label: 'Refund the customer', icon: RefreshCw,
    blurb: 'Send the money back to how they paid.',
    consequence:
      'A credit note is issued against the order and a refund request is opened. ' +
      'The money does not move until that refund is approved and sent.',
  },
  {
    code: 'replacement', label: 'Send a replacement', icon: PackagePlus,
    blurb: 'Ship the same goods again, at no charge.',
    consequence:
      'A credit note is issued against the original order and a NEW order is placed for the ' +
      'same items, already marked paid. Nothing is charged and no refund goes out.',
  },
  {
    code: 'store_credit', label: 'Keep it as store credit', icon: Wallet,
    blurb: 'Hold the value against their account.',
    consequence: 'A credit note is issued and held as credit. No cash moves and no refund opens.',
  },
];

/** MKT-FILES-22DEC: the one choice for a return of an order a marketplace billed (1mg, HealthMug). The marketplace
 *  refunds its buyer, so no gateway or bank refund, replacement or store credit is offered. */
const MARKETPLACE_OPTION: (typeof OPTIONS)[number] = {
  code: 'refund', label: MARKETPLACE_REFUND, icon: Store,
  blurb: 'The marketplace refunds its buyer. Nothing is paid from here.',
  consequence:
    'The return is closed as refunded by the marketplace, against the marketplace\'s own bill. ' +
    'No gateway or bank refund opens and no money moves from here.',
};

const SettleReturnModal: React.FC<Props> = ({ returnDoc, onClose, onSettled }) => {
  const outside = refundedByMarketplace(returnDoc);
  const options = outside ? [MARKETPLACE_OPTION] : OPTIONS;
  const receivedLines: Line[] = useMemo(
    () => (returnDoc?.lines ?? []).filter((l: Line) => Number(l.qty_received) > 0),
    [returnDoc]);

  const [resolution, setResolution] = useState<Resolution>(
    !outside && ['refund', 'replacement', 'store_credit'].includes(returnDoc?.resolution)
      ? returnDoc.resolution : 'refund');
  const [selected, setSelected] = useState<Record<string, boolean>>(
    Object.fromEntries(receivedLines.map((l) => [l.id, true])));
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const chosenIds = receivedLines.filter((l) => selected[l.id]).map((l) => l.id);
  const chosenValue = receivedLines
    .filter((l) => selected[l.id])
    .reduce((s, l) => s + Number(l.eligible_amount_minor ?? 0), 0);

  const opt = options.find((o) => o.code === resolution) ?? options[0];
  const alreadySettled = !!returnDoc?.credit_note_id;

  // The credit note's own figure (RET-NET-1), priced by the backend and written nowhere: each
  // item's share of the order discount and coupon is already off. The lines' stored amounts are
  // only the fallback (a return raised before 13 Nov 2026 stored the undiscounted price).
  // RET-PICKUP-2 §4: the charges the customer bears come off it; `net` is what is refunded or credited.
  const [preview, setPreview] = useState<{
    credit: number; list: number; share: number;
    charges: Array<{ id: string; label: string; amount_minor: number; note?: string | null }>;
    chargesMinor: number; net: number | null;
  } | null>(null);
  const docCharges: any[] = Array.isArray(returnDoc?.charges) ? returnDoc.charges : [];
  const chosenKey = chosenIds.join(',');
  useEffect(() => {
    if (!returnDoc?.id || alreadySettled || chosenIds.length === 0) { setPreview(null); return; }
    let cancelled = false;
    api.post(`/returns/${returnDoc.id}/settle/preview`, {
      resolution,
      lineIds: chosenIds.length === receivedLines.length ? null : chosenIds,
    })
      .then((res) => {
        if (cancelled) return;
        const d: any = payload<any>(res);
        const r: any = d?.result ?? d;
        const credit = Number(r?.goodsCreditMinor ?? r?.creditMinor ?? r?.credit_minor);
        const net = Number(r?.netMinor ?? r?.net_minor);
        setPreview(Number.isFinite(credit) ? {
          credit,
          list: Number(r?.listMinor ?? r?.list_minor ?? 0),
          share: Number(r?.discountShareMinor ?? r?.discount_share_minor ?? 0),
          charges: Array.isArray(r?.charges) ? r.charges : [],
          chargesMinor: Number(r?.chargesMinor ?? r?.charges_minor ?? 0) || 0,
          net: Number.isFinite(net) ? net : null,
        } : null);
      })
      .catch(() => { if (!cancelled) setPreview(null); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [returnDoc?.id, resolution, chosenKey, alreadySettled]);
  const figure = preview ? (preview.net ?? preview.credit) : chosenValue;
  /** Charges on the return: from the preview when it answered, else the return's own list. */
  const hasCharges = preview ? preview.charges.length > 0 || preview.chargesMinor > 0 : docCharges.length > 0;
  // The server refuses a replacement that carries charges, and charges above the goods credit (RET-PICKUP-2 §4).
  const replacementBlocked = resolution === 'replacement' && hasCharges;
  const chargesTooHigh = !!preview && preview.net !== null && preview.net < 0;

  const submit = async () => {
    setBusy(true); setError('');
    try {
      const res = await api.post(`/returns/${returnDoc.id}/settle`, {
        resolution,
        lineIds: chosenIds.length === receivedLines.length ? null : chosenIds,
        // A marketplace's buyer is refunded by the marketplace (CONTRACT MKT-FILES-22DEC section 3): never a bank refund.
        settlement: outside ? 'marketplace' : resolution === 'refund' ? 'bank' : undefined,
        note: note.trim() || undefined,
      }, {
        // One credit note and possibly one order — a double-submit is the
        // expensive mistake here, so the request carries its own key.
        headers: { 'X-Idempotency-Key': `settle-${returnDoc.id}-${resolution}` },
      });
      onSettled(payload<any>(res));
    } catch (e: any) {
      setError(e?.response?.data?.message || e?.message || 'Could not settle this return.');
    } finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 z-[120] bg-black/50 flex items-center justify-center p-4"
         onClick={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className="bg-background rounded-xl shadow-2xl w-full max-w-2xl max-h-[92vh] overflow-y-auto border border-border">
        <div className="flex items-center justify-between p-5 border-b border-border sticky top-0 bg-background z-10">
          <div>
            <h2 className="text-lg font-semibold">Settle this return</h2>
            <p className="text-xs text-muted-foreground mt-0.5">
              {returnDoc?.return_number ?? returnDoc?.id?.slice(0, 8)}, order {returnDoc?.order_number ?? '—'}
            </p>
          </div>
          <button onClick={() => !busy && onClose()} className="text-muted-foreground hover:text-foreground p-1">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {alreadySettled && (
            <div className="flex gap-2 p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-sm">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
              <span>
                This return has already been settled (credit note raised). Settling again will be
                refused. Raise a further credit note from the order itself if more is owed.
              </span>
            </div>
          )}

          {receivedLines.length === 0 ? (
            <div className="flex gap-2 p-3 rounded-lg bg-muted border border-border text-sm">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-muted-foreground" />
              <span>
                No goods have been booked in against this return yet. Receive them first.
                Nothing is owed for a parcel that has not arrived.
              </span>
            </div>
          ) : (
            <>
              {/* What the customer gets */}
              <div>
                <p className="text-sm font-medium mb-2">What does the customer get?</p>
                <div className="grid gap-2">
                  {options.map((o) => {
                    const Icon = o.icon;
                    const on = resolution === o.code;
                    return (
                      <button
                        key={o.code}
                        type="button"
                        onClick={() => setResolution(o.code)}
                        className={`flex items-start gap-3 p-3 rounded-lg border text-left transition
                          ${on ? 'border-primary bg-primary/5 ring-1 ring-primary/30'
                               : 'border-border hover:border-muted-foreground/40'}`}
                      >
                        <Icon className={`h-4 w-4 mt-0.5 shrink-0 ${on ? 'text-primary' : 'text-muted-foreground'}`} />
                        <span className="flex-1">
                          <span className="block text-sm font-medium">{o.label}</span>
                          <span className="block text-xs text-muted-foreground mt-0.5">{o.blurb}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Which lines */}
              <div>
                <p className="text-sm font-medium mb-2">
                  Which received items? <span className="text-muted-foreground font-normal">
                    ({chosenIds.length} of {receivedLines.length})
                  </span>
                </p>
                <div className="border border-border rounded-lg divide-y divide-border">
                  {receivedLines.map((l) => (
                    <label key={l.id} className="flex items-center gap-3 p-2.5 cursor-pointer hover:bg-muted/40">
                      <input
                        type="checkbox"
                        checked={!!selected[l.id]}
                        onChange={() => setSelected((s) => ({ ...s, [l.id]: !s[l.id] }))}
                        className="h-4 w-4 accent-primary"
                      />
                      <span className="flex-1 min-w-0">
                        <span className="block text-sm truncate">{l.name ?? l.sku ?? 'Item'}</span>
                        <span className="block text-xs text-muted-foreground font-mono">{l.sku}</span>
                      </span>
                      <span className="text-xs text-muted-foreground whitespace-nowrap">
                        {l.qty_received} received
                      </span>
                      <span className="text-sm font-medium tabular-nums whitespace-nowrap">
                        {inrMinor(Number(l.eligible_amount_minor ?? 0))}
                      </span>
                    </label>
                  ))}
                </div>
              </div>

              {/* The consequence, in words, before the button */}
              <div className="p-3 rounded-lg bg-muted/60 border border-border">
                <div className="flex items-baseline justify-between gap-4 mb-1.5">
                  <span className="text-sm font-medium">What will happen</span>
                  <span className="text-base font-semibold tabular-nums">{inrMinor(figure)}</span>
                </div>
                {preview && preview.share > 0 && (
                  <p className="text-xs text-muted-foreground mb-1.5">
                    {inrMinor(preview.list)} at the order's price, less {inrMinor(preview.share)}, the
                    items' share of the order discount and coupon the customer did not pay.
                  </p>
                )}
                {preview && hasCharges && (
                  <div className="text-xs mb-2 rounded-md border border-border bg-background divide-y divide-border">
                    <div className="flex justify-between gap-3 px-2.5 py-1.5">
                      <span>Goods credit</span>
                      <span className="tabular-nums">{inrMinor(preview.credit)}</span>
                    </div>
                    {preview.charges.map((c) => (
                      <div key={c.id} className="flex justify-between gap-3 px-2.5 py-1.5 text-muted-foreground">
                        <span className="min-w-0 break-words">Less {c.label}{c.note ? ` (${c.note})` : ''}</span>
                        <span className="tabular-nums whitespace-nowrap">{inrMinor(c.amount_minor)}</span>
                      </div>
                    ))}
                    {preview.net !== null && (
                      <div className="flex justify-between gap-3 px-2.5 py-1.5 font-medium">
                        <span>Net to {resolution === 'store_credit' ? 'credit' : 'refund'}</span>
                        <span className="tabular-nums">{inrMinor(preview.net)}</span>
                      </div>
                    )}
                  </div>
                )}
                <p className="text-xs text-muted-foreground leading-relaxed">{opt.consequence}</p>
                {hasCharges && (
                  <p className={`text-xs mt-2 ${replacementBlocked ? 'text-destructive font-medium' : 'text-muted-foreground'}`}>
                    A replacement cannot carry charges. To send one, remove the charges first; otherwise settle as a
                    refund or store credit.
                  </p>
                )}
                {chargesTooHigh && (
                  <p className="text-xs mt-2 text-destructive font-medium">
                    The charges are more than the goods credit, so this cannot be settled. Lower or remove a charge.
                  </p>
                )}
                {returnDoc?.claimed_amount_minor != null
                  && Number(returnDoc.claimed_amount_minor) !== figure && (
                  <p className="text-xs text-muted-foreground mt-2 pt-2 border-t border-border">
                    The customer asked for{' '}
                    <span className="font-medium">{inrMinor(Number(returnDoc.claimed_amount_minor))}</span>.
                    The figure above is what this order actually recorded for these items.
                  </p>
                )}
              </div>

              <div>
                <label className="text-sm font-medium block mb-1.5">Note (optional)</label>
                <textarea
                  rows={2}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Anything the accounts team should know…"
                  className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm resize-none
                             focus:outline-none focus:ring-2 focus:ring-primary/40"
                />
              </div>
            </>
          )}

          {error && (
            <p className="text-sm text-destructive bg-destructive/10 border border-destructive/30 rounded-md px-3 py-2">
              {error}
            </p>
          )}
        </div>

        <div className="flex justify-end gap-2 p-5 border-t border-border bg-muted/30 sticky bottom-0">
          <button onClick={onClose} disabled={busy}
                  className="px-4 py-2 text-sm rounded-md border border-border hover:bg-muted disabled:opacity-50">
            Cancel
          </button>
          <button
            onClick={submit}
            disabled={busy || receivedLines.length === 0 || chosenIds.length === 0 || alreadySettled || replacementBlocked || chargesTooHigh}
            className="px-4 py-2 text-sm rounded-md bg-primary text-primary-foreground font-medium
                       hover:bg-primary/90 disabled:opacity-50 inline-flex items-center gap-2"
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            {outside ? 'Record as refunded by the marketplace'
              : resolution === 'replacement' ? 'Credit & send replacement'
              : resolution === 'store_credit' ? 'Issue store credit' : 'Credit & refund'}
          </button>
        </div>
      </div>
    </div>
  );
};

export default SettleReturnModal;
