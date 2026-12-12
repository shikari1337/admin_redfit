/**
 * Step 7, Trial run and issue (INTL-ADMIN-3): reads the group's state from the server when it opens: the latest trial run and
 * issue run with whether each still covers the rows, and the list of what still blocks a real issue. "Issue product ids" is
 * offered only when that list is empty. It asks for the backup name (typed by the person), confirms with the group and the
 * count, and runs in batches one after the other, never two calls at once. A run part way is continued with the same button,
 * also after a reload. When the register is not set up or the server's switch is off, the button is not offered and one calm
 * line says so.
 */
import React, { useRef, useState } from 'react';
import { Btn, Field, SectionCard, TextInput } from '@/components/erp';
import InfoTip from '@/components/common/InfoTip';
import { ConfirmDialog, Notice } from '@/pages/panels/erp/shared';
import { BACKUP_RULE, MINT_BATCH_DEFAULT, problemsNotReady, productIdsApi, type MintAnswer, type MintCounts, type RunHead } from '@/lib/v2/productIds';
import { formatDateTime } from '@/utils/date';
import { ID_BLOCKING_WORDS, ID_NOT_YET_CODES, ID_NOT_YET_LINE, RUN_STATE_WORDS } from '../intlWords';
import { GroupPicker, StateView, WriteFailure, useGroupState } from './parts';

const countsLine = (c: MintCounts | null | undefined): string => {
  if (!c) return '';
  return `${c.items ?? 0} ${c.items === 1 ? 'pack' : 'packs'}, ${c.items_minted ?? 0} with a product id, ${c.items_to_mint ?? 0} to issue.`;
};

const RunLine: React.FC<{ what: string; run: RunHead | null }> = ({ what, run }) => (
  <li>
    {run
      ? `${what}: ${RUN_STATE_WORDS[run.state] ?? run.state}${run.finished_at ?? run.started_at ? `, ${formatDateTime((run.finished_at ?? run.started_at) as string)}` : ''}. ${countsLine(run.counts)} ${run.covers_keys_now ? 'It still covers the rows.' : 'The rows changed since: it no longer counts.'}`
      : `${what}: none yet.`}
  </li>
);

export const IssueStep: React.FC<{ storeId: string; group: number | null; onGroup: (n: number | null) => void; onChanged: () => void }> = ({ storeId, group, onGroup, onChanged }) => {
  const read = useGroupState(storeId, group);
  const [last, setLast] = useState<MintAnswer | null>(null);
  const [issuedNow, setIssuedNow] = useState(0);
  const [backup, setBackup] = useState('');
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [notReady, setNotReady] = useState(false);
  const [stopped, setStopped] = useState(false);
  const stop = useRef(false);
  const lock = useRef(false);

  const pick = (n: number | null) => { onGroup(n); setLast(null); setIssuedNow(0); setFailure(null); setNotReady(false); };

  const doTrial = async () => {
    if (group === null || lock.current) return;
    lock.current = true;
    setBusy(true);
    setFailure(null);
    try {
      await productIdsApi.trial(storeId, group);
      await read.reload();
    } catch (e) {
      setFailure(e);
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
    } catch (e) {
      setFailure(e);
    } finally {
      lock.current = false;
      setBusy(false);
      onChanged();
      void read.reload();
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
        <StateView read={read} group={group}>
          {(s) => {
            const notYet = notReady || s.blocking.some((b) => ID_NOT_YET_CODES.includes(b.code)) || !s.register_ready || !s.mint_switch_on;
            const others = s.blocking.filter((b) => !ID_NOT_YET_CODES.includes(b.code));
            const running = s.mint_run?.state === 'minting' && s.mint_run.covers_keys_now;
            const toIssue = last?.counts.items_to_mint ?? s.counts_now.items_to_mint ?? 0;
            const canIssue = !notYet && s.blocking.length === 0 && (toIssue > 0 || running);
            return (
              <div className="space-y-3">
                <p className="text-sm text-gray-800">Group {s.stratum}, {s.rows} staged {s.rows === 1 ? 'row' : 'rows'}. Now: {countsLine(s.counts_now)}</p>
                <ul className="list-disc space-y-0.5 pl-5 text-sm text-gray-800">
                  <RunLine what="Latest trial run" run={s.trial_run} />
                  <RunLine what="Latest issue" run={s.mint_run} />
                </ul>
                <div className="flex flex-wrap gap-2">
                  <Btn variant="outline" disabled={busy} onClick={() => void doTrial()}>Trial run</Btn>
                </div>
                {notYet && <Notice tone="info"><p>{ID_NOT_YET_LINE}</p></Notice>}
                {others.length > 0 && (
                  <Notice tone="warn" title="Before product ids can be issued">
                    <ul className="list-disc pl-5">{others.map((b) => <li key={b.code}>{ID_BLOCKING_WORDS[b.code] ?? b.message}</li>)}</ul>
                  </Notice>
                )}
                {running && !busy && <Notice tone="info">Issuing of this group is part way: {s.mint_run?.counts?.items_minted ?? 0} of {s.mint_run?.counts?.items ?? 0} packs have their product id. Continue it below.</Notice>}
                {canIssue && (
                  <div className="space-y-2 border-t border-gray-100 pt-3">
                    <Field label={<>Name of the backup <InfoTip text="A database backup must be taken before product ids are issued, by your own process. Type the name or file of that backup here so it is recorded with the run." /></>} className="max-w-xl">
                      <TextInput value={backup} maxLength={BACKUP_RULE.max} autoComplete="off" disabled={busy} onChange={(e) => setBackup(e.target.value)} />
                    </Field>
                    <p className="text-xs text-gray-600">{BACKUP_RULE.min} to {BACKUP_RULE.max} characters. A backup must have been taken first.</p>
                    <div className="flex gap-2">
                      <Btn disabled={busy || !backupOk} onClick={() => { setFailure(null); setAsking(true); }}>{running || last?.state === 'minting' ? 'Continue issuing' : 'Issue product ids'}</Btn>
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
                {failure ? <WriteFailure error={failure} /> : null}
                <ConfirmDialog open={asking} title="Issue product ids" confirmLabel="Issue" busy={busy} danger onClose={() => { if (!busy) setAsking(false); }} onConfirm={() => void issue()}>
                  <p>Group {s.stratum}: {toIssue} {toIssue === 1 ? 'pack gets' : 'packs get'} a product id on the catalogue. This is not undone from this screen.</p>
                  <p>Backup named: {backup.trim()}. You confirm a database backup was taken before this.</p>
                  <p>It runs in batches of {MINT_BATCH_DEFAULT}, one after the other. You can stop after a batch and continue later.</p>
                </ConfirmDialog>
              </div>
            );
          }}
        </StateView>
      </div>
    </SectionCard>
  );
};

export default IssueStep;
