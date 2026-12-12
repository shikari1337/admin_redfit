/**
 * Waiting for a second person (INTL-ADMIN-4, part 6): checked sheets of this quarter that need a second person, are not
 * applied yet, and say whether the server kept their file. From the runs list (`GET .../sheet/runs`, store_prices.rs `runs` :932;
 * `file_kept`, `run_by` from views.rs `SheetRunView`). "Look at the lines" reads `GET .../sheet/runs/{id}/lines` (`run_lines` :869)
 * a page at a time; "Apply" is the apply route by run id alone (`apply` :780, no file). The author of a run is told a different
 * person must apply it; the server refuses the author as well (409 `commerce.price_sheet_approver_required`).
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Btn, Chip, EmptyRow, SectionCard, SelectInput, TableShell, TBody, Td, Th, THead, Tr } from '@/components/erp';
import { Loading, Notice, ReasonDialog, useLoad } from '@/pages/panels/erp/shared';
import { ReadFailure } from '@/components/organisation/OrgParts';
import { useAuth } from '@/contexts/AuthContext';
import { intlApi, LINE_STATES, LINES_PAGE, NOTE_MAX, type SheetRange, type SheetRun } from '@/lib/v2/intlCheckout';
import { listMeta } from '@/lib/v2/http';
import { isNotServed } from '@/lib/v2/erp';
import { formatDateTime } from '@/utils/date';
import { statusWords } from '../intlWords';
import { useAmounts } from '../useAmounts';
import { LinesTable, SummaryView } from './Lines';
import { NextRelease, PriceWriteFailure, type OverviewRead } from './parts';

const RUNS_READ = 200;

/** What the second person saw of the whole sheet, repeated in the Apply confirm (null counts: only the lines were shown). */
interface Seen { runId: string; counts: { total: number; write: number; approval: number; problem: number } | null; ranges: SheetRange[] }

