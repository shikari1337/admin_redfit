/**
 * Prices (INTL-ADMIN-CHK-1, design D4): the locked exchange rate per currency and the price sheet of the country
 * stores (inventory `A-CHK-1-routes.md`, rows 8 to 13; commerce api/pricing/store_prices.rs).
 *
 *   Pricing rate   the rates in force for this quarter (`GET /pricing/fx/presentment`, B-CHK-2 contract R2; until it is
 *                  live it answers 404 and the screen says so), and the lock of a currency's rate for this quarter
 *                  (once; never overwritten). It never guesses a rate.
 *   Price sheet    download the template, upload a sheet for a dry run (writes no price), read the report, apply the
 *                  same file; and the runs so far.
 * INTL-ADMIN-4 adds, in the order a person works: what is missing (prices/MissingPanel), the quarter choice of the rate, base
 * prices (prices/BasePrices), a filled sheet (prices/FilledSheet), the report's summary, waiting sheets (prices/WaitingSheets) and
 * the price sources (prices/Sources). Contract: growcord-rs docs/PORT_NOTES/INTL-PRICE-3.md.
 * Cost, margin and contribution figures are not shown: the report carries them, this screen reads only the lines, their
 * prices, statuses and the server's own reasons. Money is shown in its own currency with that currency's own digits.
 * Reads happen only while this tab is shown; every write sits behind a confirm.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, FileUp } from 'lucide-react';
import {
  Btn, Chip, EmptyRow, Field, SectionCard, SelectInput, TableShell, TBody, Td, TextInput, Th, THead, Tr,
} from '@/components/erp';
import InfoTip from '@/components/common/InfoTip';
import { Loading, Notice, ReasonDialog, useLoad } from '@/pages/panels/erp/shared';
import { useAuth } from '@/contexts/AuthContext';
import { intlApi, NOTE_MAX, type SheetReport, type SheetRun } from '@/lib/v2/intlCheckout';
import { listMeta } from '@/lib/v2/http';
import { saveBlob } from '@/lib/saveBlob';
import type { OrgStore } from '@/lib/v2/org';
import { useCurrencies } from '@/lib/v2/reference';
import { isNotServed } from '@/lib/v2/erp';
import { formatDateTime, formatDay } from '@/utils/date';
import { OrgFailure, ReadFailure } from '@/components/organisation/OrgParts';
import { MissingPanel } from './prices/MissingPanel';
import { BasePrices } from './prices/BasePrices';
import { FilledSheet } from './prices/FilledSheet';
import { WaitingSheets } from './prices/WaitingSheets';
import { Sources } from './prices/Sources';
import { LinesTable, SummaryView } from './prices/Lines';
import { PriceWriteFailure, QuarterPicker, quarterDate, quarterRefused, quarterWords, type OverviewRead, type QuarterChoice } from './prices/parts';

const RATE = /^\d{1,9}(\.\d{1,8})?$/;
const SHEET_LINES_SHOWN = 200;
const RUNS_PAGE = 20;

/* ── the pricing rate ────────────────────────────────────────────────────── */

