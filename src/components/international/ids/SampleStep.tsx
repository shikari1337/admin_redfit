/**
 * Step 5, Sample (INTL-ADMIN-3): draw the sample of one group (300 rows, or every row of a smaller group) and judge each row
 * right or wrong with a note. One error fails the check. Everything is read from the server when the step opens: the latest
 * round (from the group's state) and its rows (a page of 50 by position, filtered to the rows not judged yet by default), so
 * a person can leave, come back and go on from the first row not judged. Progress is the server's own counts.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Btn, Chip, EmptyRow, Field, SectionCard, SelectInput, TableShell, TBody, Td, Th, THead, Tr } from '@/components/erp';
import InfoTip from '@/components/common/InfoTip';
import { ConfirmDialog, Loading, Notice, ReasonDialog } from '@/pages/panels/erp/shared';
import { VERDICT_NOTE_MAX, productIdsApi, type SampleHead, type SampleRound } from '@/lib/v2/productIds';
import { formatDateTime } from '@/utils/date';
import { SAMPLE_STATUS_WORDS, packWords, potencyText } from '../intlWords';
import { GroupPicker, IdsReadFailure, StateView, WriteFailure, useGroupState } from './parts';

type Show = 'no' | 'yes' | 'all';

const Judging: React.FC<{ storeId: string; head: SampleHead; onHead: (h: SampleRound) => void }> = ({ storeId, head, onHead }) => {
  const [show, setShow] = useState<Show>('no');
  const [round, setRound] = useState<SampleRound | null>(null);
  const [rows, setRows] = useState<SampleRound['rows']>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [erroring, setErroring] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const seq = useRef(0);
  const canJudge = head.status === 'open' && head.covers_keys_now;

  const load = useCallback(async (after?: number) => {
    const mine = ++seq.current;
    setLoading(true);
    setError(null);
    try {
      const r = await productIdsApi.sampleRows(storeId, head.round_id, { ...(show === 'all' ? {} : { judged: show === 'yes' ? 'yes' as const : 'no' as const }), ...(after !== undefined ? { after } : {}) });
      if (mine !== seq.current) return;
      setRound(r);
      setRows((old) => (after !== undefined ? [...old, ...r.rows] : r.rows));
      onHead(r);
    } catch (e) {
      if (mine === seq.current) setError(e);
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storeId, head.round_id, show]);
  useEffect(() => { void load(); return () => { seq.current += 1; }; }, [load]);

  const send = async (id: string, verdict: 'ok' | 'error', note?: string) => {
    setBusy(true);
    setFailure(null);
    try {
      await productIdsApi.verdict(storeId, head.round_id, id, { verdict, ...(note ? { note } : {}) });
      setErroring(null);
      await load();
    } catch (e) {
      setFailure(e);
    } finally {
      setBusy(false);
    }
  };

  const h = round ?? head;
  const done = h.ok + h.error;
  return (
    <div className="space-y-3">
      <p className="text-sm text-gray-800">
        {SAMPLE_STATUS_WORDS[h.status] ?? h.status}{h.drawn_at ? `, drawn ${formatDateTime(h.drawn_at)}` : ''}. {done} of {h.size} rows judged: {h.ok} right, {h.error} wrong, {h.not_judged} not judged yet.
      </p>
      {!head.covers_keys_now && <Notice tone="warn">The rows changed after this sample was drawn, so it no longer counts. Draw a new sample.</Notice>}
      {head.covers_keys_now && h.error > 0 && <Notice tone="bad">A single error fails the sample check. Correct the rows in Review rows, then draw a new sample.</Notice>}
      {head.covers_keys_now && h.not_judged === 0 && h.error === 0 && h.size > 0 && <Notice tone="good">Every row of the sample is judged and none is wrong. The sample check passes; sign the report next.</Notice>}
      <Field label="Rows" className="w-56">
        <SelectInput value={show} onChange={(e) => setShow(e.target.value as Show)}>
          <option value="no">Not judged yet</option>
          <option value="yes">Already judged</option>
          <option value="all">All rows of the sample</option>
        </SelectInput>
      </Field>
      {error ? <IdsReadFailure error={error} what="The sampled rows" onRetry={() => void load()} /> : loading && rows.length === 0 ? <Loading label="Reading the sampled rows" /> : (
        <TableShell>
          <table className="w-full text-sm">
            <THead><Th>Maker</Th><Th>Remedy</Th><Th>Form</Th><Th>Potency</Th><Th>Pack</Th><Th>Verdict</Th><Th><span className="sr-only">Judge</span></Th></THead>
            <TBody>
              {rows.length === 0 && <EmptyRow colSpan={7}>{show === 'no' ? 'Every row is judged.' : 'No row here.'}</EmptyRow>}
              {rows.map((r) => (
                <Tr key={r.variation_id}>
                  <Td muted>{r.words.brand ?? ''}</Td><Td className="text-gray-900">{r.words.remedy ?? ''}</Td><Td muted>{r.words.form ?? ''}</Td>
                  <Td muted>{potencyText(r.words.potency ?? null)}</Td><Td muted>{r.words.pack ? packWords(r.words.pack.quantity, r.words.pack.unit) : ''}</Td>
                  <Td>{r.verdict ? <span><Chip tone={r.verdict === 'ok' ? 'green' : 'red'}>{r.verdict === 'ok' ? 'Right' : 'Wrong'}</Chip>{r.note ? <span className="ml-2 text-xs text-gray-600">{r.note}</span> : null}</span> : <span className="text-xs text-gray-500">Not judged</span>}</Td>
                  <Td className="whitespace-nowrap text-right">
                    <Btn size="sm" variant="outline" disabled={busy || !canJudge} onClick={() => void send(r.variation_id, 'ok')}>Right</Btn>{' '}
                    <Btn size="sm" variant="dangerOutline" disabled={busy || !canJudge} onClick={() => { setFailure(null); setErroring(r.variation_id); }}>Wrong</Btn>
                  </Td>
                </Tr>
              ))}
            </TBody>
          </table>
        </TableShell>
      )}
      {round?.next_after != null && <Btn variant="outline" size="sm" disabled={loading} onClick={() => void load(round.next_after as number)}>{loading ? 'Reading' : 'Show 50 more rows'}</Btn>}
      {failure && !erroring ? <WriteFailure error={failure} /> : null}
      <ReasonDialog
        open={!!erroring} title="This row is wrong" confirmLabel="Record the error" label="What is wrong" min={1} max={VERDICT_NOTE_MAX} danger busy={busy} error={failure}
        onClose={() => { if (!busy) setErroring(null); }} onConfirm={(note) => erroring && void send(erroring, 'error', note)}
      >
        <p>Say what is wrong, so the row can be corrected.</p>
      </ReasonDialog>
    </div>
  );
};

export const SampleStep: React.FC<{ storeId: string; group: number | null; onGroup: (n: number | null) => void }> = ({ storeId, group, onGroup }) => {
  const read = useGroupState(storeId, group);
  const [asking, setAsking] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);

  const draw = async (target: number) => {
    setBusy(true);
    setFailure(null);
    try {
      await productIdsApi.draw(storeId, target);
      setAsking(null);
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
      <GroupPicker value={group} onChange={onGroup} disabled={busy} />
      <div className="mt-4">
        <StateView read={read} group={group}>
          {(s) => (
            <div className="space-y-3">
              <p className="text-sm text-gray-800">{s.sample ? 'The latest sample of this group is below.' : 'No sample is drawn for this group yet.'}</p>
              <Btn disabled={busy || s.rows === 0} onClick={() => { setFailure(null); if (s.sample && s.sample.covers_keys_now && (s.sample.status === 'open' || s.sample.status === 'passed')) setAsking(s.stratum); else void draw(s.stratum); }}>
                {busy ? 'Drawing' : s.sample ? 'Draw a new sample' : 'Draw the sample'}
              </Btn>
              {s.rows === 0 && <p className="text-xs text-gray-600">This group has no staged row to sample.</p>}
              {failure && !asking ? <WriteFailure error={failure} /> : null}
              {s.sample && <Judging key={s.sample.round_id} storeId={storeId} head={s.sample} onHead={() => undefined} />}
            </div>
          )}
        </StateView>
      </div>
      <ConfirmDialog open={asking !== null} title="Draw a new sample" confirmLabel="Draw" busy={busy} onClose={() => { if (!busy) setAsking(null); }} onConfirm={() => asking !== null && void draw(asking)}>
        <p>The latest sample of group {asking}, which still counts, is replaced. Verdicts already given on it do not carry over, and a signed report that relied on it needs signing again.</p>
        {failure ? <WriteFailure error={failure} /> : null}
      </ConfirmDialog>
    </SectionCard>
  );
};

export default SampleStep;
