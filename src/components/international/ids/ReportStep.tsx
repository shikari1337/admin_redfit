/**
 * Step 6, Report (INTL-ADMIN-3): a person types their own name and signs the report of one group. The screen shows what the
 * report covers and that any later edit, exclusion or move of a maker makes it stale. The name is typed each time and never
 * kept; the server also records who is signed in.
 */
import React, { useState } from 'react';
import { Btn, Field, SectionCard, TextInput } from '@/components/erp';
import InfoTip from '@/components/common/InfoTip';
import { ConfirmDialog, Notice } from '@/pages/panels/erp/shared';
import { SIGNER_MAX, productIdsApi, type ReportAnswer } from '@/lib/v2/productIds';
import { GatesState, GroupPicker, WriteFailure, useGates } from './parts';

export const ReportStep: React.FC<{ storeId: string; group: number | null; onGroup: (n: number | null) => void }> = ({ storeId, group, onGroup }) => {
  const read = useGates(storeId, group);
  const [name, setName] = useState('');
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [signed, setSigned] = useState<ReportAnswer | null>(null);

  const sign = async () => {
    if (group === null) return;
    setBusy(true);
    setFailure(null);
    try {
      setSigned(await productIdsApi.sign(storeId, group, name.trim()));
      setAsking(false);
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
      <GroupPicker value={group} onChange={(n) => { onGroup(n); setSigned(null); }} disabled={busy} />
      <div className="mt-4">
        <GatesState read={read} group={group}>
          {(g) => (
            <div className="space-y-3">
              <p className="text-sm text-gray-800">
                The report would cover group {g.stratum}, {g.rows} staged {g.rows === 1 ? 'row' : 'rows'}.
                {' '}Result now: {g.passed ? 'all ten checks pass' : 'some checks fail'}.
                {g.sample ? ` Sample: ${g.sample.state.reviewed} of ${g.sample.state.size} judged, ${g.sample.state.errors} ${g.sample.state.errors === 1 ? 'error' : 'errors'}${g.sample.state.same_content ? '' : ', drawn before the rows last changed'}.` : ' No sample is drawn.'}
              </p>
              {g.report_id ? (
                <Notice tone="good">A signed report covers the rows as they are now. Nothing needs signing. If you change a row, exclude one or move a maker, it goes stale and must be signed again.</Notice>
              ) : (
                <Notice tone="warn">No signed report covers the rows as they are now. If one was signed earlier, a later correction, exclusion or move of a maker made it stale.</Notice>
              )}
              {signed && <Notice tone={signed.passed ? 'good' : 'warn'}>The report is signed and kept. {signed.passed ? 'It passed.' : 'It did not pass, so it cannot be used to issue.'}</Notice>}
              {!g.passed ? <p className="text-sm text-gray-700">A report is signed only when all ten checks pass. Use the Checks step to see what is left.</p> : (
                <div className="flex flex-wrap items-end gap-3">
                  <Field label="Your full name" className="w-72">
                    <TextInput value={name} maxLength={SIGNER_MAX} autoComplete="off" disabled={busy} onChange={(e) => setName(e.target.value)} />
                  </Field>
                  <Btn disabled={busy || name.trim().length === 0} onClick={() => { setFailure(null); setAsking(true); }}>Sign the report</Btn>
                </div>
              )}
              {failure && !asking ? <WriteFailure error={failure} /> : null}
            </div>
          )}
        </GatesState>
      </div>
      <ConfirmDialog open={asking} title="Sign the report" confirmLabel="Sign" busy={busy} onClose={() => { if (!busy) setAsking(false); }} onConfirm={() => void sign()}>
        <p>You sign for group {group}, {read.data?.rows ?? 0} staged rows, as {name.trim()}. The signed report is kept and cannot be changed.</p>
        {failure ? <WriteFailure error={failure} /> : null}
      </ConfirmDialog>
    </SectionCard>
  );
};

export default ReportStep;
