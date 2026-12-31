import { useEffect, useState } from 'react';
import { shippingAPI, type TypedCourier } from '../../services/api';
import { Input } from '@/components/ui/input';

const OTHER = '__other';
const FIELD = 'w-full rounded-md border border-input bg-background px-3 py-2 text-sm';

/**
 * Who carries a parcel sent by hand (CHANNEL-STEPS-31DEC): a courier Growcord can track (code and name), or "Other
 * courier" with a typed name and no code. The one picker for every admin form that records such a parcel.
 * A native select: the radix one opens behind the order Modal.
 */
export default function CourierSelect({ id, value, onChange, disabled }: {
  id: string; value: TypedCourier; onChange: (v: TypedCourier) => void; disabled?: boolean;
}) {
  const [list, setList] = useState<Array<{ code: string; name: string }> | null>(null);
  const [failed, setFailed] = useState(false);
  const [otherPicked, setOtherPicked] = useState(false);

  useEffect(() => {
    let live = true;
    shippingAPI.trackedCouriers()
      .then((c) => { if (live) setList(c); })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, []);

  const other = !value.code && (otherPicked || !!value.name);
  const nameBox = (boxId: string) => (
    <Input id={boxId} aria-label="Courier name" placeholder="Courier name" maxLength={60} value={value.name} disabled={disabled}
      onChange={(e) => onChange({ name: e.target.value, code: null })} />
  );

  // A listed courier already held stays selected below, code and all, when the list cannot be read.
  if (failed && !value.code) {
    return (
      <div className="space-y-1">
        {nameBox(id)}
        <p className="text-xs text-muted-foreground">The courier list could not be read. Type the name; the status is updated by hand.</p>
      </div>
    );
  }

  const pick = (v: string) => {
    setOtherPicked(v === OTHER);
    const found = list?.find((c) => c.code === v);
    onChange(found ? { name: found.name, code: found.code } : { name: '', code: null });
  };

  return (
    <div className="space-y-1">
      <select id={id} className={FIELD} value={value.code || (other ? OTHER : '')} disabled={disabled || (!list && !failed)}
        onChange={(e) => pick(e.target.value)}>
        <option value="">{list || failed ? 'Select courier' : 'Loading couriers…'}</option>
        {list?.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}
        {value.code && !list?.some((c) => c.code === value.code) && <option value={value.code}>{value.name}</option>}
        <option value={OTHER}>Other courier</option>
      </select>
      {other && nameBox(`${id}-name`)}
      {failed && <p className="text-xs text-muted-foreground">The courier list could not be read.</p>}
      {(value.code || other) && (
        <p className="text-xs text-muted-foreground">
          {value.code ? "Growcord reads this courier's tracking and updates the order." : 'Not tracked. Update the status by hand.'}
        </p>
      )}
    </div>
  );
}
