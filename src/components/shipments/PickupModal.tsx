import React from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Label } from '@/components/ui/label';
import { formatCarrierWhen, isoDaysFromToday, storeMinutesNow, todayIso } from '../../utils/date';
import { shipmentsAPI } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';

/**
 * The pickup slots, each with the minute of the day it ends. On the store's today a slot that ends less than
 * SAME_DAY_LEAD_MIN from now is over and cannot be picked (owner, 2 Dec 2026: "how can some shceudle pickup in the
 * past like in morning fix it"). The backend asks the courier for now plus the same 30 minutes when a slot has begun
 * (growcord-rs carriers::SAME_DAY_PICKUP_LEAD_MIN, PICKUP-PAST-1), so an open slot always has room for the visit.
 */
const SLOTS: ReadonlyArray<{ value: string; label: string; endMin: number }> = [
  { value: '09:00 AM - 12:00 PM', label: 'Morning: 09:00 AM - 12:00 PM', endMin: 12 * 60 },
  { value: '12:00 PM - 03:00 PM', label: 'Afternoon: 12:00 PM - 03:00 PM', endMin: 15 * 60 },
  { value: '03:00 PM - 06:00 PM', label: 'Evening: 03:00 PM - 06:00 PM', endMin: 18 * 60 },
  { value: '06:00 PM - 09:00 PM', label: 'Night: 06:00 PM - 09:00 PM', endMin: 21 * 60 },
];
const SAME_DAY_LEAD_MIN = 30;

/** The same slot words however they are spaced or cased ("03:00 PM - 06:00 PM"). */
const slotKey = (w: string) => w.replace(/\s+/g, '').toUpperCase();

/** The slots over for `date` (only on the store's today, or any day before it). */
function slotsOver(date: string): Set<string> {
  const today = todayIso();
  if (!date || date > today) return new Set();
  if (date < today) return new Set(SLOTS.map((s) => s.value));
  const now = storeMinutesNow();
  return new Set(SLOTS.filter((s) => s.endMin < now + SAME_DAY_LEAD_MIN).map((s) => s.value));
}

interface PickupModalProps {
  isOpen: boolean;
  isBulk?: boolean;
  shipmentCount?: number;
  onClose: () => void;
  onSubmit: () => void;
  pickupDate: string;
  pickupTimeSlot: string;
  pickupNotes: string;
  onDateChange: (date: string) => void;
  onTimeSlotChange: (slot: string) => void;
  onNotesChange: (notes: string) => void;
  isSubmitting: boolean;
  /** GS-FEAT-1 F2: the window moves a booked pickup (the old visit is cancelled and this one asked in one step). */
  isMove?: boolean;
}

