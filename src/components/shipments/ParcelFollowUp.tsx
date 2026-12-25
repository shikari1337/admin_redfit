/**
 * The buyer's phone, the "Followed up" mark and the order notes of a parcel, on the Growcord Ship list (GT-1086, lane
 * TICKET-DESK-24 A4): staff call the buyer from the list, mark the parcel followed up, and keep what was said.
 *
 * Every field comes from the row the board already read (`orders[]`, read in shipmentFacts.ts parcelOrdersOf). The
 * mark and a note are ordinary order notes (`POST /orders/{id}/notes`, kind follow_up or note, orders.manage), written
 * on the parcel's first order through the admin's own order notes client. The notes list is read from the order only
 * when its box is opened (never one read per row). After a write the board reads this parcel's orders again
 * (`onChanged`), and the mark button stays off until that read is done; once a save is confirmed the line says
 * "Followed up just now" until the row holds the new mark, so a failed read never invites a second mark. A mark
 * older than the parcel's newest failed try (`failedAt`) says so, as the board's filter counts it. Without
 * orders.manage the mark and the count still show and the buttons stay, turned off, with the reason in an (i); without
 * orders.read the notes cannot be opened, said the same way. Staff are named by first name. The phone is a `tel:`
 * link only when it is the whole number; it is never logged or put in any other link.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Loader2, Phone, PhoneCall, StickyNote } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import InfoTip from '../common/InfoTip';
import OrderNotes from '../order/OrderNotes';
import { useAuth } from '../../contexts/AuthContext';
import { errorText, ordersAPI } from '../../services/api';
import { formatDateTimeOrBlank } from '../../utils/date';
import {
  type ParcelOrder, type ShownPhone, followUpKey, followUpLine, isMaskedPhone, noteAuthorOf, parcelFollowUpOf,
  parcelOrdersOf,
} from './shipmentFacts';

type OnChanged = (shipmentId: string) => Promise<void> | void;

/** The board's read of the parcel after a save. Its failure is not the save's: the saved mark stays shown. */
const readAgain = async (onChanged: OnChanged, sid: string): Promise<void> => {
  try {
    await onChanged(sid);
  } catch {
    /* the save stands; the row shows the new mark on the next read of the board */
  }
};

const CANNOT_WRITE = 'Only people who may manage orders can mark a follow up or add a note.';
const CANNOT_READ = 'Only people who may see orders can open the notes.';

/** The order's notes from the order read or the note answer (`order_notes`); null when the answer holds none. */
const notesOf = (d: any): any[] | null => {
  const list = d?.order_notes ?? d?.orderNotes;
  return Array.isArray(list) ? list : null;
};

/** The buyer's phone: a link that calls when it is the whole number, else the masked number as text. */
export const BuyerPhone: React.FC<{ phone: ShownPhone | null; className?: string }> = ({ phone, className }) => {
  if (!phone) return null;
  return phone.tel ? (
    <a href={`tel:${phone.tel}`} className={`inline-flex items-center gap-1 tabular-nums text-blue-700 hover:underline ${className ?? ''}`}
      title="Call the customer" data-buyer-phone>
      <Phone className="h-3 w-3 shrink-0" aria-hidden />{phone.text}
    </a>
  ) : (
    <span className={`inline-flex items-center gap-1 tabular-nums ${className ?? ''}`}
      title={isMaskedPhone(phone) ? 'The whole number shows to people who may see orders.' : undefined} data-buyer-phone>
      <Phone className="h-3 w-3 shrink-0" aria-hidden />{phone.text}
    </span>
  );
};

/** The phone of the parcel's first order (the order whose buyer the row names). */
export const parcelPhoneOf = (shipment: any): ShownPhone | null => parcelOrdersOf(shipment)[0]?.phone ?? null;

