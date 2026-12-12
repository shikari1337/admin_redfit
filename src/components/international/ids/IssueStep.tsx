/**
 * Step 7, Trial run and issue (INTL-ADMIN-3): reads the group's state from the server when it opens: the latest trial run and
 * issue run with whether each still covers the rows, and the list of what still blocks a real issue. "Issue product ids" is
 * offered only when that list is empty. It asks for the backup name (typed by the person), confirms with the group and the
 * count it was opened from, and runs in batches one after the other.
 *
 * One call at a time per group: the lock lives outside the component (`held`, by store and group) and is released only when
 * the call in flight has returned. Leaving the step stops the loop after the call in flight; a step opened meanwhile says the
 * last call is still finishing and offers neither Issue nor Continue until it is released. A run part way is continued with
 * the same button, also after a reload. When the register is not set up or the switch is off, the button is not offered.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Btn, Field, SectionCard, TextInput } from '@/components/erp';
import InfoTip from '@/components/common/InfoTip';
import { ConfirmDialog, Notice, ReasonDialog } from '@/pages/panels/erp/shared';
import { BACKUP_RULE, MINT_BATCH_DEFAULT, REASON_RULE, idsNotServed, problemsNotReady, productIdsApi, refusedWhy, stopProblem, type MintAnswer, type MintCounts, type MintProblem, type RunHead } from '@/lib/v2/productIds';
import { refusalOf } from '@/lib/v2/productFacts';
import { formatDateTime } from '@/utils/date';
import { CLOSE_RUN_WORDS, ID_BLOCKING_WORDS, ID_NOT_YET_CODES, ID_NOT_YET_LINE, RUN_STATE_WORDS } from '../intlWords';
import { GroupPicker, NextUpdate, StateView, WriteFailure, rowsWords, useGroupState } from './parts';

/* ── the one-call-at-a-time lock, outside any component ───────────────────────────────────────────────────────────── */
const held = new Set<string>();
const watchers = new Set<() => void>();
const lockKey = (storeId: string, group: number) => `${storeId}:${group}`;
const acquire = (key: string): boolean => {
  if (held.has(key)) return false;
  held.add(key);
  watchers.forEach((w) => w());
  return true;
};
const release = (key: string) => {
  held.delete(key);
  watchers.forEach((w) => w());
};
/** True while a call for this group is in flight (in this step or in one that was left). */
function useHeld(key: string | null): boolean {
  const [, tick] = useState(0);
  useEffect(() => {
    const w = () => tick((n) => n + 1);
    watchers.add(w);
    return () => { watchers.delete(w); };
  }, []);
  return key !== null && held.has(key);
}

const countsLine = (c: MintCounts | null | undefined): string => {
  if (!c) return '';
  return `${c.items ?? 0} ${c.items === 1 ? 'pack' : 'packs'}, ${c.items_minted ?? 0} with a product id, ${c.items_to_mint ?? 0} left.`;
};

/** A run's line. A run part way shows the counts of now: its recorded counts are written at its start and its end only. */
const RunLine: React.FC<{ what: string; run: RunHead | null; now: MintCounts }> = ({ what, run, now }) => (
  <li>
    {run
      ? `${what}: ${RUN_STATE_WORDS[run.state] ?? run.state}${run.finished_at ?? run.started_at ? `, ${formatDateTime((run.finished_at ?? run.started_at) as string)}` : ''}. ${countsLine(run.state === 'minting' ? now : run.counts)} ${run.covers_keys_now ? 'It still covers the rows.' : 'The rows changed since: it no longer counts.'}`
      : `${what}: none yet.`}
  </li>
);

interface Ask { stratum: number; toIssue: number }

