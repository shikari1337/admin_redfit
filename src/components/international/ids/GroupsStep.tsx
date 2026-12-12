/**
 * Step 3, Groups (INTL-ADMIN-3): put each maker in one of the groups 1 to 8, with a pilot mark and a note. The checks, the
 * sample, the report and the issue all work on one group at a time. The server offers no list of which maker sits in which
 * group; what it does show is how many staged rows each group holds, read when this step opens.
 */
import React, { useEffect, useState } from 'react';
import { Btn, EmptyRow, Field, SectionCard, SelectInput, TableShell, TBody, TextInput, Td, Th, THead, Tr } from '@/components/erp';
import InfoTip from '@/components/common/InfoTip';
import { Loading, Notice } from '@/pages/panels/erp/shared';
import { GROUPS_MAX, NOTE_MAX, idsNotSetUp, productIdsApi } from '@/lib/v2/productIds';
import { GroupPicker, IdsNotSetUp, IdsReadFailure, WriteFailure, useMakers } from './parts';

export const GroupsStep: React.FC<{ storeId: string; onGroup: (n: number | null) => void }> = ({ storeId, onGroup }) => {
  const makers = useMakers(storeId);
  const [maker, setMaker] = useState('');
  const [group, setGroup] = useState<number | null>(null);
  const [pilot, setPilot] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [said, setSaid] = useState('');
  const [counts, setCounts] = useState<Array<{ n: number; rows: number | null }> | null>(null);
  const [countError, setCountError] = useState<unknown>(null);
  const [reads, setReads] = useState(0);

  useEffect(() => {
    let live = true;
    setCounts(null);
    setCountError(null);
    (async () => {
      const out = await Promise.allSettled(Array.from({ length: GROUPS_MAX }, (_, i) => productIdsApi.gates(storeId, i + 1)));
      if (!live) return;
      const firstFail = out.find((o) => o.status === 'rejected') as PromiseRejectedResult | undefined;
      if (firstFail && out.every((o) => o.status === 'rejected')) { setCountError(firstFail.reason); return; }
      setCounts(out.map((o, i) => ({ n: i + 1, rows: o.status === 'fulfilled' ? o.value.rows : null })));
    })();
    return () => { live = false; };
  }, [storeId, reads]);

  const save = async () => {
    if (!maker || group === null) return;
    setBusy(true);
    setFailure(null);
    try {
      await productIdsApi.setGroup(storeId, maker, { stratum: group, pilot, ...(note.trim() ? { note: note.trim() } : {}) });
      const name = makers.makers.find((m) => m.id === maker)?.name ?? 'The maker';
      setSaid(`${name} is in group ${group}. Any report or trial run of that group, and of the group it left, is out of date now.`);
      setMaker('');
      setNote('');
      setPilot(false);
      onGroup(group);
      setReads((r) => r + 1);
    } catch (e) {
      setFailure(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <SectionCard
      title={<>Groups <InfoTip text="Product ids are issued one group at a time. Put the first makers into one group, check it, issue it, then take the next. A maker sits in one group; putting it in another moves it." /></>}
      description="Put each maker in one of the groups 1 to 8."
    >
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Maker" className="w-64">
          <SelectInput value={maker} disabled={busy || makers.loading} onChange={(e) => setMaker(e.target.value)}>
            <option value="">{makers.loading ? 'Reading the makers' : 'Choose a maker'}</option>
            {makers.makers.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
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
      {makers.error ? <div className="mt-2"><IdsReadFailure error={makers.error} what="The makers" onRetry={() => window.location.reload()} /></div> : null}
      {makers.truncated && <p className="mt-1 text-xs text-gray-600">The list of makers is cut short by the server.</p>}
      {said && <Notice tone="good" className="mt-3">{said}</Notice>}
      {failure ? <div className="mt-3"><WriteFailure error={failure} /></div> : null}

      <h3 className="mb-1 mt-5 text-sm font-semibold text-gray-900">Rows in each group</h3>
      {countError ? (idsNotSetUp(countError) ? <IdsNotSetUp /> : <IdsReadFailure error={countError} what="The groups" onRetry={() => setReads((r) => r + 1)} />)
        : !counts ? <Loading label="Reading the groups" /> : (
          <TableShell>
            <table className="w-full text-sm">
              <THead><Th>Group</Th><Th num>Staged rows</Th></THead>
              <TBody>
                {counts.length === 0 && <EmptyRow colSpan={2}>No group read.</EmptyRow>}
                {counts.map((c) => <Tr key={c.n}><Td className="text-gray-900">Group {c.n}</Td><Td num>{c.rows ?? 'Could not be read'}</Td></Tr>)}
              </TBody>
            </table>
          </TableShell>
        )}
    </SectionCard>
  );
};

export default GroupsStep;
