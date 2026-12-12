/**
 * Groups to key (INTL-ADMIN-2 part 1): the first key of the product facts. A group is one maker's one remedy in one form
 * and one pack size; the pharmacist keys the facts the pack's label states once for the ticked packs of the group
 * (at most 100 at a time, the registry's own limit). Starting values come from the catalogue and say where they came from;
 * the facts the label decides are never filled in and never defaulted. Saving sends the first key; a different person then
 * confirms it under "Waiting for a second person". Nothing typed is lost when a call fails, and nothing is sent twice.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Btn, Chip, EmptyRow, Field, SectionCard, SelectInput, TableShell, TBody, Td, TextInput, Th, THead, Tr } from '@/components/erp';
import InfoTip from '@/components/common/InfoTip';
import { Loading, Notice, useLoad } from '@/pages/panels/erp/shared';
import { OrgFailure, ReadFailure } from '@/components/organisation/OrgParts';
import {
  BATCH_PACKS_MAX, NOTE_MAX, batchProblems, fieldRefusals, lostConnection, productFactsApi, registerNotSetUp,
  type FactGroup, type FactsBody,
} from '@/lib/v2/productFacts';
import { factLabel, factValueText, OPTIONAL_LABEL_FACTS, PACK_FACTS_WORDS, SOURCE_WORDS, statusWords } from '../intlWords';
import { FactInput, groupName, heldLabel, keyOf, NotSetUp, packLine, readFact, useFactGroups, useGroupPacks } from './parts';

export interface Pharmacist { name: string; registration: string }

/* ── one group: packs, starting values, the first key ────────────────────── */