export const IssueStep: React.FC<{ storeId: string; group: number | null; onGroup: (n: number | null) => void; onChanged: () => void }> = ({ storeId, group, onGroup, onChanged }) => {
  const read = useGroupState(storeId, group);
  const [last, setLast] = useState<MintAnswer | null>(null);
  const [problems, setProblems] = useState<MintProblem[]>([]);
  const [issuedNow, setIssuedNow] = useState(0);
  const [backup, setBackup] = useState('');
  const [asking, setAsking] = useState<Ask | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [notReady, setNotReady] = useState(false);
  const [stopped, setStopped] = useState(false);
  const [issuing, setIssuing] = useState(false);
  const [halted, setHalted] = useState(false);
  // A refusal that only says another call is working: shown calmly, nothing is retried by itself.
  const [calm, setCalm] = useState('');
  const [closing, setClosing] = useState<number | null>(null);
  const [closeFailure, setCloseFailure] = useState<unknown>(null);
  const [closed, setClosed] = useState(false);
  const [closeMissing, setCloseMissing] = useState(false);
  // The group's counts as the last state read in the loop gave them, and whether that read failed.
  const [live, setLive] = useState<MintCounts | null>(null);
  const [stateFailed, setStateFailed] = useState(false);
  const stop = useRef(false);
  const lockedNow = useHeld(group !== null ? lockKey(storeId, group) : null);
  const wasLocked = useRef(false);

  // Leaving the step ends the loop after the call in flight returns, never in the middle of a call.
  useEffect(() => () => { stop.current = true; }, []);
  // When a call of a left step finishes, the state is read again.
  useEffect(() => {
    if (wasLocked.current && !lockedNow && !busy) void read.reload();
    wasLocked.current = lockedNow;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lockedNow]);

  const pick = (n: number | null) => { onGroup(n); setLast(null); setProblems([]); setIssuedNow(0); setFailure(null); setCalm(''); setClosed(false); setLive(null); setStateFailed(false); setNotReady(false); };

  const doTrial = async (target: number) => {
    const key = lockKey(storeId, target);
    if (!acquire(key)) return;
    setBusy(true);
    setFailure(null);
    try {
      await productIdsApi.trial(storeId, target);
      await read.reload();
    } catch (e) {
      setFailure(e);
    } finally {
      release(key);
      setBusy(false);
    }
  };

  const issue = async (target: Ask) => {
    const key = lockKey(storeId, target.stratum);
    stop.current = false;
    setBusy(true);
    setFailure(null);
    setStopped(false);
    setHalted(false);
    setCalm('');
    setStateFailed(false);
    setIssuing(true);
    setAsking(null);
    try {
      for (;;) {
        if (!acquire(key)) break;
        let a: MintAnswer;
        try {
          a = await productIdsApi.issue(storeId, target.stratum, backup.trim(), MINT_BATCH_DEFAULT);
        } finally {
          release(key);
        }
        setLast(a);
        setIssuedNow((n) => n + a.minted_now);
        // The counts shown after each batch come from a state read (live now on a newer server). When that read fails, the
        // next batch is not sent on a state that could not be read.
        let unread = false;
        try {
          setLive((await productIdsApi.state(storeId, target.stratum)).counts_now);
        } catch {
          unread = true;
        }
        if (a.problems.length > 0) setProblems((old) => [...old, ...a.problems].slice(-50));
        if (unread) { setStateFailed(true); break; }
        if (a.problems.length > 0 && problemsNotReady(a.problems)) { setNotReady(true); break; }
        // A refusal of the register (throttled, quota, not a member, closed, anything unknown) ends the loop, even when the
        // run is still part way. The next batch is the person's choice, after reading the server's words.
        // A stop problem of the server's own ends the loop in the same way.
        if (a.problems.some((p) => p.code.startsWith('registry.') || stopProblem(p))) { setHalted(true); break; }
        if (a.state !== 'minting') break;
        if (a.minted_now === 0) break;
        if (stop.current) { setStopped(true); break; }
      }
    } catch (e) {
      if (refusedWhy(e) === 'another_issue_call_running') setCalm(refusalOf(e).message);
      else setFailure(e);
    } finally {
      setBusy(false);
      setIssuing(false);
      onChanged();
      void read.reload().then(() => setLive(null));
    }
  };

  const closeRun = async (stratum: number, reason: string) => {
    setBusy(true);
    setCloseFailure(null);
    try {
      await productIdsApi.closeRun(storeId, stratum, reason);
      setClosing(null);
      setClosed(true);
      setLast(null);
      onChanged();
      await read.reload();
    } catch (e) {
      if (idsNotServed(e)) setCloseMissing(true);
      else void read.reload();
      setCloseFailure(e);
    } finally {
      setBusy(false);
    }
  };

  const backupOk = backup.trim().length >= BACKUP_RULE.min && backup.trim().length <= BACKUP_RULE.max;
  return (
    <SectionCard
      title={<>Trial run and issue <InfoTip text="The trial run changes nothing; it shows what would be sent. Issuing writes product ids onto the catalogue and cannot be undone by this screen. It runs in batches; if it stops, press it again to continue." /></>}
      description="See what would be sent to the register, then send the packs of one group for their product ids."
    >
      <GroupPicker value={group} onChange={pick} disabled={busy} />
      {issuing && (
        <div className="mt-4 flex items-center gap-3">
          <p className="text-sm text-gray-800">Issuing. {issuedNow} issued in this visit.{live ? ` ${live.items_to_mint ?? 0} left.` : ''}</p>
          <Btn variant="outline" size="sm" disabled={stop.current} onClick={() => { stop.current = true; setStopped(true); }}>Stop after this batch</Btn>
        </div>
      )}
      {stateFailed && <p className="mt-3 text-sm text-amber-700">The group's state could not be read, so issuing stopped after this batch. Read it again before you go on.</p>}
      <div className="mt-4">
        <StateView read={read} group={group}>
          {(s) => {
            const notYet = notReady || s.blocking.some((b) => ID_NOT_YET_CODES.includes(b.code)) || !s.register_ready || !s.mint_switch_on;
            const others = s.blocking.filter((b) => !ID_NOT_YET_CODES.includes(b.code));
            const running = s.mint_run?.state === 'minting' && s.mint_run.covers_keys_now;
            const toIssue = last?.counts.items_to_mint ?? s.counts_now.items_to_mint ?? 0;
            const canIssue = !notYet && !lockedNow && s.blocking.length === 0 && (toIssue > 0 || running);
            return (
              <div className="space-y-3">
                <p className="text-sm text-gray-800">Group {s.stratum}, {rowsWords(s.rows, s.staged)}. Now: {countsLine(s.counts_now)}</p>
                <ul className="list-disc space-y-0.5 pl-5 text-sm text-gray-800">
                  <RunLine what="Latest trial run" run={s.trial_run} now={s.counts_now} />
                  <RunLine what="Latest issue" run={s.mint_run} now={s.counts_now} />
                </ul>
                <div className="flex flex-wrap gap-2">
                  <Btn variant="outline" disabled={busy || lockedNow} onClick={() => void doTrial(s.stratum)}>Trial run</Btn>
                </div>
                {lockedNow && !busy && <p className="text-sm text-gray-700">The last call is still finishing. This step offers Issue again when it has returned.</p>}
                {notYet && <p className="text-sm text-gray-700">{ID_NOT_YET_LINE}</p>}
                {others.length > 0 && (
                  <Notice tone="warn" title="Before product ids can be requested">
                    <ul className="list-disc pl-5">{others.map((b) => <li key={b.code}>{ID_BLOCKING_WORDS[b.code] ?? b.message}</li>)}</ul>
                    {others.some((b) => b.code === 'live_run_on_other_keys') && (
                      <div className="pt-2">
                        <Btn variant="dangerOutline" size="sm" disabled={busy || lockedNow || closeMissing} onClick={() => { setCloseFailure(null); setClosing(s.stratum); }}>{CLOSE_RUN_WORDS.title}</Btn>
                        {closeMissing && <NextUpdate />}
                      </div>
                    )}
                  </Notice>
                )}
                {closed && <Notice tone="good"><p>{CLOSE_RUN_WORDS.done}</p></Notice>}
                {calm && <p className="text-sm text-gray-700">{calm} The group is read again; nothing is retried by itself.</p>}
                {running && !busy && <p className="text-sm text-gray-800">Issuing of this group is part way: {s.counts_now.items_minted ?? 0} of {s.counts_now.items ?? 0} packs have their product id. Continue it below.</p>}
                {canIssue && (
                  <div className="space-y-2 border-t border-gray-100 pt-3">
                    <Field label={<>Name of the backup <InfoTip text="A database backup must be taken before product ids are requested, by your own process. Type the name or file of that backup here so it is recorded with the run." /></>} className="max-w-xl">
                      <TextInput value={backup} maxLength={BACKUP_RULE.max} autoComplete="off" disabled={busy} onChange={(e) => setBackup(e.target.value)} />
                    </Field>
                    <p className="text-xs text-gray-600">{BACKUP_RULE.min} to {BACKUP_RULE.max} characters. A backup must have been taken first.</p>
                    <div className="flex gap-2">
                      <Btn disabled={busy || !backupOk} onClick={() => { setFailure(null); setAsking({ stratum: s.stratum, toIssue }); }}>{running || last?.state === 'minting' ? 'Continue issuing' : 'Issue product ids'}</Btn>
                    </div>
                  </div>
                )}
                {last && (last.state === 'done' ? <Notice tone="good" title="This group is finished"><p>{issuedNow} issued in this visit. {(live ?? s.counts_now).items_to_mint ?? last.counts.items_to_mint ?? 0} left.</p></Notice>
                  : last.state === 'failed' ? <Notice tone="bad" title="Issuing stopped"><p>{issuedNow} issued in this visit. {(live ?? s.counts_now).items_to_mint ?? last.counts.items_to_mint ?? 0} left. See the refusals below.</p></Notice>
                    : <p className="text-sm text-gray-800">{busy ? 'Issuing.' : 'Issuing is part way.'} {issuedNow} issued in this visit. {(live ?? s.counts_now).items_to_mint ?? last.counts.items_to_mint ?? 0} left.{!busy ? ' Press Continue issuing to go on.' : ''}{stopped ? ' You stopped it after a batch.' : ''}{halted ? ' The register refused something; read its words below, then press Continue issuing when you choose.' : ''}</p>)}
                {problems.length > 0 && (
                  <Notice tone="warn" title={`${problems.length} ${problems.length === 1 ? 'refusal' : 'refusals'} from the register in this visit`}>
                    <ul className="list-disc pl-5">{problems.slice(-10).map((p, i) => <li key={`${p.variation_id ?? p.family_key ?? ''}-${i}`}>{p.message}</li>)}</ul>
                    {problems.length > 10 && <p>Showing the last 10.</p>}
                  </Notice>
                )}
                {failure ? <WriteFailure error={failure} /> : null}
                <ReasonDialog
                  open={closing !== null} title={CLOSE_RUN_WORDS.title} confirmLabel="Close this run" label="Why this run is closed"
                  min={REASON_RULE.min} max={REASON_RULE.max} danger busy={busy}
                  onClose={() => { if (!busy) setClosing(null); }} onConfirm={(r) => closing !== null && void closeRun(closing, r)}
                >
                  <p>{CLOSE_RUN_WORDS.what}</p>
                  <p>{CLOSE_RUN_WORDS.after}</p>
                  {closeFailure ? <WriteFailure error={closeFailure} /> : null}
                </ReasonDialog>
                <ConfirmDialog open={!!asking} title="Send these packs for their product ids" confirmLabel="Send" busy={busy} danger onClose={() => { if (!busy) setAsking(null); }} onConfirm={() => asking && void issue(asking)}>
                  <p>Up to {asking?.toIssue ?? 0} {asking?.toIssue === 1 ? 'pack' : 'packs'} of group {asking?.stratum} are sent to the register for their product id; the register may refuse some, and each refusal is shown. What is issued is written onto the catalogue and is not undone from this screen.</p>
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