const RateSection: React.FC<{ stores: readonly OrgStore[]; overview: OverviewRead; onWritten: () => void }> = ({ stores, overview, onWritten }) => {
  const { hasPerm } = useAuth();
  const canLock = hasPerm('accounting.post');
  const currencies = useCurrencies();
  // The currencies the country stores sell in, as the stores themselves name them (INR is the home store's).
  const choices = useMemo(
    () => Array.from(new Set(stores.map((s) => (s.currency ?? '').toUpperCase()).filter((c) => c && c !== 'INR'))).sort(),
    [stores],
  );
  const nameOf = (code: string) => currencies.find((c) => c.code === code)?.name ?? code;
  const [currency, setCurrency] = useState('');
  const [rate, setRate] = useState('');
  const [buffer, setBuffer] = useState('0');
  const [formError, setFormError] = useState('');
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [done, setDone] = useState('');
  const canRead = hasPerm('products.read');
  // Reading may fall back to this quarter; locking needs a quarter chosen by the person.
  const [viewChoice, setViewChoice] = useState<QuarterChoice>('this');
  const [lockChoice, setLockChoice] = useState<QuarterChoice>('');
  const viewDate = quarterDate(overview.data, viewChoice);
  const lockDate = quarterDate(overview.data, lockChoice);
  const inForce = useLoad(() => intlApi.ratesInForce(viewDate), [viewDate], canRead && !overview.loading);
  const chosen = currency || (choices.length === 1 ? choices[0] : '');

  const check = (): boolean => {
    const b = Number(buffer);
    if (!chosen) { setFormError('Choose the currency.'); return false; }
    if (lockChoice === '' || (lockChoice === 'next' && !lockDate)) { setFormError('Choose the quarter the rate is for.'); return false; }
    if (!RATE.test(rate.trim()) || Number(rate) <= 0) { setFormError('Give the rate as the rupees one unit costs, above 0, up to 8 decimals.'); return false; }
    if (!buffer.trim() || !Number.isFinite(b) || b < 0 || b > 25) { setFormError('Give the buffer as a percent from 0 to 25.'); return false; }
    setFormError('');
    return true;
  };

  const lock = async (note: string) => {
    setBusy(true);
    setFailure(null);
    try {
      const r = await intlApi.lockRate({ currency: chosen, rate: rate.trim(), buffer_pct: Number(buffer), ...(lockDate ? { quarter: lockDate } : {}), ...(note ? { note } : {}) });
      setDone(`1 ${r.currency} is locked at ${r.rate_to_inr} INR, buffer ${String(r.buffer_pct)} percent, for ${quarterWords(r.quarter)}.`);
      setAsking(false);
      setRate('');
      await inForce.reload();
      onWritten();
    } catch (e) {
      setFailure(e);
      if (quarterRefused(e)) {
        // Close the confirm so the server's sentence is read where it stays, then read the days again; the quarter must be chosen anew.
        setAsking(false);
        setLockChoice('');
        void overview.reload();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <SectionCard
      title={<>Pricing rate <InfoTip text="The rate a country store's prices are converted at for the quarter, plus a buffer. It is what a buyer sees; it is never a tax, customs, books or commission value. Once locked for a currency and quarter it cannot be changed." /></>}
      description="The exchange rates in force, and the lock of a currency's rate for this quarter."
    >
      <div className="space-y-4">
        {canRead && <QuarterPicker overview={overview.data} value={viewChoice} label="Rates shown for" onChange={setViewChoice} />}
        {!canRead ? (
          <p className="text-sm text-gray-600">You do not have permission to read the rates in force.</p>
        ) : inForce.loading || overview.loading ? (
          <Loading label="Reading the rates in force" />
        ) : inForce.error ? (
          isNotServed(inForce.error)
            ? <p className="text-sm text-gray-700">The rates in force arrive with the next release.</p>
            : <ReadFailure error={inForce.error} what="The rates in force" onRetry={() => void inForce.reload()} />
        ) : (
          <div className="space-y-1">
            <p className="text-xs font-semibold text-gray-600">In force for {quarterWords(inForce.data?.quarter)}</p>
            <TableShell>
              <table className="w-full text-sm">
                <THead><Th>Currency</Th><Th num>Rupees per 1 unit</Th><Th num>Buffer</Th><Th>Valid from</Th><Th>Valid to</Th><Th>Locked</Th><Th>Note</Th></THead>
                <TBody>
                  {(inForce.data?.rates ?? []).length === 0 && <EmptyRow colSpan={7}>No rate is locked for this quarter.</EmptyRow>}
                  {(inForce.data?.rates ?? []).map((r) => (
                    <Tr key={r.currency}>
                      <Td className="font-medium text-gray-900">{r.currency}, {nameOf(r.currency)}</Td>
                      <Td num>{r.rate_to_inr}</Td>
                      <Td num>{String(r.buffer_pct)} percent</Td>
                      <Td muted>{formatDay(r.valid_from, r.valid_from)}</Td>
                      <Td muted>{formatDay(r.valid_to, r.valid_to)}</Td>
                      <Td muted className="whitespace-nowrap">{formatDateTime(r.locked_at, 'Not given')}</Td>
                      <Td muted>{r.note ?? ''}</Td>
                    </Tr>
                  ))}
                </TBody>
              </table>
            </TableShell>
          </div>
        )}
        {!canLock ? (
          <p className="text-sm text-gray-600">You do not have permission to lock a pricing rate.</p>
        ) : choices.length === 0 ? (
          <p className="text-sm text-gray-600">No country store has a currency other than the home store's yet.</p>
        ) : (
          <div className="flex flex-wrap items-end gap-3">
            <QuarterPicker overview={overview.data} value={lockChoice} required disabled={busy} label="Lock the rate for" onChange={setLockChoice} />
            <Field label="Currency">
              <SelectInput value={chosen} onChange={(e) => setCurrency(e.target.value)}>
                {choices.length > 1 && <option value="">Choose a currency</option>}
                {choices.map((c) => <option key={c} value={c}>{c}, {nameOf(c)}</option>)}
              </SelectInput>
            </Field>
            <Field label={<>Rate, rupees per 1 {chosen || 'unit'}</>}>
              <TextInput inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} className="w-40" />
            </Field>
            <Field label={<>Buffer, percent <InfoTip text="Added on conversion, from 0 to 25 percent." /></>}>
              <TextInput inputMode="decimal" value={buffer} onChange={(e) => setBuffer(e.target.value)} className="w-24" />
            </Field>
            <Btn onClick={() => { if (check()) { setFailure(null); setAsking(true); } }}>Lock rate</Btn>
          </div>
        )}
        {formError && <p className="text-sm text-amber-700">{formError}</p>}
        {failure && !asking ? <PriceWriteFailure error={failure} what="Locking the rate" /> : null}
        {done && <Notice tone="good">{done}</Notice>}
      </div>
      <ReasonDialog
        open={asking}
        title="Lock this rate"
        confirmLabel="Lock rate"
        label="Note"
        optional
        max={NOTE_MAX}
        busy={busy}
        onClose={() => { if (!busy) setAsking(false); }}
        onConfirm={(note) => void lock(note)}
      >
        <p>1 {chosen} will be priced at {rate.trim()} INR with a buffer of {buffer.trim()} percent for {lockChoice === 'this' && !lockDate ? 'this quarter' : quarterWords(lockDate)}. It cannot be changed or locked again for that quarter; every price set by a multiplier in that currency is worked out from it.</p>
        {failure ? <PriceWriteFailure error={failure} what="Locking the rate" /> : null}
      </ReasonDialog>
    </SectionCard>
  );
};

/* ── the price sheet ─────────────────────────────────────────────────────── */

const RANK: Record<string, number> = { problem: 0, needs_approval: 1, ready: 2, unchanged: 3 };

const ReportView: React.FC<{ report: SheetReport }> = ({ report }) => {
  const lines = useMemo(
    () => [...report.lines].sort((a, b) => (RANK[a.status] ?? 9) - (RANK[b.status] ?? 9) || a.line - b.line),
    [report.lines],
  );
  const total = report.lines_total ?? report.rows_total;
  // The server cuts the list (INTL-PRICE-3: at most 200, problems first); an older server sends every line.
  const cut = report.lines_truncated === true || lines.length > SHEET_LINES_SHOWN;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2 text-sm">
        <Chip>{report.rows_total} lines</Chip>
        <Chip tone="green">{report.rows_ready} ready</Chip>
        <Chip>{report.rows_unchanged} unchanged</Chip>
        <Chip tone={report.rows_needing_approval ? 'amber' : 'neutral'}>{report.rows_needing_approval} need approval</Chip>
        <Chip tone={report.rows_problem ? 'red' : 'neutral'}>{report.rows_problem} with a problem</Chip>
        <span className="self-center text-xs text-gray-500">{quarterWords(report.quarter)}</span>
      </div>
      {report.summary && <SummaryView summary={report.summary} />}
      {report.approval_required && (
        <Notice tone="warn">
          Some prices need a second person. A person other than the one who checked this sheet must apply it.
          {report.mode === 'dry_run' ? ' Another person opens Waiting for a second person below and applies it.' : ''}
        </Notice>
      )}
      <LinesTable lines={lines.slice(0, SHEET_LINES_SHOWN)} empty="The sheet has no lines." />
      {cut && (
        <p className="text-xs text-gray-600">
          The list is cut: {Math.min(lines.length, SHEET_LINES_SHOWN)} of {total} lines are shown, problems first. The summary above counts every line.
          {report.mode === 'dry_run' && report.run_id ? ' The rest can be read in Waiting for a second person when the sheet needs one.' : ''}
        </p>
      )}
    </div>
  );
};

