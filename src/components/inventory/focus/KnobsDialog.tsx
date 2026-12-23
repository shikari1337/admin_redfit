import React, { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Btn, TextInput } from '@/components/erp';
import InfoTip from '@/components/common/InfoTip';
import { useAuth } from '@/contexts/AuthContext';
import {
  DEFAULT_KNOBS, KNOBS, cleanKnobs, count, errorText,
  type FocusKnobs, type FocusKnobsState, type KnobKey,
} from '@/lib/inventoryFocus';

/**
 * The thresholds that sort products into groups (the store setting `inventoryFocus`). Saved for the whole store by a
 * person who may change inventory settings; anyone may try other numbers on this visit without saving.
 */
const KnobsDialog: React.FC<{
  open: boolean;
  onClose: () => void;
  state: FocusKnobsState;
}> = ({ open, onClose, state }) => {
  const { hasPerm } = useAuth();
  const canSave = hasPerm('inventory.manage') || hasPerm('settings.manage');
  const [form, setForm] = useState<Record<KnobKey, string>>(() => asText(state.knobs));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => { if (open) { setForm(asText(state.knobs)); setMessage(''); } }, [open, state.knobs]);

  const outOfRange = KNOBS.filter((s) => {
    const n = Number(form[s.key]);
    return form[s.key].trim() === '' || !Number.isFinite(n) || n < s.min || n > s.max;
  });
  const next = (): FocusKnobs => cleanKnobs(form);

  const save = async () => {
    setBusy(true); setMessage('');
    try {
      await state.save(next());
      onClose();
    } catch (e) {
      setMessage(errorText(e, 'The thresholds were not saved.'));
    } finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto bg-white sm:max-w-2xl" data-testid="focus-knobs">
        <DialogHeader>
          <DialogTitle>Thresholds</DialogTitle>
          <DialogDescription>
            How products are sorted into groups. {state.stored ? 'Your store saved these.' : 'These are the starting numbers; your store has not saved its own yet.'}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-x-5 gap-y-3 sm:grid-cols-2">
          {KNOBS.map((s) => {
            const bad = outOfRange.includes(s);
            return (
              <label key={s.key} className="flex flex-col gap-1">
                <span className="flex items-center gap-1 text-xs font-medium text-gray-700">
                  {s.label}
                  <InfoTip text={s.help} where={`From ${count(s.min)} to ${count(s.max)}. Starts at ${count(s.def)}.`} />
                </span>
                <span className="flex items-center gap-2">
                  <TextInput type="number" inputMode="numeric" min={s.min} max={s.max} step={1}
                    value={form[s.key]} aria-invalid={bad || undefined}
                    onChange={(e) => setForm((f) => ({ ...f, [s.key]: e.target.value }))}
                    className={bad ? 'w-28 border-red-300' : 'w-28'} />
                  <span className="text-xs text-gray-500">{s.unit}</span>
                </span>
                {bad && <span className="text-xs text-red-700">From {count(s.min)} to {count(s.max)}</span>}
              </label>
            );
          })}
        </div>

        {message && <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{message}</div>}
        {!canSave && (
          <div className="text-xs text-gray-500">Saving for the store needs the manage inventory permission. You can still try other numbers on this visit.</div>
        )}

        <DialogFooter className="gap-2 sm:gap-0">
          <Btn variant="ghost" onClick={() => setForm(asText(DEFAULT_KNOBS))} disabled={busy}>Starting numbers</Btn>
          <Btn variant="outline" onClick={onClose} disabled={busy}>Cancel</Btn>
          <Btn variant="outline" disabled={busy || outOfRange.length > 0}
            onClick={() => { state.tryForVisit(next()); onClose(); }}>Use on this visit</Btn>
          {canSave && (
            <Btn onClick={save} disabled={busy || outOfRange.length > 0}>{busy ? 'Saving' : 'Save for the store'}</Btn>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

function asText(k: FocusKnobs): Record<KnobKey, string> {
  return Object.fromEntries(KNOBS.map((s) => [s.key, String(k[s.key])])) as Record<KnobKey, string>;
}

export default KnobsDialog;
