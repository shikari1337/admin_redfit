/**
 * Waiting for a second person (INTL-ADMIN-2 part 1): the second key of the product facts. A batch another person keyed
 * waits here. The facts as keyed are shown for every fact that is NOT a gate fact; the gate facts the batch holds are never
 * shown: the second person types each of them again from the label, and the registry publishes only when they match.
 * The person who keyed a batch is not offered the form. A mismatch names the facts that differ and keeps what was typed.
 */
import React, { useState } from 'react';
import { Btn, EmptyRow, SectionCard, TableShell, TBody, Td, Th, THead, Tr } from '@/components/erp';
import InfoTip from '@/components/common/InfoTip';
import { Loading, Notice, ReasonDialog, useLoad } from '@/pages/panels/erp/shared';
import { OrgFailure, ReadFailure } from '@/components/organisation/OrgParts';
import { DISCARD_REASON, batchProblems, fieldRefusals, lostConnection, mismatchFields, productFactsApi, refusalOf, registerNotSetUp, type FactBatch } from '@/lib/v2/productFacts';
import { formatDateTime } from '@/utils/date';
import { factLabel, factValueText, FACT_META, GATE_FACTS } from '../intlWords';
import { FactInput, NotSetUp, readFact } from './parts';

/** The server says the signed-in person keyed this batch (an optional answer field; nothing is guessed from an id). */
const keyedByMe = (b: FactBatch): boolean => b.keyed_by_you === true;

/** Refusals that say the batch is no longer what was read. */
const BATCH_LIST_MAX = 50;
const STALE = ['passport.conflict', 'passport.batch_hash_mismatch', 'passport.batch_refused'];

/** A pack of the batch by its words (remedy, potency, pack) where the read gives them; its product id only when it does not. */
const itemWords = (b: FactBatch | null, gpid: string): string => {
  const i = b?.items.find((x) => x.gpid === gpid)?.item;
  return i ? [i.remedy, i.potency, i.pack].filter(Boolean).join(', ') : gpid;
};

