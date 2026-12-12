/**
 * Step 6, Report (INTL-ADMIN-3): shows the latest report of one group (who signed, when, whether it passed, whether it still
 * covers the rows) and lets a person sign a new one with their own name. The name is typed each time and never kept; the
 * server also records who is signed in. Any later edit, exclusion or move of a maker makes a report stale.
 */
import React, { useState } from 'react';
import { Btn, Field, SectionCard, TextInput } from '@/components/erp';
import InfoTip from '@/components/common/InfoTip';
import { ConfirmDialog, Notice } from '@/pages/panels/erp/shared';
import { SIGNER_MAX, productIdsApi } from '@/lib/v2/productIds';
import { formatDateTime } from '@/utils/date';
import { GroupPicker, StateView, WriteFailure, rowsWords, useGroupState } from './parts';

export const ReportStep: React.FC<{ storeId: string; group: number | null; onGroup: (n: number | null) => void }> = ({ storeId, group, onGroup }) => {
  const read = useGroupState(storeId, group);
  const [name, setName] = useState('');
  // What the confirm showed: the group and the figures of the state it was opened from. The sign call sends that group.
  const [asking, setAsking] = useState<{ stratum: number; rows: number; staged?: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);

  const sign = async () => {
    if (!asking) return;
    const target = asking.stratum;
    setBusy(true);
    setFailure(null);
    try {
      await productIdsApi.sign(storeId, target, name.trim());
      setAsking(null);
      setName('');
      await read.reload();
    } catch (e) {
      setFailure(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <SectionCard
      title={<>Report <InfoTip text="Signing says you have read the ten checks and the sample for this group. The report covers exactly the rows as they are now. Any later correction, exclusion or move of a maker makes it stale and it must be signed again." /></>}
      description="Sign the report of one group."
    >
      <GroupPicker value={group} onChange={onGroup} disabled={busy} />
      <div className="mt-4">
        <StateView read={read} group={group}>
          {(s) => {
            const r = s.report;
            const current = !!r && r.passed && r.covers_keys_now;
            return (
              <div className="space-y-3">
                <p className="text-sm text-gray-800">
                  The report would cover group {s.stratum}, {rowsWords(s.rows, s.staged)}. Result now: {s.gates_passed ? 'all ten checks pass' : 'some checks fail'}.
                  {s.sample ? ` Sample: ${s.sample.ok + s.sample.error} of ${s.sample.size} judged, ${s.sample.error} ${s.sample.error === 1 ? 'error' : 'errors'}${s.sample.covers_keys_now ? '' : ', drawn before the rows last changed'}.` : ' No sample is drawn.'}
                </p>
                {r ? (
                  <Notice tone={current ? 'good' : 'warn'} title={current ? 'A signed report covers the rows as they are now' : r.passed ? 'The latest report is stale' : 'The latest report did not pass'}>
                    <p>Signed by {r.signed_by}{r.signed_at ? ` on ${formatDateTime(r.signed_at)}` : ''}. {r.passed ? 'It passed.' : 'It did not pass, so it cannot be used to issue.'}</p>
                    <p>{r.covers_keys_now ? 'It still covers the rows.' : 'The rows changed after it was signed, so it no longer counts. Sign a new one.'}</p>
                  </Notice>
                ) : <Notice tone="warn">No report is signed for this group yet.</Notice>}
                {current ? null : !s.gates_passed ? <p className="text-sm text-gray-700">A report is signed only when all ten checks pass. Use the Checks step to see what is left.</p> : (
                  <div className="flex flex-wrap items-end gap-3">
                    <Field label="Your full name" className="w-72">
                      <TextInput value={name} maxLength={SIGNER_MAX} autoComplete="off" disabled={busy} onChange={(e) => setName(e.target.value)} />
                    </Field>
                    <Btn disabled={busy || name.trim().length === 0} onClick={() => { setFailure(null); setAsking({ stratum: s.stratum, rows: s.rows, staged: s.staged }); }}>Sign the report</Btn>
                  </div>
                )}
                {failure && !asking ? <WriteFailure error={failure} /> : null}
              </div>
            );
          }}
        </StateView>
      </div>
      <ConfirmDialog open={!!asking} title="Sign the report" confirmLabel="Sign" busy={busy} onClose={() => { if (!busy) setAsking(null); }} onConfirm={() => void sign()}>
        <p>You sign for group {asking?.stratum}, {asking ? rowsWords(asking.rows, asking.staged) : ''}, as {name.trim()}. The signed report is kept and cannot be changed.</p>
        {failure ? <WriteFailure error={failure} /> : null}
      </ConfirmDialog>
    </SectionCard>
  );
};

export default ReportStep;
