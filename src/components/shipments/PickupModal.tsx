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
import { isoDaysFromToday, storeMinutesNow, todayIso } from '../../utils/date';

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
              onChange={(e) => onDateChange(e.target.value)}
              required
              min={todayIso()}
            />
            <p className="text-xs text-muted-foreground">The courier's slot preference below is recorded on the shipment; the carrier books by date.</p>
          </div>

          <div className="grid gap-2">
            <Label htmlFor="timeSlot">Time Slot *</Label>
            <Select value={pickupTimeSlot} onValueChange={onTimeSlotChange}>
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