const SheetSection: React.FC<{ onApplied: () => void }> = ({ onApplied }) => {
  const { hasPerm } = useAuth();
  const canWrite = hasPerm('products.manage');
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [report, setReport] = useState<SheetReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<unknown>(null);
  const [applying, setApplying] = useState(false);
  const [applyFailure, setApplyFailure] = useState<unknown>(null);
  const [done, setDone] = useState('');

  const template = async () => {
    setFailure(null);
    try {
      saveBlob(await intlApi.sheetTemplate(), 'store-prices-template.csv');
    } catch (e) {
      setFailure(e);
    }
  };

  const check = async () => {
    if (!file) return;
    setBusy(true);
    setFailure(null);
    setReport(null);
    setDone('');
    try {
      setReport(await intlApi.sheetDryRun(file));
    } catch (e) {
      setFailure(e);
    } finally {
      setBusy(false);
    }
  };

  const apply = async (note: string) => {
    if (!file || !report?.run_id) return;
    setBusy(true);
    setApplyFailure(null);
    try {
      const out = await intlApi.sheetApply(file, report.run_id, note || undefined);
      setReport(out);
      setApplying(false);
      setDone(`The sheet was applied: ${out.rows_ready + out.rows_needing_approval} prices written, ${out.rows_unchanged} unchanged, ${out.rows_problem} not written.`);
      onApplied();
    } catch (e) {
      setApplyFailure(e);
    } finally {
      setBusy(false);
    }
  };

  const writable = report ? report.rows_ready + report.rows_needing_approval : 0;
  return (
    <SectionCard
      title="Price sheet"
      description="Prices of the country stores come from one sheet: download the template, fill it, check it, then apply the same file."
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-3">
          <Btn variant="outline" size="sm" disabled={!hasPerm('products.read')} onClick={() => void template()}><Download aria-hidden />Download the template</Btn>
          <input
            ref={input}
            type="file"
            accept=".csv,.xlsx"
            className="hidden"
            onChange={(e) => { setFile(e.target.files?.[0] ?? null); setReport(null); setDone(''); setFailure(null); }}
          />
          <Btn variant="outline" size="sm" disabled={!canWrite} onClick={() => input.current?.click()}><FileUp aria-hidden />{file ? 'Choose another file' : 'Choose a sheet'}</Btn>
          {file && <span className="text-sm text-gray-700">{file.name}</span>}
          <Btn size="sm" disabled={!canWrite || !file || busy} onClick={() => void check()}>{busy && !applying ? 'Checking' : 'Check the sheet'}</Btn>
        </div>
        <p className="text-xs text-gray-500">A check writes no price. It is recorded in Past runs.</p>
        {!canWrite && <p className="text-xs text-gray-500">You do not have permission to check or apply a price sheet.</p>}
        {failure ? <OrgFailure error={failure} /> : null}
        {done && <Notice tone="good">{done}</Notice>}
        {report && (
          <>
            <p className="text-sm text-gray-700">
              {report.mode === 'applied' ? 'Applied sheet.' : 'Checked only: no price has been written.'}
            </p>
            <ReportView report={report} />
            {report.mode === 'dry_run' && report.run_id && (
              <Btn disabled={!canWrite || busy || writable === 0} onClick={() => { setApplyFailure(null); setApplying(true); }}>
                Apply this sheet
              </Btn>
            )}
          </>
        )}
      </div>
      <ReasonDialog
        open={applying}
        title="Apply this price sheet"
        confirmLabel="Apply sheet"
        label="Approval note"
        optional
        max={NOTE_MAX}
        busy={busy}
        onClose={() => { if (!busy) setApplying(false); }}
        onConfirm={(note) => void apply(note)}
      >
        <p>
          The sheet is planned again on today's facts when you apply it, so what is written can differ from the check.
          {report ? ` At the time of the check, ${writable} lines would have been written and ${report.rows_problem} with a problem would have been left out.` : ''}
          {' '}Prices that need approval are recorded under your name as the approver, which must be a person other than the one who checked the sheet. The result appears in Past runs.
        </p>
        {applyFailure ? <OrgFailure error={applyFailure} /> : null}
      </ReasonDialog>
    </SectionCard>
  );
};