const KeyGroup: React.FC<{
  storeId: string; group: FactGroup; pharmacist: Pharmacist; onPharmacist: (p: Pharmacist) => void; onClose: () => void; onKeyed: () => void;
}> = ({ storeId, group, pharmacist, onPharmacist, onClose, onKeyed }) => {
  const gk = useMemo(() => keyOf(group), [group]);
  const packs = useGroupPacks(storeId, gk);
  const proposal = useLoad(() => productFactsApi.proposal(storeId, gk), [storeId, gk]);
  const [ticked, setTicked] = useState<Set<string> | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [started, setStarted] = useState(false);
  const [note, setNote] = useState('');
  const [problems, setProblems] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [done, setDone] = useState('');
  // The packs just keyed in this visit: shown as waiting for the second person, and not ticked again.
  const [waiting, setWaiting] = useState<Set<string>>(new Set());

  const typedFromLabel = proposal.data?.typed_from_the_label ?? [];
  // The starting values, once: only the facts the catalogue or a rule filled, never one the label decides.
  useEffect(() => {
    if (started || !proposal.data) return;
    const init: Record<string, string> = {};
    for (const f of proposal.data.fields) {
      if (f.value != null && f.value !== '' && !typedFromLabel.includes(f.field)) init[f.field] = f.value;
    }
    setValues(init);
    setStarted(true);
  }, [proposal.data, started, typedFromLabel]);

  const keyable = useMemo(() => packs.rows.filter((p) => !!p.gpid), [packs.rows]);
  // Every keyable pack is ticked to begin with, up to the most one batch holds.
  useEffect(() => {
    if (ticked === null && !packs.loading && packs.rows.length > 0) {
      setTicked(new Set(keyable.slice(0, BATCH_PACKS_MAX).map((p) => p.gpid as string)));
    }
  }, [ticked, packs.loading, packs.rows.length, keyable]);
  const chosen = ticked ?? new Set<string>();

  const fields = useMemo(() => {
    const out: string[] = [];
    const add = (f: string) => { if (!out.includes(f)) out.push(f); };
    (proposal.data?.fields ?? []).forEach((f) => add(f.field));
    typedFromLabel.forEach(add);
    OPTIONAL_LABEL_FACTS.forEach(add);
    return out;
  }, [proposal.data, typedFromLabel]);
  const fieldInfo = new Map((proposal.data?.fields ?? []).map((f) => [f.field, f]));

  const toggle = (gpid: string, on: boolean) => {
    const n = new Set(chosen);
    if (on) n.add(gpid); else n.delete(gpid);
    setTicked(n);
  };

  const save = async () => {
    const found: string[] = [];
    const body: FactsBody = {};
    for (const f of fields) {
      const r = readFact(f, values[f] ?? '');
      if (r.problem) found.push(r.problem);
      else if (r.value !== undefined) body[f] = r.value;
    }
    if (chosen.size === 0) found.push('Tick at least one pack.');
    if (chosen.size > BATCH_PACKS_MAX) found.push(`Tick at most ${BATCH_PACKS_MAX} packs; key the rest in a next round.`);
    if (Object.keys(body).length === 0) found.push('Type at least one fact from the label.');
    if (pharmacist.name.trim().length < 2) found.push('Give the pharmacist\'s name.');
    if (pharmacist.registration.trim().length < 2) found.push('Give the pharmacist\'s registration number.');
    setProblems(found);
    if (found.length > 0) return;
    setBusy(true);
    setFailure(null);
    setDone('');
    try {
      const out = await productFactsApi.keyBatch({
        gpids: [...chosen], facts: body,
        pharmacist: { name: pharmacist.name.trim(), registration: pharmacist.registration.trim() },
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      setDone(`Keyed for ${out.item_count} ${out.item_count === 1 ? 'pack' : 'packs'}. A different person now confirms it under "Waiting for a second person".`);
      setWaiting((old) => new Set([...old, ...chosen]));
      setValues({});
      setStarted(true);
      setNote('');
      setTicked(new Set());
      onKeyed();
    } catch (e) {
      setFailure(e);
    } finally {
      setBusy(false);
    }
  };

  const refused = failure ? batchProblems(failure) : [];
  // A refused fact is named by its plain label, with the server's sentence beside its input; one the form has no input for is listed.
  const refusedFacts = failure ? fieldRefusals(failure) : [];
  const refusedBy = new Map(refusedFacts.filter((r) => fields.includes(r.field)).map((r) => [r.field, r.message]));
  // Each refused pack once, named as the list shows it, with the server's own sentence.
  const packNames = new Map(packs.rows.filter((p) => p.gpid).map((p) => [p.gpid as string, packLine(p)]));
  const refusedPacks = [...new Map(refused.filter((p) => p.gpid).map((p) => [p.gpid as string, p.message])).entries()];
  const refusedOther = refused.filter((p) => !p.gpid && p.field !== 'remedy' && p.field !== 'pack_quantity' && p.field !== 'pack_unit');
  const mixedRemedy = refused.some((p) => p.field === 'remedy');
  const mixedPack = refused.some((p) => p.field === 'pack_quantity' || p.field === 'pack_unit');

  return (
    <SectionCard
      title={<>{groupName(group)}</>}
      description={`${group.brand ?? 'Maker not named'}. ${group.packs} ${group.packs === 1 ? 'pack' : 'packs'} in this group, ${group.minted} with a product id.`}
      action={<Btn variant="outline" size="sm" onClick={onClose} disabled={busy}>Close</Btn>}
    >
      {done && <Notice tone="good" className="mb-3">{done}</Notice>}

      <h3 className="mb-1 text-sm font-semibold text-gray-900">Packs <InfoTip text={`All packs with a product id are ticked, up to ${BATCH_PACKS_MAX} at a time. Untick a pack to key it apart, for example one potency.`} /></h3>
      {packs.error ? (
        registerNotSetUp(packs.error) ? <NotSetUp /> : <ReadFailure error={packs.error} what="The packs" onRetry={packs.reload} />
      ) : packs.loading && packs.rows.length === 0 ? <Loading label="Reading the packs" /> : (
        <>
          <TableShell>
            <table className="w-full text-sm">
              <THead><Th><span className="sr-only">Tick</span></Th><Th>Pack</Th><Th>Facts now</Th></THead>
              <TBody>
                {packs.rows.length === 0 && <EmptyRow colSpan={3}>This group holds no pack.</EmptyRow>}
                {packs.rows.map((p) => {
                  const st = p.gpid && waiting.has(p.gpid)
                    ? { text: 'Waiting for the second person', tone: 'amber' as const }
                    : PACK_FACTS_WORDS[p.facts] ?? { text: statusWords(p.facts), tone: 'neutral' as const };
                  return (
                    <Tr key={p.variation_id}>
                      <Td>
                        <input
                          type="checkbox" aria-label={`Key ${packLine(p)}`} disabled={!p.gpid || busy}
                          checked={!!p.gpid && chosen.has(p.gpid)} onChange={(e) => p.gpid && toggle(p.gpid, e.target.checked)}
                        />
                      </Td>
                      <Td className="text-gray-900">{packLine(p)}{!p.gpid && <span className="text-xs text-gray-500"> No product id yet</span>}</Td>
                      <Td><Chip tone={st.tone}>{st.text}</Chip></Td>
                    </Tr>
                  );
                })}
              </TBody>
            </table>
          </TableShell>
          {packs.hasMore && <div className="pt-2"><Btn variant="outline" size="sm" onClick={packs.more} disabled={packs.loading}>{packs.loading ? 'Reading' : 'Show more packs'}</Btn></div>}
          <p className="pt-1 text-xs text-gray-600">{chosen.size} of {keyable.length} {keyable.length === 1 ? 'pack' : 'packs'} ticked.</p>
        </>
      )}

      <h3 className="mb-1 mt-5 text-sm font-semibold text-gray-900">
        Facts <InfoTip text="Starting values come from the catalogue or a rule and say where from; check each against the label. The facts the label decides are empty: type each one from the label. A fact you leave empty is recorded as not known." />
      </h3>
      {proposal.error ? (
        registerNotSetUp(proposal.error) ? <NotSetUp /> : <ReadFailure error={proposal.error} what="The starting values" onRetry={() => void proposal.reload()} />
      ) : proposal.loading ? <Loading label="Reading the starting values" /> : (
        <>
        {(proposal.data?.already_held ?? []).length > 0 && (
          <div className="mb-3 space-y-1">
            <div className="text-xs font-medium text-gray-600">Already held by these packs</div>
            <ul className="space-y-0.5 text-sm text-gray-800">
              {(proposal.data?.already_held ?? []).map((h) => {
                const total = proposal.data?.packs ?? 0;
                const label = typedFromLabel.includes(h.field);
                const who = h.held ? 'held' : h.packs_holding > 0 ? `held by ${h.packs_holding} of ${total} packs` : 'not held';
                const shownValue = !label && h.value != null && h.value !== '' ? `: ${factValueText(h.value)}` : '';
                return <li key={h.field}>{heldLabel(h.field)}, {who}{shownValue}</li>;
              })}
            </ul>
            <p className="text-xs text-amber-700">Saving replaces all the facts of a pack. A fact a pack holds today and you leave empty here is dropped.</p>
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {fields.map((f) => {
            const info = fieldInfo.get(f);
            const fromLabel = typedFromLabel.includes(f);
            return (
              <div key={f} className="space-y-1">
                <FactInput field={f} value={values[f] ?? ''} disabled={busy} problem={refusedBy.get(f)} onChange={(v) => setValues({ ...values, [f]: v })} />
                {fromLabel
                  ? <p className="text-xs text-gray-600">Type from the label.</p>
                  : info && <p className="text-xs text-gray-600">{SOURCE_WORDS[info.source] ?? info.source}{info.note ? <> <InfoTip text={info.note} /></> : null}</p>}
              </div>
            );
          })}
        </div>
        </>
      )}

      <h3 className="mb-1 mt-5 text-sm font-semibold text-gray-900">
        The pharmacist <InfoTip text="The named pharmacist who sets these facts. Type the name and the registration number each time; they are kept only while this page stays open, in no storage of the browser." />
      </h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name"><TextInput value={pharmacist.name} disabled={busy} autoComplete="off" onChange={(e) => onPharmacist({ ...pharmacist, name: e.target.value })} /></Field>
        <Field label="Registration number"><TextInput value={pharmacist.registration} disabled={busy} autoComplete="off" onChange={(e) => onPharmacist({ ...pharmacist, registration: e.target.value })} /></Field>
      </div>
      <Field label={<>Note for the second person <InfoTip text={`Optional, at most ${NOTE_MAX} characters.`} /></>} className="mt-3">
        <TextInput value={note} maxLength={NOTE_MAX} disabled={busy} onChange={(e) => setNote(e.target.value)} />
      </Field>

      {problems.length > 0 && <ul className="mt-3 list-disc space-y-0.5 pl-5 text-sm text-amber-700">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
      {failure ? (
        lostConnection(failure) ? (
          <Notice tone="warn" className="mt-3">The server could not be reached. Nothing you typed was lost; press Save the first key again when the connection is back.</Notice>
        ) : registerNotSetUp(failure) ? (
          <NotSetUp />
        ) : refused.length > 0 ? (
          <Notice tone="bad" title="These packs cannot be keyed together" className="mt-3">
            {mixedRemedy && <p>The ticked packs belong to more than one remedy. Key one remedy at a time.</p>}
            {mixedPack && <p>The facts you typed depend on the pack size, and the ticked packs have more than one. Key one pack size at a time.</p>}
            {refusedPacks.map(([gpid, message]) => <p key={gpid}>{packNames.get(gpid) ?? 'A pack'}: {message}</p>)}
            {refusedOther.map((p, i) => <p key={`o-${i}`}>{p.message}</p>)}
            <p>Nothing was saved. Remove the packs named here, or correct them, and save again.</p>
          </Notice>
        ) : refusedFacts.length > 0 ? (
          <Notice tone="bad" title="Some facts were not accepted" className="mt-3">
            {refusedFacts.map((r, i) => <p key={`${r.field}-${i}`}>{factLabel(r.field)}: {r.message}</p>)}
            <p>Nothing was saved. Correct them and save again.</p>
          </Notice>
        ) : <OrgFailure error={failure} className="mt-3" />
      ) : null}
      <div className="mt-4"><Btn onClick={() => void save()} disabled={busy}>{busy ? 'Saving' : 'Save the first key'}</Btn></div>
    </SectionCard>
  );
};

/* ── the list of groups ──────────────────────────────────────────────────── */

export const GroupsToKey: React.FC<{ storeId: string; pharmacist: Pharmacist; onPharmacist: (p: Pharmacist) => void; onKeyed: () => void }> = ({
  storeId, pharmacist, onPharmacist, onKeyed,
}) => {
  const [maker, setMaker] = useState('');
  const [form, setForm] = useState('');
  const [find, setFind] = useState('');
  const [needing, setNeeding] = useState(false);
  const [open, setOpen] = useState<FactGroup | null>(null);
  const filter = useMemo(() => ({ brand_id: maker, form, ...(needing ? { facts: 'none' as const } : {}) }), [maker, form, needing]);
  const groups = useFactGroups(storeId, filter);
  const { refresh: refreshGroups } = groups;
  const shown = useMemo(() => {
    const q = find.trim().toLowerCase();
    return q ? groups.rows.filter((g) => `${g.remedy ?? ''} ${g.brand ?? ''}`.toLowerCase().includes(q)) : groups.rows;
  }, [groups.rows, find]);

  return (
    <div className="space-y-6">
      <SectionCard
        title={<>Groups to key <InfoTip text="A group is one maker's one remedy in one form and one pack size. You key the facts of the pack's label once for the group; a second person then confirms them." /></>}
        description="Choose a group, type the facts from its label, and save the first key."
        flush
      >
        <div className="flex flex-wrap items-end gap-3 px-5 py-3">
          <Field label="Maker">
            <SelectInput value={maker} onChange={(e) => setMaker(e.target.value)}>
              <option value="">All makers</option>
              {[...groups.makers.entries()].sort((a, b) => a[1].localeCompare(b[1])).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </SelectInput>
          </Field>
          <Field label="Form">
            <SelectInput value={form} onChange={(e) => setForm(e.target.value)}>
              <option value="">All forms</option>
              {[...groups.forms].sort().map((f) => <option key={f} value={f}>{f}</option>)}
            </SelectInput>
          </Field>
          <Field label="Show">
            <SelectInput value={needing ? 'none' : 'all'} onChange={(e) => setNeeding(e.target.value === 'none')}>
              <option value="all">All groups</option>
              <option value="none">Groups that still need keying</option>
            </SelectInput>
          </Field>
          <Field label="Find in the groups shown"><TextInput value={find} onChange={(e) => setFind(e.target.value)} /></Field>
        </div>
        {groups.makersTruncated && <p className="px-5 text-xs text-gray-600">The maker list shows only the first makers of this set; use the find box for the others.</p>}
        {groups.error ? (
          registerNotSetUp(groups.error) ? <NotSetUp /> : <ReadFailure error={groups.error} what="The groups" onRetry={groups.reload} className="m-4" />
        ) : groups.loading && groups.rows.length === 0 ? (
          <Loading label="Reading the groups" className="px-5" />
        ) : groups.rows.length === 0 && !groups.hasMore && !maker && !form && !needing ? (
          <NotSetUp />
        ) : (
          <>
            <TableShell className="rounded-none border-0 shadow-none">
              <table className="w-full text-sm">
                <THead>
                  <Th>Maker</Th><Th>Remedy</Th><Th>Form</Th><Th>Pack</Th><Th num>Packs</Th><Th num>With a product id</Th>
                  <Th num>Accepted</Th><Th num>Waiting to be accepted</Th><Th num>No facts</Th><Th><span className="sr-only">Action</span></Th>
                </THead>
                <TBody>
                  {shown.length === 0 && <EmptyRow colSpan={10}>No group matches.</EmptyRow>}
                  {shown.map((g, i) => (
                    <Tr key={`${g.brand_id ?? ''}|${g.remedy_key}|${g.pack_quantity ?? ''}|${g.pack_unit ?? ''}|${i}`}>
                      <Td muted>{g.brand ?? ''}</Td>
                      <Td className="font-medium text-gray-900">{g.remedy ?? ''}</Td>
                      <Td muted>{g.form ?? ''}</Td>
                      <Td muted>{g.pack_quantity || g.pack_unit ? `${g.pack_quantity ?? ''} ${g.pack_unit ?? ''}`.trim() : ''}</Td>
                      <Td num>{g.packs}</Td><Td num>{g.minted}</Td><Td num>{g.with_accepted_facts}</Td><Td num>{g.with_pending_facts}</Td><Td num>{g.with_no_facts}</Td>
                      <Td className="text-right">
                        <Btn size="sm" variant="outline" disabled={g.minted === 0} title={g.minted === 0 ? 'No pack of this group has a product id yet.' : undefined} onClick={() => setOpen(g)}>Key facts</Btn>
                      </Td>
                    </Tr>
                  ))}
                </TBody>
              </table>
            </TableShell>
            {groups.hasMore && <div className="p-4"><Btn variant="outline" size="sm" onClick={groups.more} disabled={groups.loading}>{groups.loading ? 'Reading' : 'Show more groups'}</Btn></div>}
          </>
        )}
      </SectionCard>
      {open && (
        <KeyGroup
          key={`${open.brand_id}|${open.remedy_key}|${open.pack_quantity}|${open.pack_unit}`}
          storeId={storeId} group={open} pharmacist={pharmacist} onPharmacist={onPharmacist}
          onClose={() => setOpen(null)} onKeyed={() => { void refreshGroups(); onKeyed(); }}
        />
      )}
    </div>
  );
};

export default GroupsToKey;
