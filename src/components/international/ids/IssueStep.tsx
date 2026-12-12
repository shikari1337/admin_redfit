/**
 * Step 7, Trial run and issue (INTL-ADMIN-3): the trial run (always allowed) shows what would be issued for one group. Issuing
 * is offered only when the group's checks pass, a signed report covers its rows as they are now, and a trial run of this visit
 * covers the same rows. It asks for the name of the backup (typed by the person), confirms the group and the count, and runs
 * in batches one after the other, never two calls at once. Pressing it again continues where it stopped. When the server says
 * issuing is switched off, or the register is not set up, the button goes away and one calm line says so.
 */
import React, { useRef, useState } from 'react';
import { Btn, Field, SectionCard, TextInput } from '@/components/erp';
import InfoTip from '@/components/common/InfoTip';
import { ConfirmDialog, Notice } from '@/pages/panels/erp/shared';
import { BACKUP_RULE, MINT_BATCH_DEFAULT, idsNotSetUp, mintingSwitchedOff, problemsNotReady, productIdsApi, type MintAnswer } from '@/lib/v2/productIds';
import { refusalOf } from '@/lib/v2/productFacts';
import { GatesState, GroupPicker, WriteFailure, useGates } from './parts';

const CountsLine: React.FC<{ a: MintAnswer }> = ({ a }) => {
  const c = a.counts;
  return (
    <p className="text-sm text-gray-800">
      {c.items ?? 0} {c.items === 1 ? 'pack' : 'packs'} in {c.families ?? 0} {c.families === 1 ? 'remedy and form' : 'remedies and forms'}.
      {' '}{c.items_minted ?? 0} already {c.items_minted === 1 ? 'has' : 'have'} a product id; {c.items_to_mint ?? 0} would be issued.
    </p>
  );
};