const BatchPanel: React.FC<{ id: string; onClose: () => void; onDone: (said: string) => void; onStale: () => void }> = ({ id, onClose, onDone, onStale }) => {
  const read = useLoad(() => productFactsApi.batch(id), [id]);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [problems, setProblems] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [discarding, setDiscarding] = useState(false);
  const [discardFailure, setDiscardFailure] = useState<unknown>(null);
  const b = read.data;

  // The gate facts to type again: the server names them (`gate_facts_held`, which also keeps their values out of the body);
  // only an older server, which sends no such list, is read from the body.
  const heldGates = !b ? [] : b.gate_facts_held ? GATE_FACTS.filter((f) => b.gate_facts_held?.includes(f)) : GATE_FACTS.filter((f) => b.body[f] != null);
  const shownFacts = b ? Object.entries(b.body).filter(([k, v]) => !GATE_FACTS.includes(k) && v != null && !(Array.isArray(v) && v.length === 0)) : [];

  const confirm = async () => {
    if (!b) return;
    const found: string[] = [];
    const second: Record<string, string | number | boolean> = {};
    for (const f of heldGates) {
      const t = (typed[f] ?? '').trim();
      if (!t) { found.push(`${factLabel(f)}: type it from the label.`); continue; }
      const r = readFact(f, t);
      if (r.problem) found.push(r.problem);
      else if (r.value !== undefined) second[f] = r.value;
    }
    setProblems(found);
    if (found.length > 0) return;
    setBusy(true);
    setFailure(null);
    try {
      const out = await productFactsApi.confirm(b.id, b.body_sha256, second);
      onDone(`Confirmed. The facts were published for ${out.published.length} ${out.published.length === 1 ? 'pack' : 'packs'}; accept them in the store under "Accept in the store".`);
    } catch (e) {
      setFailure(e);
      // The batch changed meanwhile (closed, hash no longer matches, a pack taken down): the list is read again.
      if (STALE.includes(refusalOf(e).code)) onStale();
    } finally {
      setBusy(false);
    }
  };

  const discard = async (reason: string) => {
    if (!b) return;
    setBusy(true);
    setDiscardFailure(null);
    try {
      await productFactsApi.discard(b.id, reason);
      setDiscarding(false);
      onDone('The batch was discarded. Nothing was published.');
    } catch (e) {
      setDiscardFailure(e);
    } finally {
      setBusy(false);
    }
  };

  const differ = failure ? mismatchFields(failure) : [];
  const code = failure ? refusalOf(failure).code : '';

  return (
    <SectionCard
      title="One batch of facts"
      description="Check the facts against the label, type the marked facts again, and confirm."
      action={<Btn variant="outline" size="sm" onClick={onClose} disabled={busy}>Close</Btn>}
    >
      {read.loading ? <Loading label="Reading the batch" /> : read.error ? (
        registerNotSetUp(read.error) ? <NotSetUp /> : <ReadFailure error={read.error} what="The batch" onRetry={() => void read.reload()} />
      ) : b && (
        <div className="space-y-4">
          <p className="text-sm text-gray-700">
            Keyed {formatDateTime(b.created_at)}. Pharmacist {b.pharmacist.name}, registration {b.pharmacist.registration}.
            {b.note ? ` Note: ${b.note}` : ''}
          </p>
          <div>
            <h3 className="mb-1 text-sm font-semibold text-gray-900">Packs ({b.item_count})</h3>
            <TableShell>
              <table className="w-full text-sm">
                <THead><Th>Maker</Th><Th>Remedy</Th><Th>Form</Th><Th>Potency</Th><Th>Pack</Th></THead>
                <TBody>
                  {b.items.length === 0 && <EmptyRow colSpan={5}>No pack is listed.</EmptyRow>}
                  {b.items.map((i) => (
                    <Tr key={i.gpid}>
                      <Td muted>{i.item?.brand ?? ''}</Td>
                      <Td className="text-gray-900">{i.item?.remedy ?? 'No longer visible'}</Td>
                      <Td muted>{i.item?.form ?? ''}</Td><Td muted>{i.item?.potency ?? ''}</Td><Td muted>{i.item?.pack ?? ''}</Td>
                    </Tr>
                  ))}
                </TBody>
              </table>
            </TableShell>
          </div>
          <div>
            <h3 className="mb-1 text-sm font-semibold text-gray-900">Facts as keyed <InfoTip text="The facts marked below as typed again are not shown. That is the point of the second key: you read them from the label yourself." /></h3>
            {shownFacts.length === 0 ? <p className="text-sm text-gray-600">No other fact was keyed.</p> : (
              <ul className="space-y-0.5 text-sm text-gray-800">
                {shownFacts.map(([k, v]) => <li key={k}>{factLabel(k)}: {factValueText(v)}</li>)}
              </ul>
            )}
          </div>

          {keyedByMe(b) ? (
            <Notice tone="warn">You keyed this batch. A different person must confirm it. You may still discard it.</Notice>
          ) : (
            <div>
              <h3 className="mb-1 text-sm font-semibold text-gray-900">Type again from the label</h3>
              {heldGates.length === 0 ? <p className="text-sm text-gray-600">This batch holds none of these facts; confirm it as it is.</p> : (
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {heldGates.map((f) => (
                    <FactInput key={f} field={f} value={typed[f] ?? ''} disabled={busy} onChange={(v) => setTyped({ ...typed, [f]: v })} />
                  ))}
                </div>
              )}
              {problems.length > 0 && <ul className="mt-3 list-disc space-y-0.5 pl-5 text-sm text-amber-700">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
              {failure ? (
                lostConnection(failure) ? (
                  <Notice tone="warn" className="mt-3">The server could not be reached. What you typed is kept; confirm again when the connection is back.</Notice>
                ) : code === 'passport.same_keyer' ? (
                  <Notice tone="warn" className="mt-3">You keyed this batch. A different person must confirm it. What you typed is kept. You may still discard the batch.</Notice>
                ) : code === 'passport.second_key_mismatch' ? (
                  <Notice tone="bad" title="Your entries do not match the first key" className="mt-3">
                    {differ.length > 0 ? <p>These facts differ: {differ.map((f) => FACT_META[f]?.label ?? factLabel(f)).join(', ')}.</p> : <p>{refusalOf(failure).message}</p>}
                    <p>Nothing was published. Look at the label again, correct them and confirm again.</p>
                  </Notice>
                ) : fieldRefusals(failure).length > 0 ? (
                  <Notice tone="bad" title="Some facts were not accepted" className="mt-3">
                    {fieldRefusals(failure).map((r, i) => <p key={`${r.field}-${i}`}>{factLabel(r.field)}: {r.message}</p>)}
                    <p>Nothing was published. Correct them and confirm again.</p>
                  </Notice>
                ) : (
                  <div className="mt-3 space-y-2">
                    <OrgFailure error={failure} />
                    {batchProblems(failure).length > 0 && (
                      <ul className="list-disc space-y-0.5 pl-5 text-sm text-gray-800">
                        {batchProblems(failure).map((p, i) => <li key={`${p.gpid ?? ''}-${i}`}>{p.gpid ? `${itemWords(b, p.gpid)}: ` : ''}{p.message}</li>)}
                      </ul>
                    )}
                  </div>
                )
              ) : null}
              <div className="mt-3 flex flex-wrap gap-2">
                <Btn onClick={() => void confirm()} disabled={busy}>{busy ? 'Confirming' : 'Confirm the facts'}</Btn>
              </div>
            </div>
          )}
          <div><Btn variant="dangerOutline" size="sm" disabled={busy} onClick={() => { setDiscardFailure(null); setDiscarding(true); }}>Discard this batch</Btn></div>
        </div>
      )}
      <ReasonDialog
        open={discarding} title="Discard this batch" confirmLabel="Discard" label="Why this batch is discarded"
        min={DISCARD_REASON.min} max={DISCARD_REASON.max} danger busy={busy}
        onClose={() => { if (!busy) setDiscarding(false); }} onConfirm={(r) => void discard(r)}
      >
        <p>The facts of this batch are thrown away and nothing is published. Key them again to start over.</p>
        {discardFailure ? <OrgFailure error={discardFailure} /> : null}
      </ReasonDialog>
    </SectionCard>
  );
};

export const WaitingSecond: React.FC<{ refresh: number }> = ({ refresh }) => {
  const list = useLoad(async () => (await productFactsApi.batches()).items, [refresh]);
  const [open, setOpen] = useState<string | null>(null);
  const [done, setDone] = useState('');
  return (
    <div className="space-y-6">
      <SectionCard
        title={<>Waiting for a second person <InfoTip text="A batch counts only when a different person has read the label again and typed the marked facts, and they match." /></>}
        description="Batches of facts keyed by one person and waiting for another to confirm."
        flush
      >
        {done && <Notice tone="good" className="m-4">{done}</Notice>}
        {list.loading ? <Loading label="Reading the batches" className="px-5" /> : list.error ? (
          registerNotSetUp(list.error) ? <NotSetUp /> : <ReadFailure error={list.error} what="The batches" onRetry={() => void list.reload()} className="m-4" />
        ) : (
          <TableShell className="rounded-none border-0 shadow-none">
            <table className="w-full text-sm">
              <THead><Th>Keyed</Th><Th>Pharmacist</Th><Th num>Packs</Th><Th>Note</Th><Th><span className="sr-only">Action</span></Th></THead>
              <TBody>
                {(list.data ?? []).length === 0 && <EmptyRow colSpan={5}>No batch is waiting. Facts keyed under "Groups to key" appear here.</EmptyRow>}
                {(list.data ?? []).map((b) => (
                  <Tr key={b.id}>
                    <Td muted className="whitespace-nowrap">{formatDateTime(b.created_at)}</Td>
                    <Td className="text-gray-900">{b.pharmacist.name}</Td>
                    <Td num>{b.item_count}</Td>
                    <Td muted className="max-w-xs truncate" title={b.note ?? undefined}>{b.note ?? ''}</Td>
                    <Td className="text-right"><Btn size="sm" variant="outline" onClick={() => { setDone(''); setOpen(b.id); }}>Open</Btn></Td>
                  </Tr>
                ))}
              </TBody>
            </table>
          </TableShell>
        )}
        {(list.data ?? []).length >= BATCH_LIST_MAX && <p className="px-5 pb-3 text-xs text-gray-600">Showing the newest {BATCH_LIST_MAX} batches. Older ones that still wait appear once these are confirmed or discarded.</p>}
      </SectionCard>
      {open && (
        <BatchPanel
          key={open} id={open} onClose={() => setOpen(null)}
          onDone={(said) => { setOpen(null); setDone(said); void list.reload(); }}
          onStale={() => void list.reload()}
        />
      )}
    </div>
  );
};

export default WaitingSecond;
