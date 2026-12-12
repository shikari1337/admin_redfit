/**
 * Step 3, Groups (INTL-ADMIN-3): put each maker in one of the groups 1 to 8, with a pilot mark and a note. The checks, the
 * sample, the report and the issue all work on one group at a time. The makers come from the overview (those with staged
 * rows); each group's makers and counts are in the overview above.
 */
import React, { useState } from 'react';
import { Btn, Field, SectionCard, SelectInput, TextInput } from '@/components/erp';
import InfoTip from '@/components/common/InfoTip';
import { Notice } from '@/pages/panels/erp/shared';
import { NOTE_MAX, productIdsApi } from '@/lib/v2/productIds';
import { GroupPicker, WriteFailure } from './parts';

export const GroupsStep: React.FC<{
  storeId: string; onGroup: (n: number | null) => void; makers: Array<{ id: string; name: string }>; truncated: boolean; onChanged: () => void;
}> = ({ storeId, onGroup, makers, truncated, onChanged }) => {
  const [maker, setMaker] = useState('');
  const [group, setGroup] = useState<number | null>(null);
  const [pilot, setPilot] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [said, setSaid] = useState('');

  const save = async () => {
    if (!maker || group === null) return;
    setBusy(true);
    setFailure(null);
    try {
      await productIdsApi.setGroup(storeId, maker, { stratum: group, pilot, ...(note.trim() ? { note: note.trim() } : {}) });
      const name = makers.find((m) => m.id === maker)?.name ?? 'The maker';
      setSaid(`${name} is in group ${group}. Any report or trial run of that group, and of the group it left, is out of date now.`);
      setMaker('');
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

  return (
    <SectionCard
      title={<>Groups <InfoTip text="Product ids are issued one group at a time. Put the first makers into one group, check it, issue it, then take the next. A maker sits in one group; putting it in another moves it." /></>}
      description="Put each maker in one of the groups 1 to 8. Only makers with staged rows are listed."
    >
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Maker" className="w-64">
          <SelectInput value={maker} disabled={busy} onChange={(e) => setMaker(e.target.value)}>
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
        <Btn disabled={busy || !maker || group === null} onClick={() => void save()}>{busy ? 'Saving' : 'Put in this group'}</Btn>
      </div>
      {truncated && <p className="mt-1 text-xs text-gray-600">The overview lists at most 500 makers that have no group; stage and group some, and the rest follow.</p>}
      {said && <Notice tone="good" className="mt-3">{said}</Notice>}
      {failure ? <div className="mt-3"><WriteFailure error={failure} /></div> : null}
    </SectionCard>
  );
};

export default GroupsStep;