export const IssueStep: React.FC<{ storeId: string; group: number | null; onGroup: (n: number | null) => void }> = ({ storeId, group, onGroup }) => {
  const read = useGates(storeId, group);
  const [trial, setTrial] = useState<MintAnswer | null>(null);
  const [last, setLast] = useState<MintAnswer | null>(null);
  const [issuedNow, setIssuedNow] = useState(0);
  const [backup, setBackup] = useState('');
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [off, setOff] = useState(false);
  const [notReady, setNotReady] = useState(false);
  const [stopped, setStopped] = useState(false);
  const stop = useRef(false);
  const lock = useRef(false);

  const pick = (n: number | null) => { onGroup(n); setTrial(null); setLast(null); setIssuedNow(0); setFailure(null); };

  const doTrial = async () => {
    if (group === null || lock.current) return;
    lock.current = true;
    setBusy(true);
    setFailure(null);
    try {
      setTrial(await productIdsApi.trial(storeId, group));
      await read.reload();
    } catch (e) {
      if (idsNotSetUp(e)) setNotReady(true); else setFailure(e);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  const issue = async () => {
    if (group === null || lock.current) return;
    lock.current = true;
    stop.current = false;
    setBusy(true);
    setFailure(null);
    setStopped(false);
    setAsking(false);
    try {
      for (;;) {
        const a = await productIdsApi.issue(storeId, group, backup.trim(), MINT_BATCH_DEFAULT);
        setLast(a);
        setIssuedNow((n) => n + a.minted_now);
        if (a.problems.length > 0 && problemsNotReady(a.problems)) { setNotReady(true); break; }
        if (a.state !== 'minting') break;
        if (a.minted_now === 0) break;
        if (stop.current) { setStopped(true); break; }
      }
      await read.reload();
    } catch (e) {
      if (mintingSwitchedOff(e)) setOff(true);
      else if (idsNotSetUp(e)) setNotReady(true);
      else { setFailure(e); void read.reload(); }
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };

  const backupOk = backup.trim().length >= BACKUP_RULE.min && backup.trim().length <= BACKUP_RULE.max;
  return (
    <SectionCard
      title={<>Trial run and issue <InfoTip text="The trial run changes nothing; it shows what would be issued. Issuing writes product ids onto the catalogue and cannot be undone by this screen. It runs in batches; if it stops, press it again to continue." /></>}
      description="See what would be issued, then issue the product ids of one group."
    >
      <GroupPicker value={group} onChange={pick} disabled={busy} />
      <div className="mt-4">
        <GatesState read={read} group={group}>
          {(g) => {
            const sameRows = !!trial && trial.content_sha256 === g.content_sha256;
            const staleTrial = !!trial && !sameRows;
            const toIssue = last?.counts.items_to_mint ?? trial?.counts.items_to_mint ?? 0;
            const canIssue = g.passed && !!g.report_id && sameRows && !off && !notReady && (toIssue > 0 || last?.state === 'minting');
            return (
              <div className="space-y-3">
                <p className="text-sm text-gray-800">Group {g.stratum}, {g.rows} staged {g.rows === 1 ? 'row' : 'rows'}.</p>
                <ul className="list-disc space-y-0.5 pl-5 text-sm text-gray-800">
                  <li>{g.passed ? 'All ten checks pass.' : 'Some checks fail. See the Checks step.'}</li>
                  <li>{g.report_id ? 'A signed report covers the rows as they are now.' : 'No signed report covers the rows as they are now. If one was signed earlier, a later correction, exclusion or move of a maker made it stale: sign it again.'}</li>
                  <li>{sameRows ? 'The trial run of this visit covers the same rows.' : staleTrial ? 'The rows changed after the trial run: run it again.' : 'Run the trial run first.'}</li>
                </ul>
                <div className="flex flex-wrap gap-2">
                  <Btn variant="outline" disabled={busy} onClick={() => void doTrial()}>{busy && !asking && !last ? 'Working' : 'Trial run'}</Btn>
                </div>
                {trial && <Notice tone="info" title="What the trial run shows"><CountsLine a={trial} /></Notice>}
                {notReady && <Notice tone="info"><p>Product ids are not issued yet. Growcord switches this on after the product register is set up. Nothing is wrong and you can come back to this step.</p></Notice>}
                {off && !notReady && <Notice tone="info"><p>Issuing is switched off for now. Growcord switches it on after the product register is set up. Nothing is wrong and you can come back to this step.</p></Notice>}
                {canIssue && (
                  <div className="space-y-2 border-t border-gray-100 pt-3">
                    <Field label={<>Name of the backup <InfoTip text="A database backup must be taken before product ids are issued, by your own process. Type the name or file of that backup here so it is recorded with the run." /></>} className="max-w-xl">
                      <TextInput value={backup} maxLength={BACKUP_RULE.max} autoComplete="off" disabled={busy} onChange={(e) => setBackup(e.target.value)} />
                    </Field>
                    <p className="text-xs text-gray-600">{BACKUP_RULE.min} to {BACKUP_RULE.max} characters. A backup must have been taken first.</p>
                    <div className="flex gap-2">
                      <Btn disabled={busy || !backupOk} onClick={() => { setFailure(null); setAsking(true); }}>{last?.state === 'minting' ? 'Continue issuing' : 'Issue product ids'}</Btn>
                      {busy && <Btn variant="outline" onClick={() => { stop.current = true; }}>Stop after this batch</Btn>}
                    </div>
                  </div>
                )}
                {last && (
                  <Notice tone={last.state === 'done' ? 'good' : last.state === 'failed' ? 'bad' : 'info'}
                    title={last.state === 'done' ? 'All product ids are issued' : last.state === 'failed' ? 'Issuing stopped' : busy ? 'Issuing' : 'Issuing is part way'}>
                    <p>{issuedNow} issued in this visit. {last.counts.items_to_mint ?? 0} left.{last.state === 'minting' && !busy ? ' Press Continue issuing to go on.' : ''}{stopped ? ' You stopped it after a batch.' : ''}</p>
                    {last.problems.length > 0 && (
                      <ul className="list-disc pl-5">{last.problems.slice(0, 10).map((p, i) => <li key={`${p.variation_id ?? p.family_key ?? ''}-${i}`}>{p.message}</li>)}</ul>
                    )}
                  </Notice>
                )}
                {failure ? (
                  <div className="space-y-2">
                    <WriteFailure error={failure} />
                    {/rows|keys|report|dry run|trial/i.test(refusalOf(failure).message) && <p className="text-sm text-gray-700">The rows or the report may have changed. The state above was read again; run the trial run and sign the report again if they are stale.</p>}
                  </div>
                ) : null}
                <ConfirmDialog open={asking} title="Issue product ids" confirmLabel="Issue" busy={busy} danger onClose={() => { if (!busy) setAsking(false); }} onConfirm={() => void issue()}>
                  <p>Group {g.stratum}: {toIssue} {toIssue === 1 ? 'pack gets' : 'packs get'} a product id on the catalogue. This is not undone from this screen.</p>
                  <p>Backup named: {backup.trim()}. You confirm a database backup was taken before this.</p>
                  <p>It runs in batches of {MINT_BATCH_DEFAULT}, one after the other. You can stop after a batch and continue later.</p>
                </ConfirmDialog>
              </div>
            );
          }}
        </GatesState>
      </div>
    </SectionCard>
  );
};

export default IssueStep;