const PickupModal: React.FC<PickupModalProps> = ({
  isOpen,
  isBulk = false,
  shipmentCount = 1,
  onClose,
  onSubmit,
  pickupDate,
  pickupTimeSlot,
  pickupNotes,
  onDateChange,
  onTimeSlotChange,
  onNotesChange,
  isSubmitting,
  isMove = false,
}) => {
  // PICKUP-ALL-1 FU2: a new pickup starts on the store's own next pickup day (its same day cut-off, pickup days and
  // holidays), read from the WMS once each time the window opens (services/api.ts nextPickup); the rule is never
  // copied here. A day or slot the person already picked is kept. If the read fails the window keeps the day it
  // opened with, as before. Moving a booked pickup keeps its own day. Read only by those its gate lets in
  // (shipments.read and the WMS module), so a store without the WMS sees no access notice for it.
  const { hasPerm, canAccess } = useAuth();
  const canReadNext = hasPerm('shipments.read') && canAccess('wms');
  const dayPicked = React.useRef(false);
  const slotPicked = React.useRef(false);
  const [nextDay, setNextDay] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (!isOpen || isMove || !canReadNext) return undefined;
    dayPicked.current = false;
    slotPicked.current = false;
    setNextDay(null);
    let live = true;
    shipmentsAPI.nextPickup()
      .then((n) => {
        const raw = n?.date;
        const day = typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : null;
        if (!live || !day || day < todayIso() || dayPicked.current) return;
        onDateChange(day);
        setNextDay(day);
        const words = n?.slot ? String(n.slot) : '';
        const match = words ? SLOTS.find((x) => slotKey(x.value) === slotKey(words)) : undefined;
        if (match && !slotPicked.current) onTimeSlotChange(match.value);
      })
      .catch(() => { /* the day the window opened with stays */ });
    return () => { live = false; };
    // Once per opening; the setters are the caller's state setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, isMove]);

  // Slots already over for the chosen day. When every slot of today is over the day moves to tomorrow; a chosen slot
  // that is over moves to the next open one. Nothing is changed while the window is closed.
  const over = slotsOver(pickupDate);
  const open = SLOTS.filter((s) => !over.has(s.value));
  React.useEffect(() => {
    if (!isOpen || !pickupDate) return;
    if (open.length === 0) {
      onDateChange(isoDaysFromToday(1));
      return;
    }
    if (pickupTimeSlot && over.has(pickupTimeSlot)) onTimeSlotChange(open[0].value);
    // `over` and `open` are worked out from pickupDate and the clock on each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, pickupDate, pickupTimeSlot]);
  const slotOver = !!pickupTimeSlot && over.has(pickupTimeSlot);
  const dayGone = !!pickupDate && pickupDate < todayIso();
  return (
    <Dialog open={isOpen} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-[425px]">
        <DialogHeader>
          <DialogTitle>{isMove ? 'Move Pickup' : isBulk ? 'Schedule Bulk Pickup' : 'Schedule Pickup'}</DialogTitle>
          {isMove && (
            <p className="text-sm text-muted-foreground mt-2">
              The pickup booked now is cancelled with the courier and a new one is asked for the day below, in one step.
            </p>
          )}
          {isBulk && (
            <p className="text-sm text-muted-foreground mt-2">
              Scheduling pickup for <strong>{shipmentCount}</strong> shipment(s)
            </p>
          )}
        </DialogHeader>

        <div className="grid gap-4 py-4">
          <div className="grid gap-2">
            <Label htmlFor="pickupDate">Pickup Date *</Label>
            {/* A calendar DATE, not datetime-local: the carriers book pickups
                by day (Shiprocket: pickup_date ["YYYY-MM-DD"]) and the old
                datetime string was rejected by them on every attempt. `min` is
                the STORE's today (utils/date.ts), not the UTC day (#216). */}
            <Input
              id="pickupDate"
              type="date"
              value={pickupDate}
              onChange={(e) => { dayPicked.current = true; onDateChange(e.target.value); }}
              required
              min={todayIso()}
            />
            {nextDay && nextDay === pickupDate && nextDay > todayIso() && !isMove && (
              <p className="text-xs text-amber-700">
                Starts on the store's next pickup day, {formatCarrierWhen(nextDay, nextDay)}: today's pickup cutoff has passed, or today is not a pickup day. You can pick another day.
              </p>
            )}
            <p className="text-xs text-muted-foreground">The courier's slot preference below is recorded on the shipment; the carrier books by date.</p>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="timeSlot">Time Slot *</Label>
            <Select value={pickupTimeSlot} onValueChange={(v) => { slotPicked.current = true; onTimeSlotChange(v); }}>
              <SelectTrigger id="timeSlot">
                <SelectValue placeholder="Select Time Slot" />
              </SelectTrigger>
              <SelectContent>
                {SLOTS.map((s) => (
                  <SelectItem key={s.value} value={s.value} disabled={over.has(s.value)}>
                    {over.has(s.value) ? `${s.label} (over for today)` : s.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              {over.size > 0
                ? 'Slots that are already over for today cannot be picked. Pick a later slot, or a later day.'
                : 'Select preferred time slot for pickup'}
            </p>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="notes">Notes (Optional)</Label>
            <Textarea
              id="notes"
              value={pickupNotes}
              onChange={(e) => onNotesChange(e.target.value)}
              rows={3}
              placeholder={isBulk ? "Additional notes for bulk pickup..." : "Additional notes for pickup..."}
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            onClick={onSubmit}
            disabled={isSubmitting || !pickupDate || !pickupTimeSlot || slotOver || dayGone}
            className="bg-red-600 hover:bg-red-700 text-white"
          >
            {isSubmitting ? (isMove ? 'Moving...' : 'Scheduling...') : isMove ? 'Move Pickup' : isBulk ? `Schedule Pickup (${shipmentCount})` : 'Schedule Pickup'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default PickupModal;

