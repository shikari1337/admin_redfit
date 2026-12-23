import React, { useEffect, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Btn, TextInput } from '@/components/erp';
import InfoTip from '@/components/common/InfoTip';
import { useAuth } from '@/contexts/AuthContext';
import {
  DEFAULT_KNOBS, KNOBS, SAVE_WHO, canSaveKnobs, changedKnobs, count, errorText,
  type FocusKnobs, type FocusKnobsState, type KnobKey,
} from '@/lib/inventoryFocus';

/**
 * The thresholds that sort products into groups (the store setting `inventoryFocus`). The form starts from the
 * numbers in use, as the server's answers gave them, with this visit's changes. A number no answer has given yet is
 * left empty and marked, never filled with a starting number; once typed (or reset to the starting numbers) it is
 * sent. Saved for the whole store by whoever the registry lets write it (`canSaveKnobs`); anyone may try other numbers
 * on this visit without saving. Only the numbers changed are sent, either way.
 */
const KnobsDialog: React.FC<{
  open: boolean;
  onClose: () => void;
  state: FocusKnobsState;
}> = ({ open, onClose, state }) => {
  const { hasPerm } = useAuth();
  const canSave = canSaveKnobs(hasPerm);
  const [form, setForm] = useState<Record<KnobKey, string>>(() => asText(state.knobs));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  // The form starts again from the numbers in use each time it opens (not while it is open, so typing stays).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (open) { setForm(asText(state.knobs)); setMessage(''); } }, [open]);

  const unread = (k: KnobKey) => state.knobs[k] === undefined;
  const outOfRange = KNOBS.filter((s) => {
    const t = form[s.key].trim();
    if (t === '') return !unread(s.key);
    const v = Number(t);
    return !Number.isFinite(v) || v < s.min || v > s.max;
  });
  const typed: Partial<FocusKnobs> = Object.fromEntries(KNOBS
    .filter((s) => form[s.key].trim() !== '')
    .map((s) => [s.key, Math.round(Number(form[s.key]))]));
  const changed = changedKnobs(state.knobs, typed);
  const anyChange = Object.keys(changed).length > 0;
  const someUnread = KNOBS.some((s) => unread(s.key));

  const save = async () => {
    setBusy(true); setMessage('');
    try {
      await state.save(changed);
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
            How products are sorted into groups. These are the numbers in use now{state.local ? ', some of them tried on this visit only' : ''}.
            {someUnread ? ' An empty box was not given by the server yet; it keeps the store\'s number unless you type one.' : ''}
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
                    value={form[s.key]} aria-invalid={bad || undefined} placeholder={unread(s.key) ? 'Not read' : undefined}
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

        <DialogFooter className="gap-2 sm:gap-0">
          <Btn variant="ghost" onClick={() => setForm(asText(DEFAULT_KNOBS))} disabled={busy}>Starting numbers</Btn>
          <Btn variant="outline" onClick={onClose} disabled={busy}>Cancel</Btn>
          <Btn variant="outline" disabled={busy || outOfRange.length > 0}
            onClick={() => { state.tryForVisit(changed); onClose(); }}>Use on this visit</Btn>
          <span className="flex items-center gap-1">
            <Btn onClick={save} disabled={!canSave || busy || outOfRange.length > 0 || (!anyChange && !state.local)}>
              {busy ? 'Saving' : 'Save for the store'}
            </Btn>
            {!canSave && <InfoTip text={SAVE_WHO} />}
          </span>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

/** The form's boxes: a number read, or empty when no answer has given it. */
function asText(k: Partial<FocusKnobs>): Record<KnobKey, string> {
  return Object.fromEntries(KNOBS.map((s) => [s.key, k[s.key] === undefined ? '' : String(k[s.key])])) as Record<KnobKey, string>;
}

export default KnobsDialog;