export const ParcelFollowUp: React.FC<{
  shipment: any;
  /** After a mark or a note was saved: the board reads this parcel's orders again (awaited before the button is back). */
  onChanged: OnChanged;
  /** A failed delivery: says "Not followed up yet" when there is no mark; other rows then say nothing. */
  waiting?: boolean;
  /** The parcel's newest failed try (the queue's `failed_at`, or latestFailedAtOf on a board row); a mark before it is old. */
  failedAt?: string | null;
  className?: string;
}> = ({ shipment, onChanged, waiting = false, failedAt = null, className }) => {
  const { hasPerm } = useAuth();
  const canRead = hasPerm('orders.read');
  const canWrite = hasPerm('orders.manage');
  const [marking, setMarking] = useState(false);
  const busy = useRef(false);
  /** The mark this row held when a save here was confirmed (followUpKey), for this parcel only. */
  const [saved, setSaved] = useState<{ sid: string; over: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notesOpen, setNotesOpen] = useState(false);

  const orders = parcelOrdersOf(shipment);
  const first = orders[0] ?? null;
  if (!first) return null;
  const sid = String(shipment?._id ?? shipment?.id ?? '');
  const current = parcelFollowUpOf(orders);
  const line = followUpLine(current, { waiting, failedAt, savedOver: saved?.sid === sid ? saved.over : null }, formatDateTimeOrBlank);
  const reason = [!canWrite ? CANNOT_WRITE : '', !canRead ? CANNOT_READ : ''].filter(Boolean).join(' ');

  const mark = async () => {
    if (!canWrite || busy.current) return;
    busy.current = true;
    const over = followUpKey(current);
    setMarking(true);
    setError(null);
    try {
      await ordersAPI.addNote(first.id, '', 'follow_up');
      setSaved({ sid, over });
      await readAgain(onChanged, sid);
    } catch (e) {
      setError(errorText(e, 'The follow up was not saved.'));
    } finally {
      busy.current = false;
      setMarking(false);
    }
  };

  return (
    <div className={`space-y-1 ${className ?? ''}`} data-parcel-follow-up>
      {line && (
        <p className={`text-xs ${line.tone === 'done' ? 'text-green-800' : 'text-amber-800'}`}>
          {line.text}
          {line.last && <span className="block text-muted-foreground">{line.last}</span>}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        <Button type="button" variant="outline" size="sm" className="h-7 gap-1 px-2 text-xs"
          onClick={mark} disabled={!canWrite || marking}>
          {marking ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <PhoneCall className="h-3.5 w-3.5" aria-hidden />}
          {marking ? 'Saving...' : 'Mark followed up'}
        </Button>
        <Button type="button" variant="outline" size="sm" className="h-7 gap-1 px-2 text-xs"
          onClick={() => setNotesOpen(true)} disabled={!canRead}>
          <StickyNote className="h-3.5 w-3.5" aria-hidden />
          Notes{first.notesCount !== null ? ` (${first.notesCount})` : ''}
        </Button>
        {reason && <InfoTip text={reason} />}
      </div>
      {error && <p className="text-xs text-red-600" role="alert">{error}</p>}
      {canRead && (
        <ParcelNotesDialog order={notesOpen ? first : null} canWrite={canWrite} onClose={() => setNotesOpen(false)} onSaved={() => { void readAgain(onChanged, sid); }} />
      )}
    </div>
  );
};

/** The notes box of one order: read when it opens, a note added in place (the order page's own notes list). */
const ParcelNotesDialog: React.FC<{
  order: ParcelOrder | null;
  canWrite: boolean;
  onClose: () => void;
  onSaved: () => void;
}> = ({ order, canWrite, onClose, onSaved }) => {
  const [notes, setNotes] = useState<any[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const seq = useRef(0);
  const orderId = order?.id ?? null;

  useEffect(() => {
    if (!orderId) return undefined;
    const n = (seq.current += 1);
    setNotes(null);
    setError(null);
    ordersAPI.getById(orderId)
      .then((d: any) => { if (n === seq.current) setNotes(notesOf(d) ?? []); })
      .catch((e: unknown) => { if (n === seq.current) setError(errorText(e, 'The notes could not be read.')); });
    return () => { seq.current += 1; };
  }, [orderId]);

  const add = async (text: string): Promise<boolean> => {
    if (!orderId || !canWrite) return false;
    setSaving(true);
    setError(null);
    try {
      const d = await ordersAPI.addNote(orderId, text, 'note');
      const fresh = notesOf(d);
      if (fresh) setNotes(fresh);
      onSaved();
      return true;
    } catch (e) {
      setError(errorText(e, 'The note could not be saved.'));
      return false;
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={!!order} onOpenChange={(open) => { if (!open && !saving) onClose(); }}>
      <DialogContent className="sm:max-w-[520px]">
        {order && (
          <>
            <DialogHeader>
              <DialogTitle>{order.number ? `Notes on order ${order.number}` : 'Order notes'}</DialogTitle>
              <DialogDescription>
                {order.customerName ? `${order.customerName}. ` : ''}The notes stay on the order and show on its page too.
              </DialogDescription>
            </DialogHeader>
            {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
            {notes === null && !error && (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Reading the notes...
              </p>
            )}
            {notes !== null && (
              <div className="-mx-4 -mb-4">
                <OrderNotes
                  notes={notes}
                  onAdd={add}
                  saving={saving}
                  title={null}
                  authorOf={noteAuthorOf}
                  blockedReason={canWrite ? null : CANNOT_WRITE}
                />
              </div>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
};

export default ParcelFollowUp;