/* ── the runs ────────────────────────────────────────────────────────────── */

const RunsSection: React.FC<{ refreshKey: number }> = ({ refreshKey }) => {
  const { hasPerm } = useAuth();
  const allowed = hasPerm('products.read');
  const first = useLoad(async () => {
    const page = await intlApi.sheetRuns(RUNS_PAGE, 0);
    return { rows: [...page] as SheetRun[], total: listMeta(page).total ?? page.length };
  }, [refreshKey], allowed);
  const [more, setMore] = useState<SheetRun[]>([]);
  useEffect(() => { setMore([]); }, [refreshKey]);
  const [moreBusy, setMoreBusy] = useState(false);
  const [moreError, setMoreError] = useState<unknown>(null);
  const rows = [...(first.data?.rows ?? []), ...more];
  const total = first.data?.total ?? 0;

  const loadMore = async () => {
    setMoreBusy(true);
    setMoreError(null);
    try {
      const page = await intlApi.sheetRuns(RUNS_PAGE, rows.length);
      setMore((old) => [...old, ...page]);
    } catch (e) {
      setMoreError(e);
    } finally {
      setMoreBusy(false);
    }
  };

  return (
    <SectionCard title="Past runs" description="Every sheet that was checked or applied, newest first." flush>
      {!allowed ? (
        <p className="px-5 py-4 text-sm text-gray-600">You do not have permission to read the price sheet runs.</p>
      ) : first.loading ? (
        <Loading label="Reading the runs" className="px-5" />
      ) : first.error ? (
        <ReadFailure error={first.error} what="The price sheet runs" onRetry={() => void first.reload()} className="m-4" />
      ) : (
        <>
          <TableShell className="rounded-none border-0 shadow-none">
            <table className="w-full text-sm">
              <THead>
                <Th>When</Th><Th>What</Th><Th>File</Th><Th>Quarter</Th><Th num>Lines</Th><Th num>Ready</Th><Th num>Unchanged</Th>
                <Th num>Need approval</Th><Th num>Problems</Th>
              </THead>
              <TBody>
                {rows.length === 0 && <EmptyRow colSpan={9}>No sheet has been checked yet. Each check and each apply appears here.</EmptyRow>}
                {rows.map((r) => (
                  <Tr key={r.id}>
                    <Td muted className="whitespace-nowrap">{formatDateTime(r.created_at, 'Not given')}</Td>
                    <Td><Chip tone={r.mode === 'applied' ? 'green' : 'neutral'}>{r.mode === 'applied' ? 'Applied' : 'Checked'}</Chip></Td>
                    <Td muted className="max-w-xs truncate" title={r.file_name ?? undefined}>{r.file_name ?? ''}</Td>
                    <Td muted>{r.quarter}</Td>
                    <Td num>{r.rows_total}</Td><Td num>{r.rows_ready}</Td><Td num>{r.rows_unchanged}</Td>
                    <Td num>{r.rows_needing_approval}</Td><Td num>{r.rows_problem}</Td>
                  </Tr>
                ))}
              </TBody>
            </table>
          </TableShell>
          {moreError ? <OrgFailure error={moreError} className="m-4" /> : null}
          {rows.length < total && (
            <div className="p-4"><Btn variant="outline" size="sm" disabled={moreBusy} onClick={() => void loadMore()}>{moreBusy ? 'Reading' : 'Show older runs'}</Btn></div>
          )}
        </>
      )}
    </SectionCard>
  );
};

export const Prices: React.FC<{ stores: readonly OrgStore[] }> = ({ stores }) => {
  const { hasPerm } = useAuth();
  const [refresh, setRefresh] = useState(0);
  const canRead = hasPerm('products.read');
  // What is missing is read once when the tab opens and again after a write of this tab; the other sections read it from here.
  const overview: OverviewRead = useLoad(() => intlApi.overview(), [refresh], canRead);
  const written = () => setRefresh((n) => n + 1);
  return (
    <div className="space-y-6">
      <MissingPanel overview={overview} allowed={canRead} />
      <RateSection stores={stores} overview={overview} onWritten={written} />
      <BasePrices overview={overview} onWritten={written} />
      <FilledSheet stores={stores} overview={overview} />
      <SheetSection onApplied={written} />
      <WaitingSheets overview={overview} refreshKey={refresh} onApplied={written} />
      <Sources onWritten={() => void overview.reload()} />
      <RunsSection refreshKey={refresh} />
    </div>
  );
};

export default Prices;