const LinesPanel: React.FC<{ runId: string; mine: boolean; canApply: boolean; busy: boolean; onApply: (seen: Seen) => void }> = ({ runId, mine, canApply, busy, onApply }) => {
  const [status, setStatus] = useState('');
  const [offset, setOffset] = useState(0);
  const page = useLoad(() => intlApi.runLines(runId, { limit: LINES_PAGE, offset, ...(status ? { status } : {}) }), [runId, status, offset]);
  const total = page.data?.total ?? 0;
  return (
    <div className="space-y-2 border-t border-gray-100 p-3">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label className="flex items-center gap-2 text-gray-700">Show
          <SelectInput value={status} className="w-48" onChange={(e) => { setStatus(e.target.value); setOffset(0); }}>
            <option value="">Every line</option>
            {LINE_STATES.map((s) => <option key={s} value={s}>{statusWords(s)}</option>)}
          </SelectInput>
        </label>
        {page.data && <span className="text-xs text-gray-600">{total} {total === 1 ? 'line' : 'lines'}. The lines are planned again from the kept file on today's facts.</span>}
      </div>
      {page.loading && !page.data ? <Loading label="Reading the lines" /> : page.error ? (
        <ReadFailure error={page.error} what="The lines of this sheet" onRetry={() => void page.reload()} />
      ) : page.data ? (
        <>
          {page.data.summary ? (
            <div className="space-y-2">
              <div className="flex flex-wrap gap-2 text-sm">
                <Chip>{page.data.rows_total ?? 0} lines</Chip>
                <Chip tone="green">{page.data.rows_ready ?? 0} ready</Chip>
                <Chip>{page.data.rows_unchanged ?? 0} unchanged</Chip>
                <Chip tone={page.data.rows_needing_approval ? 'amber' : 'neutral'}>{page.data.rows_needing_approval ?? 0} need approval</Chip>
                <Chip tone={page.data.rows_problem ? 'red' : 'neutral'}>{page.data.rows_problem ?? 0} with a problem</Chip>
              </div>
              <SummaryView summary={page.data.summary} />
            </div>
          ) : <p className="text-xs text-gray-600">Only the lines are shown: this server does not send the whole sheet's counts and summary yet.</p>}
          <LinesTable lines={page.data.lines} empty="No line matches." />
          <div className="flex items-center gap-2">
            <Btn variant="outline" size="sm" disabled={offset === 0 || page.loading} onClick={() => setOffset(Math.max(0, offset - LINES_PAGE))}>Earlier lines</Btn>
            <Btn variant="outline" size="sm" disabled={offset + LINES_PAGE >= total || page.loading} onClick={() => setOffset(offset + LINES_PAGE)}>Later lines</Btn>
            <span className="text-xs text-gray-600">{total === 0 ? '' : `Lines ${offset + 1} to ${Math.min(total, offset + LINES_PAGE)}`}</span>
          </div>
          <div className="flex flex-wrap items-center gap-3 border-t border-gray-100 pt-2">
            {mine ? <Chip tone="amber">A different person must apply this</Chip> : (
              <Btn size="sm" disabled={!canApply || busy} onClick={() => {
                const d = page.data!;
                onApply({
                  runId,
                  counts: d.summary && d.rows_total !== undefined
                    ? { total: d.rows_total, write: (d.rows_ready ?? 0) + (d.rows_needing_approval ?? 0), approval: d.rows_needing_approval ?? 0, problem: d.rows_problem ?? 0 }
                    : null,
                  ranges: d.summary?.price_ranges ?? [],
                });
              }}>Apply</Btn>
            )}
            <span className="text-xs text-gray-600">Apply is offered here, after the sheet has been read.</span>
          </div>
        </>
      ) : null}
    </div>
  );
};

export const WaitingSheets: React.FC<{ overview: OverviewRead; refreshKey: number; onApplied: () => void }> = ({ overview, refreshKey, onApplied }) => {
  const { hasPerm, user } = useAuth();
  const fmt = useAmounts();
  const canRead = hasPerm('products.read');
  const canApply = hasPerm('products.manage');
  const first = useLoad(async () => {
    const p = await intlApi.sheetRuns(RUNS_READ, 0);
    return { rows: [...p] as SheetRun[], total: listMeta(p).total ?? p.length };
  }, [refreshKey], canRead);
  const [more, setMore] = useState<SheetRun[]>([]);
  useEffect(() => { setMore([]); }, [refreshKey]);
  const [moreBusy, setMoreBusy] = useState(false);
  const [moreError, setMoreError] = useState<unknown>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [applyId, setApplyId] = useState<string | null>(null);
  const [seen, setSeen] = useState<Seen | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [done, setDone] = useState('');

  const rows = useMemo(() => [...(first.data?.rows ?? []), ...more], [first.data, more]);
  const total = first.data?.total ?? 0;
  const thisQuarter = overview.data?.quarter.quarter;
  const waiting = useMemo(() => {
    // An applied run names the checked run it carried out; it is newer, so it is on an earlier page than the run it applied.
    const applied = new Set(rows.filter((r) => r.mode === 'applied' && r.dry_run_id).map((r) => r.dry_run_id as string));
    return rows.filter((r) => r.mode === 'dry_run' && r.rows_needing_approval > 0 && !applied.has(r.id) && !!thisQuarter && r.quarter === thisQuarter);
  }, [rows, thisQuarter]);
  const target = waiting.find((r) => r.id === applyId) ?? null;

  const loadMore = async () => {
    setMoreBusy(true);
    setMoreError(null);
    try {
      const page = [...(await intlApi.sheetRuns(RUNS_READ, rows.length))] as SheetRun[];
      setMore((old) => [...old, ...page]);
    } catch (e) {
      setMoreError(e);
    } finally {
      setMoreBusy(false);
    }
  };

  const apply = async (note: string) => {
    if (!applyId || busy) return;
    setBusy(true);
    setFailure(null);
    try {
      const out = await intlApi.sheetApplyRun(applyId, note || undefined);
      setApplyId(null);
      setDone(`The sheet was applied: ${out.rows_ready + out.rows_needing_approval} prices written, ${out.rows_unchanged} unchanged, ${out.rows_problem} not written.`);
      onApplied();
    } catch (e) {
      setFailure(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <SectionCard title="Waiting for a second person" description="Checked sheets of this quarter with prices that need a second person. The person who checked a sheet cannot apply it." flush>
      {!canRead ? (
        <p className="px-5 py-4 text-sm text-gray-600">You do not have permission to read the price sheet runs.</p>
      ) : first.loading && !first.data ? (
        <Loading label="Reading the waiting sheets" className="px-5" />
      ) : first.error ? (
        isNotServed(first.error) ? <div className="px-4"><NextRelease what="The list of sheets waiting for a second person" /></div>
          : <ReadFailure error={first.error} what="The waiting sheets" onRetry={() => void first.reload()} className="m-4" />
      ) : isNotServed(overview.error) ? (
        <div className="px-4"><NextRelease what="The list of sheets waiting for a second person" /></div>
      ) : !thisQuarter ? (
        <p className="px-5 py-4 text-sm text-gray-600">{overview.loading ? 'Reading this quarter.' : 'This quarter could not be read just now, so the waiting sheets cannot be picked out. Use Read again above.'}</p>
      ) : (
        <div className="space-y-3 pb-3">
          {done && <div className="px-4 pt-3"><Notice tone="good">{done}</Notice></div>}
          <TableShell className="rounded-none border-0 shadow-none">
            <table className="w-full text-sm">
              <THead><Th>Checked</Th><Th>File</Th><Th>Checked by</Th><Th num>Lines</Th><Th num>Need approval</Th><Th num>Ready</Th><Th num>Problems</Th><Th>What to do</Th></THead>
              <TBody>
                {waiting.length === 0 && <EmptyRow colSpan={8}>No checked sheet of this quarter is waiting for a second person.</EmptyRow>}
                {waiting.map((r) => {
                  const mine = !!user?._id && !!r.run_by && r.run_by === user._id;
                  return (
                    <React.Fragment key={r.id}>
                      <Tr>
                        <Td muted className="whitespace-nowrap">{formatDateTime(r.created_at, 'Not given')}</Td>
                        <Td muted className="max-w-xs truncate" title={r.file_name ?? undefined}>{r.file_name ?? ''}</Td>
                        <Td muted>{mine ? 'You' : r.run_by_name?.trim() || 'Another person'}</Td>
                        <Td num>{r.rows_total}</Td><Td num>{r.rows_needing_approval}</Td><Td num>{r.rows_ready}</Td><Td num>{r.rows_problem}</Td>
                        <Td>
                          {!r.file_kept ? (
                            <span className="text-xs text-gray-700">The server kept no file of this check. Upload the same file again in the price sheet above and check it again.</span>
                          ) : (
                            <div className="flex flex-wrap items-center gap-2">
                              <Btn variant="outline" size="sm" onClick={() => setOpen(open === r.id ? null : r.id)}>{open === r.id ? 'Hide the sheet' : 'Look at the sheet'}</Btn>
                              {mine && <Chip tone="amber">A different person must apply this</Chip>}
                            </div>
                          )}
                        </Td>
                      </Tr>
                      {open === r.id && r.file_kept && <tr><td colSpan={8} className="p-0"><LinesPanel runId={r.id} mine={mine} canApply={canApply} busy={busy} onApply={(sn) => { setFailure(null); setSeen(sn); setApplyId(sn.runId); }} /></td></tr>}
                    </React.Fragment>
                  );
                })}
              </TBody>
            </table>
          </TableShell>
          {!canApply && <p className="px-4 text-xs text-gray-500">You do not have permission to apply a price sheet.</p>}
          {moreError ? <PriceWriteFailure error={moreError} what="Older runs" /> : null}
          {rows.length < total && (
            <div className="px-4"><Btn variant="outline" size="sm" disabled={moreBusy} onClick={() => void loadMore()}>{moreBusy ? 'Reading' : 'Look through older runs'}</Btn></div>
          )}
        </div>
      )}
      <ReasonDialog
        open={!!target}
        title="Apply this price sheet"
        confirmLabel="Apply sheet"
        label="Approval note"
        optional
        max={NOTE_MAX}
        busy={busy}
        error={failure}
        onClose={() => { if (!busy) { setApplyId(null); setSeen(null); } }}
        onConfirm={(note) => void apply(note)}
      >
        <p>
          The sheet checked {target ? formatDateTime(target.created_at, 'earlier') : ''} is planned again on today's facts when you apply it, so what is written can differ from the check
          {seen?.counts ? '' : target ? ` (at the check, ${target.rows_ready + target.rows_needing_approval} lines were to be written and ${target.rows_problem} left out)` : ''}.
          Prices that need approval are recorded under your name as the approver. The result appears in Past runs.
        </p>
        {seen?.counts ? (
          <div className="space-y-1">
            <p>As you saw it: {seen.counts.total} lines in the sheet, {seen.counts.write} to write, {seen.counts.approval} of them needing approval, and {seen.counts.problem} with a problem that will not be written.</p>
            {seen.ranges.map((r) => <p key={`${r.store_id}-${r.track}`}>{r.store}, {statusWords(r.track).toLowerCase()}: {r.lines} {r.lines === 1 ? 'line' : 'lines'}, lowest {fmt.money(r.lowest)}, highest {fmt.money(r.highest)}.</p>)}
          </div>
        ) : <p>You saw only the lines of the sheet: this server does not send the whole sheet's counts and summary yet.</p>}
      </ReasonDialog>
    </SectionCard>
  );
};
