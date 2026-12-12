/**
 * Step 5, Sample (INTL-ADMIN-3): draw the sample of one group (300 rows, or every row of a smaller group) and judge each row
 * ok or error with a note. One error fails the check. The server tells how many rows of the sample are judged; the list of
 * the sampled rows is sent only when the sample is drawn, so a sample can be judged in the visit that drew it. Leave and come
 * back, and the sample is drawn again (which replaces the open one).
 */
import React, { useState } from 'react';
import { Btn, Chip, EmptyRow, SectionCard, TableShell, TBody, Td, Th, THead, Tr } from '@/components/erp';
import InfoTip from '@/components/common/InfoTip';
import { ConfirmDialog, Loading, Notice, ReasonDialog } from '@/pages/panels/erp/shared';
import { STAGING_PAGE, VERDICT_NOTE_MAX, productIdsApi, type SampleAnswer, type StagedRow } from '@/lib/v2/productIds';
import { potencyText } from '../intlWords';
import { GatesState, GroupPicker, IdsReadFailure, WriteFailure, useGates } from './parts';

type Verdict = { verdict: 'ok' | 'error'; note?: string };

const Judging: React.FC<{ storeId: string; sample: SampleAnswer; onChanged: () => void }> = ({ storeId, sample, onChanged }) => {
  const want = new Set(sample.variation_ids);
  const [rows, setRows] = useState<Map<string, StagedRow>>(new Map());
  const [after, setAfter] = useState<string | undefined>(undefined);
  const [exhausted, setExhausted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [verdicts, setVerdicts] = useState<Map<string, Verdict>>(new Map());
  const [erroring, setErroring] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);

  /** Reads pages of the group until every sampled row is found (or the group has no more pages). */
  const find = async () => {
    setLoading(true);
    setError(null);
    try {
      const m = new Map(rows);
      let cursor = after;
      let done = exhausted;
      while (!done && [...want].some((id) => !m.has(id))) {
        const p = await productIdsApi.staging(storeId, { stratum: sample.stratum, ...(cursor ? { after: cursor } : {}) });
        p.rows.forEach((r) => { if (want.has(r.variation_id)) m.set(r.variation_id, r); });
        cursor = p.next_after ?? undefined;
        done = p.rows.length < STAGING_PAGE;
      }
      setRows(m);
      setAfter(cursor);
      setExhausted(done);
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  React.useEffect(() => { void find(); }, []);

  const send = async (id: string, v: Verdict) => {
    setBusy(true);
    setFailure(null);
    try {
      await productIdsApi.verdict(storeId, sample.round_id, id, { verdict: v.verdict, ...(v.note ? { note: v.note } : {}) });
      setVerdicts((old) => new Map(old).set(id, v));
      setErroring(null);
      onChanged();
    } catch (e) {
      setFailure(e);
    } finally {
      setBusy(false);
    }
  };

  const list = sample.variation_ids.map((id) => rows.get(id)).filter((r): r is StagedRow => !!r);
  const judged = verdicts.size;
  const errors = [...verdicts.values()].filter((v) => v.verdict === 'error').length;
  return (
    <div className="space-y-3">
      <p className="text-sm text-gray-800">
        {sample.variation_ids.length} rows drawn. Judged in this visit: {judged} of {sample.variation_ids.length}.
        {errors > 0 ? ` ${errors} ${errors === 1 ? 'error' : 'errors'} found.` : ''}
      </p>
      {errors > 0 && <Notice tone="bad">A single error fails the sample check. Correct the rows under Review rows, then draw a new sample.</Notice>}
      {error ? <IdsReadFailure error={error} what="The sampled rows" onRetry={() => void find()} /> : loading && list.length === 0 ? <Loading label="Reading the sampled rows" /> : (
        <TableShell>
          <table className="w-full text-sm">
            <THead><Th>Maker</Th><Th>Remedy</Th><Th>Form</Th><Th>Potency</Th><Th>Pack</Th><Th>Barcode</Th><Th>HSN code</Th><Th>Your verdict</Th><Th><span className="sr-only">Judge</span></Th></THead>
            <TBody>
              {list.length === 0 && <EmptyRow colSpan={9}>No sampled row was read yet.</EmptyRow>}
              {list.map((r) => {
                const v = verdicts.get(r.variation_id);
                return (
                  <Tr key={r.variation_id}>
                    <Td muted>{r.keys.brand ?? ''}</Td><Td className="text-gray-900">{r.keys.remedy ?? ''}</Td><Td muted>{r.keys.form ?? ''}</Td>
                    <Td muted>{potencyText(r.keys.potency)}</Td><Td muted>{r.keys.pack ? `${r.keys.pack.quantity} ${r.keys.pack.unit}` : ''}</Td>
                    <Td muted>{r.keys.gtin ?? ''}</Td><Td muted>{r.keys.hsn ?? ''}</Td>
                    <Td>{v ? <Chip tone={v.verdict === 'ok' ? 'green' : 'red'}>{v.verdict === 'ok' ? 'Right' : 'Wrong'}</Chip> : <span className="text-xs text-gray-500">Not judged</span>}</Td>
                    <Td className="whitespace-nowrap text-right">
                      <Btn size="sm" variant="outline" disabled={busy} onClick={() => void send(r.variation_id, { verdict: 'ok' })}>Right</Btn>{' '}
                      <Btn size="sm" variant="dangerOutline" disabled={busy} onClick={() => { setFailure(null); setErroring(r.variation_id); }}>Wrong</Btn>
                    </Td>
                  </Tr>
                );
              })}
            </TBody>
          </table>
        </TableShell>
      )}
      {!exhausted && !loading && [...want].some((id) => !rows.has(id)) && <Btn variant="outline" size="sm" onClick={() => void find()}>Find more sampled rows</Btn>}
      {failure && !erroring ? <WriteFailure error={failure} /> : null}
      <ReasonDialog
        open={!!erroring} title="This row is wrong" confirmLabel="Record the error" label="What is wrong" min={1} max={VERDICT_NOTE_MAX} danger busy={busy} error={failure}
        onClose={() => { if (!busy) setErroring(null); }} onConfirm={(note) => erroring && void send(erroring, { verdict: 'error', note })}
      >
        <p>Say what is wrong, so the row can be corrected.</p>
      </ReasonDialog>
    </div>
  );
};

export const SampleStep: React.FC<{ storeId: string; group: number | null; onGroup: (n: number | null) => void }> = ({ storeId, group, onGroup }) => {
  const read = useGates(storeId, group);
  const [sample, setSample] = useState<SampleAnswer | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);

  const draw = async () => {
    if (group === null) return;
    setBusy(true);
    setFailure(null);
    try {
      setSample(await productIdsApi.draw(storeId, group));
      setAsking(false);
      await read.reload();
    } catch (e) {
      setFailure(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <SectionCard
      title={<>Sample <InfoTip text="A sample of 300 rows (every row of a smaller group) is drawn and a person judges each one against the label. One error fails the check; fix the rows and draw again. Drawing again replaces the open sample." /></>}
      description="Draw the sample of one group and judge its rows."
    >
      <GroupPicker value={group} onChange={(n) => { onGroup(n); setSample(null); }} disabled={busy} />
      <div className="mt-4">
        <GatesState read={read} group={group}>
          {(g) => (
            <div className="space-y-3">
              <p className="text-sm text-gray-800">
                {g.sample
                  ? `Server state: ${g.sample.state.reviewed} of ${g.sample.state.size} sampled rows judged, ${g.sample.state.errors} ${g.sample.state.errors === 1 ? 'error' : 'errors'}. ${g.sample.state.same_content ? '' : 'This sample was drawn before the rows last changed: draw a new one.'}`
                  : 'No sample is drawn for the rows as they are now.'}
              </p>
              <Btn disabled={busy || g.rows === 0} onClick={() => { setFailure(null); if (g.sample) setAsking(true); else void draw(); }}>{busy ? 'Drawing' : g.sample ? 'Draw a new sample' : 'Draw the sample'}</Btn>
              {g.rows === 0 && <p className="text-xs text-gray-600">This group has no staged row to sample.</p>}
              {failure && !asking ? <WriteFailure error={failure} /> : null}
              {sample && sample.stratum === group && <Judging key={sample.round_id} storeId={storeId} sample={sample} onChanged={() => void read.reload()} />}
              {!sample && g.sample && g.sample.state.reviewed < g.sample.state.size && g.sample.state.same_content && (
                <p className="text-xs text-gray-600">This sample was drawn in an earlier visit, and the server does not send its rows again. To judge the rest, draw a new sample.</p>
              )}
            </div>
          )}
        </GatesState>
      </div>
      <ConfirmDialog open={asking} title="Draw a new sample" confirmLabel="Draw" busy={busy} onClose={() => { if (!busy) setAsking(false); }} onConfirm={() => void draw()}>
        <p>The open sample of group {group} is replaced. Verdicts already given on it do not carry over.</p>
        {failure ? <WriteFailure error={failure} /> : null}
      </ConfirmDialog>
    </SectionCard>
  );
};

export default SampleStep;
