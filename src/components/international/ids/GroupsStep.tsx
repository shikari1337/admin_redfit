/**
 * Step 3, Groups (INTL-ADMIN-3): put each maker in one of the groups 1 to 8, with a pilot mark and a note. The form shows where
 * the chosen maker stands now and starts its fields from the server's values, because saving overwrites group, pilot mark and
 * note together. A maker that already sits in a group is moved only after a confirm. The makers come from the overview (those
 * with staged rows); each group's makers and counts are in the overview above.
 */
import React, { useState } from 'react';
import { Btn, Field, SectionCard, SelectInput, TextInput } from '@/components/erp';
import InfoTip from '@/components/common/InfoTip';
import { ConfirmDialog, Notice } from '@/pages/panels/erp/shared';
import { NOTE_MAX, productIdsApi, type Overview } from '@/lib/v2/productIds';
import { GroupPicker, WriteFailure, makersOf } from './parts';

interface Now { stratum: number; pilot: boolean; note: string }

/** The group, pilot mark and note the overview holds for a maker, or null when no group holds it. */
function nowOf(o: Overview | null, id: string): Now | null {
  for (const g of o?.groups ?? []) {
    const m = g.makers.find((x) => x.brand_id === id);
    if (m) return { stratum: g.stratum, pilot: m.pilot, note: m.note ?? '' };
  }
  return null;
}

export const GroupsStep: React.FC<{ storeId: string; onGroup: (n: number | null) => void; overview: Overview | null; onChanged: () => void }> = ({ storeId, onGroup, overview, onChanged }) => {
  const makers = makersOf(overview);
  const [maker, setMaker] = useState('');
  const [group, setGroup] = useState<number | null>(null);
  const [pilot, setPilot] = useState(false);
  const [note, setNote] = useState('');
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [said, setSaid] = useState('');

  const now = maker ? nowOf(overview, maker) : null;
  const choose = (id: string) => {
    setMaker(id);
    const n = id ? nowOf(overview, id) : null;
    // The fields start from what the server holds for this maker (not from a default of ours).
    setGroup(n?.stratum ?? null);
    setPilot(n?.pilot ?? false);
    setNote(n?.note ?? '');
  };

  const save = async () => {
    if (!maker || group === null) return;
    setBusy(true);
    setFailure(null);
    try {
      await productIdsApi.setGroup(storeId, maker, { stratum: group, pilot, ...(note.trim() ? { note: note.trim() } : {}) });
      const name = makers.find((m) => m.id === maker)?.name ?? 'The maker';
      setSaid(now && now.stratum === group ? `${name} is saved in group ${group}.` : `${name} is in group ${group}. A signed report or a trial run of that group, and of the group it left, is out of date now.`);
      setAsking(false);
      setMaker('');
      setGroup(null);
      setNote('');
      setPilot(false);
      onGroup(group);
      onChanged();
    } catch (e) {
      setFailure(e);
    } finally {
      setBusy(false);
    }
  };

  const name = makers.find((m) => m.id === maker)?.name ?? 'This maker';
  return (
    <SectionCard
      title={<>Groups <InfoTip text="Product ids are issued one group at a time. Put the first makers into one group, check it, issue it, then take the next. A maker sits in one group; putting it in another moves it." /></>}
      description="Put each maker in one of the groups 1 to 8. Only makers with staged rows are listed."
    >
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Maker" className="w-64">
          <SelectInput value={maker} disabled={busy} onChange={(e) => choose(e.target.value)}>
            <option value="">{makers.length === 0 ? 'No maker has staged rows yet' : 'Choose a maker'}</option>
            {makers.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </SelectInput>
        </Field>
        <GroupPicker value={group} onChange={setGroup} disabled={busy} />
        <Field label={<>Note <InfoTip text={`Optional, up to ${NOTE_MAX} characters.`} /></>} className="w-64">
          <TextInput value={note} maxLength={NOTE_MAX} disabled={busy} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <label className="flex items-center gap-2 pb-2 text-sm text-gray-700">
          <input type="checkbox" checked={pilot} disabled={busy} onChange={(e) => setPilot(e.target.checked)} /> Pilot maker <InfoTip text="Marks a maker of a first seller. It changes nothing else." />
        </label>
        <Btn disabled={busy || !maker || group === null} onClick={() => { setFailure(null); if (now) setAsking(true); else void save(); }}>{busy ? 'Saving' : 'Put in this group'}</Btn>
      </div>
      {maker && (
        <p className="mt-2 text-xs text-gray-700">
          {now ? `Now in group ${now.stratum}${now.pilot ? ', pilot maker' : ''}${now.note ? `, note: ${now.note}` : ''}. Saving replaces its group, pilot mark and note with what is above.` : 'Not in a group yet.'}
        </p>
      )}
      {said && <Notice tone="good" className="mt-3">{said}</Notice>}
      {failure && !asking ? <div className="mt-3"><WriteFailure error={failure} /></div> : null}
      <ConfirmDialog open={asking} title="Move this maker" confirmLabel="Save" busy={busy} onClose={() => { if (!busy) setAsking(false); }} onConfirm={() => void save()}>
        <p>{name} is in group {now?.stratum} now. Saving puts it in group {group}{pilot ? ' as a pilot maker' : ''} and replaces its note.</p>
        {now && group !== now.stratum && <p>A signed report of group {now.stratum} and one of group {group} will need signing again, and their trial runs run again.</p>}
        {failure ? <WriteFailure error={failure} /> : null}
      </ConfirmDialog>
    </SectionCard>
  );
};

export default GroupsStep;
