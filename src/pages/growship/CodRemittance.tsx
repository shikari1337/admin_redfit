/**
 * COD remittance (lane COD-RTO-1, owner 7 Dec 2026: "show remittance cycle and options to convert remittance into
 * wallet balance"): one Growcord Ship page for the cash on delivery Growcord Ship collects for this store's parcels.
 *
 * ONE read when the page opens (GET /api/v2/ship/cod-remittance): the cycle, where COD goes (Bank account, Wallet or
 * Part to wallet; a person holding billing.manage, the permission the wallet's Add money uses, chooses it here, POST
 * /cod-remittance/choice, recorded as the store's own instruction with the earlier ones kept), the COD by due day with
 * where it stands, and the COD still on the way. Below it the COD statements (lane COD-PAY-1, folded in from the old
 * CodStatements.tsx, never a second copy): GET /cod-statements, read only once that part scrolls into view, a
 * statement opening in a drawer bound to `?id=` (payments/common useDrawerParam). The courier payouts stay on the
 * shared COD reconciliation page, linked from the header. The store sees only what Growcord Ship charged it, never a
 * courier's cost; every amount is shown in its own currency (payments/data money, Money kept as `{minor, currency}`).
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Banknote, Scale } from 'lucide-react';
import { errorText } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { formatDateTime, formatDay } from '../../utils/date';
import { dayText } from '@/lib/v2/erp';
import type { Money } from '@/lib/v2/money';
import {
  growshipAPI, gsStatusText, isNotEnabled,
  type GsCodChoice, type GsCodChoiceAsk, type GsCodDueRow, type GsCodLine, type GsCodMove, type GsCodRemittance, type GsCodStatement,
} from '@/lib/v2/growship';
import InfoTip from '@/components/common/InfoTip';
import { useInView } from '@/components/panelAnalytics/useInView';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import {
  Page, PageHeader, SectionCard, StatCard, StatGrid, TableShell, THead, Th, TBody, Tr, Td, EmptyRow, EmptyState, Chip,
  Pagination, TableSkeleton, Btn, btn, MoneyInput, RateInput, num, type Tone,
} from '../../components/erp';
import { ErrorNotice, Row, useDrawerParam } from '../payments/common';
import { money } from '../payments/data';

const PAGE_SIZE = 25;
/** The shared COD reconciliation page, on Growcord Ship's own payouts (kept as it is; linked from here). */
const RECON = '/panel/orders/cod-recon?courier=growcord_ship';

/** A Money in its own currency; blank when there is none. */
const amount = (m: Money | null | undefined): string => (m ? money(m.minor, m.currency) : '');
const nonZero = (m: Money | null | undefined): boolean => !!m && Number(m.minor) !== 0;
/** A calendar day (YYYY-MM-DD) in words; blank when there is none. */
const day = (d: string | null | undefined): string => dayText(d, '');
const count = (n: number | null | undefined): string => (n == null ? '' : num(n));
const parcelsText = (n: number | null | undefined): string => `${count(n ?? 0)} parcel${n === 1 ? '' : 's'}`;
const periodText = (s: GsCodStatement): string => {
  const from = day(s.period_from);
  const to = day(s.period_to);
  return from && to && from !== to ? `${from} to ${to}` : from || to;
};
/**
 * The day a paid statement was paid (COD-PAY-1 review 2), as the statement mail says it (growcord-rs ship
 * db/ship/cod_payouts.rs unsent, paid_on_words): the latest done bank step's paid_on (the last transfer's day), else
 * the statement's own paid_on (set at the first transfer), else the day it was marked paid. Never a step's done_at,
 * which is when a person recorded it.
 */
const paidDay = (s: GsCodStatement): string => {
  const bank = (s.moves ?? [])
    .filter((m) => m.kind === 'bank_payout' && m.status === 'done' && m.paid_on)
    .map((m) => String(m.paid_on))
    .sort();
  if (bank.length) return day(bank[bank.length - 1]);
  if (s.paid_on) return day(s.paid_on);
  return formatDay(s.paid_at, '');
};
/** A step's day: a bank step the day the transfer was made (paid_on), any other step when it was done. */
const stepDay = (m: GsCodMove): string => (m.paid_on ? day(m.paid_on) : formatDateTime(m.done_at, ''));
const readError = (e: unknown, fallback: string): string =>
  (isNotEnabled(e) ? 'Growcord Ship is not switched on for this store yet.' : errorText(e, fallback));

/** The two states a store sees: approved (the money steps are running) and paid. */
const STATUS: Record<string, { text: string; tone: Tone }> = {
  approved: { text: 'Approved, being paid', tone: 'amber' },
  paid: { text: 'Paid', tone: 'green' },
};
const MOVE_STATUS: Record<string, { text: string; tone: Tone }> = {
  done: { text: 'Done', tone: 'green' },
  pending: { text: 'Waiting', tone: 'amber' },
  void: { text: 'Paid to bank instead', tone: 'neutral' },
};
/** Where the money of a due day stands (ship domain/cod_payout.rs remittance, statement_state). */
const DUE_STATE: Record<string, { text: string; tone: Tone }> = {
  upcoming: { text: 'Not due yet', tone: 'neutral' },
  due: { text: 'Due, goes into your wallet', tone: 'amber' },
  waiting_courier: { text: 'Due, waiting for the courier payout', tone: 'amber' },
  on_statement: { text: 'On a statement, being paid', tone: 'amber' },
  bank_pending: { text: 'Wallet part credited, bank transfer waiting', tone: 'amber' },
  credited: { text: 'Credited to your wallet', tone: 'green' },
  paid: { text: 'Paid', tone: 'green' },
  taken_back: { text: 'Taken back: parcel returned', tone: 'red' },
};
/** Rows whose statement the store can open (approved or paid ones; a statement still being made is not shown yet). */
const OPENS = new Set(['bank_pending', 'credited', 'paid', 'taken_back']);
const GOES_TO: Record<string, string> = { wallet: 'Wallet', bank: 'Bank account', part: 'Part to wallet' };
const StateChip: React.FC<{ of: Record<string, { text: string; tone: Tone }>; status?: string | null }> = ({ of, status }) => {
  const s = of[String(status ?? '')];
  return <Chip tone={s?.tone ?? 'neutral'}>{s?.text ?? gsStatusText(status)}</Chip>;
};
const Label: React.FC<{ text: string; tip: React.ReactNode }> = ({ text, tip }) => (
  <span className="inline-flex items-center gap-1">{text}<InfoTip text={tip} /></span>
);

/** One statement whole: its figures, its money steps and its parcels. */
const StatementDrawer: React.FC<{ id: string | null; onClose: () => void }> = ({ id, onClose }) => {
  const [s, setS] = useState<GsCodStatement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    if (!id) return undefined;
    let live = true;
    setS(null); setError(null);
    growshipAPI.codStatement(id)
      .then((d) => { if (live) setS(d); })
      .catch((e) => { if (live) setError(readError(e, 'This statement could not be read.')); });
    return () => { live = false; };
  }, [id]);
  useEffect(load, [load]);

  const moves: GsCodMove[] = [...(s?.moves ?? [])].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));
  const lines: GsCodLine[] = s?.lines ?? [];
  const paid = s?.status === 'paid';

  return (
    <Sheet open={!!id} onOpenChange={(o) => { if (!o) onClose(); }}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-3xl">
        <SheetHeader>
          <SheetTitle>COD statement{s && periodText(s) ? `, ${periodText(s)}` : ''}</SheetTitle>
          <SheetDescription>What Growcord Ship collected for your parcels in this period, what it deducted, and what it paid you.</SheetDescription>
        </SheetHeader>
        <div className="mt-4 space-y-5">
          {error && <ErrorNotice message={error} onRetry={load} />}
          {!s && !error && (
            <div className="space-y-2" aria-busy="true">{[0, 1, 2, 3, 4].map((i) => <span key={i} className="block h-3 animate-pulse rounded bg-gray-100" />)}</div>
          )}
          {s && (
            <>
              <dl className="divide-y divide-gray-100">
                <Row k="Status"><StateChip of={STATUS} status={s.status} /></Row>
                <Row k="Period">{periodText(s)}</Row>
                <Row k="Parcels">{count(s.parcels)}</Row>
                {s.approved_at && <Row k="Approved on">{formatDateTime(s.approved_at, '')}</Row>}
                {paid && s.paid_reference && <Row k="Bank reference" mono>{s.paid_reference}</Row>}
                {paid && paidDay(s) && <Row k="Paid on">{paidDay(s)}</Row>}
                {s.terms_version && <Row k="Terms version">{s.terms_version}</Row>}
              </dl>

              <section aria-label="Figures" className="rounded-xl border border-gray-200 p-3">
                <dl className="divide-y divide-gray-100 tabular-nums">
                  <Row k="Collected for you">{amount(s.collected)}</Row>
                  <Row k="Shipping charges">{amount(s.charges)}</Row>
                  <Row k="Paid from your wallet">{amount(s.wallet_paid)}</Row>
                  <Row k="Deducted from COD">{amount(s.deducted)}</Row>
                  <Row k="Net due"><strong>{amount(s.net_due)}</strong></Row>
                </dl>
                <p className="mt-2 text-xs text-gray-500">
                  Shipping charges are what Growcord Ship charged for these parcels: part was paid from your wallet and the
                  rest was deducted from the cash collected. Net due is the cash collected less what was deducted.
                </p>
              </section>

              <section aria-label="Money steps">
                <h3 className="text-sm font-semibold text-gray-800">Money steps</h3>
                <p className="mb-2 text-xs text-gray-500">What was done with the net due, in order.</p>
                <TableShell>
                  <table className="w-full text-sm">
                    <THead>
                      <Th>Step</Th><Th num>Amount</Th><Th>Invoice</Th><Th>Status</Th><Th>Paid or done on</Th>
                    </THead>
                    <TBody>
                      {moves.length === 0 && <EmptyRow colSpan={5}>No money step yet.</EmptyRow>}
                      {moves.map((m) => (
                        <Tr key={m.id}>
                          <Td>{m.label || gsStatusText(m.kind)}</Td>
                          <Td num className="whitespace-nowrap">
                            {amount(m.amount)}
                            {nonZero(m.tds) && <div className="text-[11px] text-gray-500">TDS you deduct: {amount(m.tds)}</div>}
                          </Td>
                          <Td className="font-mono text-xs">{m.invoice_number ?? ''}</Td>
                          <Td>
                            <StateChip of={MOVE_STATUS} status={m.status} />
                            {m.status === 'void' && m.void_reason && <div className="mt-0.5 text-[11px] text-gray-500">{m.void_reason}</div>}
                          </Td>
                          <Td muted className="whitespace-nowrap">{stepDay(m)}</Td>
                        </Tr>
                      ))}
                    </TBody>
                  </table>
                </TableShell>
              </section>

              <section aria-label="Parcels">
                <h3 className="text-sm font-semibold text-gray-800">Parcels</h3>
                <p className="mb-2 text-xs text-gray-500">Each delivered cash on delivery parcel in this statement.</p>
                <TableShell>
                  <table className="w-full text-sm">
                    <THead>
                      <Th>AWB</Th><Th>Order reference</Th><Th>Delivered on</Th><Th num>COD amount</Th><Th num>Collected</Th>
                      <Th num>Charge</Th><Th num>Paid from wallet</Th><Th num>Deducted</Th><Th num>Net</Th>
                    </THead>
                    <TBody>
                      {lines.length === 0 && <EmptyRow colSpan={9}>No parcel in this statement.</EmptyRow>}
                      {lines.map((l, i) => (
                        <Tr key={l.consignment_id ?? l.awb ?? i}>
                          <Td className="whitespace-nowrap font-mono text-xs">{l.awb ?? ''}</Td>
                          <Td className="whitespace-nowrap">{l.reference ?? ''}</Td>
                          <Td muted className="whitespace-nowrap">{day(l.delivered_on)}</Td>
                          <Td num>{amount(l.cod_amount)}</Td>
                          <Td num>{amount(l.collected)}</Td>
                          <Td num>{amount(l.charge)}</Td>
                          <Td num>{amount(l.wallet_paid)}</Td>
                          <Td num>{amount(l.deducted)}</Td>
                          <Td num className="font-medium">{amount(l.net)}</Td>
                        </Tr>
                      ))}
                    </TBody>
                  </table>
                </TableShell>
              </section>
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
};

/* ── where COD goes ────────────────────────────────────────────────────── */

type Choice = 'bank' | 'wallet' | 'part';
type PartMode = 'fixed' | 'percent';

/** The three choices in the store's words: what happens to its COD. */
const OPTIONS: Array<{ id: Choice; title: string; text: string }> = [
  {
    id: 'bank',
    title: 'Bank account',
    text: 'COD is paid to your bank account once the courier has paid Growcord Ship. Growcord Ship approves each payout.',
  },
  {
    id: 'wallet',
    title: 'Wallet',
    text: 'All COD goes into your Growcord Ship wallet on its due day, even before the courier pays. A parcel that then comes back has its COD taken out of the wallet again.',
  },
  {
    id: 'part',
    title: 'Part to wallet',
    text: 'On each payout, once the courier has paid, a fixed amount or a percent goes into your wallet and the rest to your bank account.',
  },
];

const choiceOf = (c: GsCodChoice | null | undefined): Choice =>
  (c?.choice === 'wallet' || c?.choice === 'part' ? c.choice : 'bank');
const howText = (m: string | null | undefined): string => (m === 'click' ? 'On this page' : 'Recorded by Growcord Ship');

/**
 * Where the store's COD goes: the current choice in plain words and who made it; with billing.manage, the three
 * choices to change it (saved as the store's own instruction); the earlier choices folded away.
 */
const ChoiceCard: React.FC<{ page: GsCodRemittance; onSaved: (p: GsCodRemittance) => void }> = ({ page, onSaved }) => {
  const { hasPerm } = useAuth();
  const current = page.choice ?? null;
  const currency = page.currency || 'INR';
  const mayChoose = hasPerm('billing.manage');
  // What is recorded now, as the form holds it (a percent as RateInput's milli-percent: basis points times ten).
  const was = {
    pick: choiceOf(current),
    mode: (current?.part_mode === 'percent' ? 'percent' : 'fixed') as PartMode,
    fixed: current?.amount ? Number(current.amount.minor) : null,
    milli: current?.percent_bp != null ? Number(current.percent_bp) * 10 : null,
  };
  const [pick, setPick] = useState<Choice>(was.pick);
  const [mode, setMode] = useState<PartMode>(was.mode);
  const [fixed, setFixed] = useState<number | null>(was.fixed);
  const [milli, setMilli] = useState<number | null>(was.milli);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  // The page read again (after a save): the form shows what is now recorded.
  useEffect(() => {
    setPick(was.pick); setMode(was.mode); setFixed(was.fixed); setMilli(was.milli);
    // Only when the recorded choice itself changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current]);

  const unchanged = pick === was.pick
    && (pick !== 'part' || (mode === was.mode && (mode === 'fixed' ? fixed === was.fixed : milli === was.milli)));

  const ask = (): GsCodChoiceAsk | string => {
    if (pick !== 'part') return { choice: pick };
    if (mode === 'fixed') {
      return fixed != null && fixed > 0 ? { choice: 'part', part_mode: 'fixed', amount_minor: fixed } : 'Type the amount that goes into your wallet from each payout.';
    }
    const bp = milli == null ? 0 : Math.round(milli / 10);
    return bp >= 1 && bp <= 9999
      ? { choice: 'part', part_mode: 'percent', percent_bp: bp }
      : 'Type a percent from 0.01 to 99.99. All of it is the Wallet choice.';
  };

  const save = () => {
    const a = ask();
    if (typeof a === 'string') { setError(a); return; }
    setSaving(true); setError(null); setSaved(null);
    growshipAPI.chooseCod(a)
      .then((p) => { onSaved(p); setSaved(`Saved. ${p.choice?.words ?? ''}`.trim()); })
      .catch((e) => setError(readError(e, 'Where your COD goes could not be saved.')))
      .finally(() => setSaving(false));
  };

  const history = page.history ?? [];
  const showsBank = choiceOf(current) !== 'wallet';

  return (
    <SectionCard
      title={<Label text="Where your COD goes" tip="Your own instruction to Growcord Ship. It applies to COD not paid out yet; each change is kept below with who made it and when." />}
      description={current?.words ?? ''}
    >
      <div className="space-y-4 text-sm">
        <p className="text-xs text-gray-500">
          {current?.chosen
            ? `Chosen by ${current.accepted_by_name || 'your team'}${current.accepted_at ? ` on ${formatDateTime(current.accepted_at, '')}` : ''}.`
            : 'Nothing chosen yet: COD goes to your bank account.'}
        </p>

        {choiceOf(current) === 'wallet' && page.automatic === false && (
          <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900">
            Moving COD into wallets is not switched on yet on Growcord Ship. Your choice is kept and applies from the day it is.
          </p>
        )}
        {showsBank && page.bank_on_file === false && (
          <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900">
            Growcord Ship has no bank account of yours on file for COD yet. Ask Growcord Ship&apos;s team to add it.
          </p>
        )}

        {!page.available ? (
          <p className="text-gray-600">
            Where COD goes is chosen here by a store that pays its shipping from its Growcord Ship wallet. Ask Growcord
            Ship&apos;s team to change it for this account.
          </p>
        ) : !mayChoose ? (
          <p className="text-gray-600">
            Changing where COD goes needs the billing.manage permission, the one the wallet&apos;s Add money uses. Ask the
            store owner.
          </p>
        ) : (
          <fieldset className="space-y-2" disabled={saving}>
            <legend className="sr-only">Where your COD goes</legend>
            {OPTIONS.map((o) => (
              <div key={o.id} className={`rounded-lg border p-3 ${pick === o.id ? 'border-brand-300 bg-brand-50/40' : 'border-gray-200'}`}>
                <label className="flex cursor-pointer gap-3">
                  <input
                    type="radio"
                    name="cod-goes-to"
                    className="mt-0.5"
                    checked={pick === o.id}
                    onChange={() => { setPick(o.id); setError(null); setSaved(null); }}
                  />
                  <span className="min-w-0">
                    <span className="block font-medium text-gray-900">{o.title}</span>
                    <span className="block text-xs text-gray-600">{o.text}</span>
                  </span>
                </label>
                {o.id === 'part' && pick === 'part' && (
                  <div className="mt-2 flex flex-wrap items-start gap-3 pl-7">
                    <div className="inline-flex items-center gap-3 pt-1.5 text-xs" role="radiogroup" aria-label="How the part is set">
                      <label className="inline-flex items-center gap-1.5">
                        <input type="radio" name="cod-part-mode" checked={mode === 'fixed'} onChange={() => setMode('fixed')} /> A fixed amount
                      </label>
                      <label className="inline-flex items-center gap-1.5">
                        <input type="radio" name="cod-part-mode" checked={mode === 'percent'} onChange={() => setMode('percent')} /> A percent
                      </label>
                    </div>
                    {mode === 'fixed' ? (
                      <MoneyInput value={fixed} currency={currency} onChange={setFixed} aria-label="Amount into your wallet from each payout" />
                    ) : (
                      <RateInput value={milli} onChange={setMilli} max={99990} aria-label="Percent of each payout into your wallet" />
                    )}
                  </div>
                )}
              </div>
            ))}
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Btn type="button" onClick={save} disabled={saving || unchanged}>{saving ? 'Saving' : 'Save'}</Btn>
              {saved && <span role="status" className="text-xs text-emerald-700">{saved}</span>}
            </div>
            {error && <ErrorNotice message={error} />}
          </fieldset>
        )}

        {history.length > 0 && (
          <details className="rounded-lg border border-gray-100 px-3 py-2">
            <summary className="cursor-pointer text-xs font-medium text-gray-700">Choices recorded ({count(history.length)})</summary>
            <ul className="mt-2 divide-y divide-gray-100">
              {history.map((h, i) => (
                <li key={`${h.accepted_at ?? ''}-${i}`} className="py-2 text-xs">
                  <div className="text-gray-900">{h.words}</div>
                  <div className="text-gray-500">
                    {[h.accepted_by_name, formatDateTime(h.accepted_at, ''), howText(h.method)].filter(Boolean).join(', ')}
                  </div>
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </SectionCard>
  );
};

/* ── the COD by due day ───────────────────────────────────────────────── */

const deliveredText = (r: GsCodDueRow): string => {
  const from = day(r.delivered_from);
  const to = day(r.delivered_to);
  return from && to && from !== to ? `${from} to ${to}` : from || to;
};
/** The day a row's money landed, under its state. */
const landedText = (r: GsCodDueRow): string => {
  if (r.state === 'credited' && r.credited_on) return `On ${day(r.credited_on)}`;
  if (r.state === 'bank_pending' && r.credited_on) return `Wallet part on ${day(r.credited_on)}`;
  if (r.state === 'paid' && r.paid_on) return `On ${day(r.paid_on)}`;
  return '';
};

const DueTable: React.FC<{ page: GsCodRemittance | null; onOpen: (id: string) => void }> = ({ page, onOpen }) => {
  const rows = page?.rows ?? [];
  return (
    <SectionCard
      flush
      title="By due day"
      description="Your COD grouped by the day it is due, with where it stands. Open a paid row for its statement."
    >
      <TableShell className="rounded-none border-0 shadow-none">
        <table className="w-full text-sm">
          <THead>
            <Th><Label text="Due on" tip="The day the parcel was delivered plus your cycle." /></Th>
            <Th>Delivered</Th>
            <Th num>Parcels</Th>
            <Th num>Collected</Th>
            <Th num><Label text="Kept out" tip="Shipping charges for these parcels not paid from your wallet already: they are kept out of the COD." /></Th>
            <Th num><Label text="Net" tip="Collected less what is kept out: what reaches your wallet or your bank account." /></Th>
            <Th>Goes to</Th>
            <Th>Where it stands</Th>
          </THead>
          {page === null ? <TableSkeleton cols={8} rows={4} /> : (
            <TBody>
              {rows.length === 0 && <EmptyRow colSpan={8}>No COD waiting, and none paid in the last 60 days.</EmptyRow>}
              {rows.map((r, i) => {
                const opens = !!r.statement_id && OPENS.has(String(r.state ?? ''));
                const open = () => { if (opens && r.statement_id) onOpen(r.statement_id); };
                return (
                  <Tr
                    key={`${r.due_on ?? ''}-${r.state ?? ''}-${r.statement_id ?? i}`}
                    className={opens ? 'cursor-pointer' : undefined}
                    onClick={opens ? open : undefined}
                    tabIndex={opens ? 0 : undefined}
                    onKeyDown={opens ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } } : undefined}
                  >
                    <Td className="whitespace-nowrap font-medium">{day(r.due_on)}</Td>
                    <Td muted className="whitespace-nowrap">{deliveredText(r)}</Td>
                    <Td num>{count(r.parcels)}</Td>
                    <Td num>{amount(r.collected)}</Td>
                    <Td num>{amount(r.kept_out)}</Td>
                    <Td num className="font-medium">{amount(r.net)}</Td>
                    <Td className="whitespace-nowrap">{GOES_TO[String(r.goes_to ?? '')] ?? ''}</Td>
                    <Td>
                      <StateChip of={DUE_STATE} status={r.state} />
                      {landedText(r) && <div className="mt-0.5 text-[11px] text-gray-500">{landedText(r)}</div>}
                    </Td>
                  </Tr>
                );
              })}
            </TBody>
          )}
        </table>
      </TableShell>
      {page?.more && (
        <p className="border-t border-gray-100 px-5 py-2 text-xs text-gray-500">
          Only the latest parcels are counted here; the statements below have every one.
        </p>
      )}
    </SectionCard>
  );
};

/* ── the statements (COD-PAY-1) ───────────────────────────────────────── */

/**
 * The store's COD statements, a page at a time: period, parcels, collected, deducted, net due, paid to bank and
 * status. A row opens the statement. Read only once this part scrolls into view; nothing here writes.
 */
const StatementsSection: React.FC<{ onOpen: (id: string) => void }> = ({ onOpen }) => {
  const [ref, inView] = useInView<HTMLDivElement>();
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<GsCodStatement[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!inView) return undefined;
    let live = true;
    setRows(null); setError(null);
    growshipAPI.codStatements({ limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE })
      .then((p) => {
        if (!live) return;
        // A page past the end (the list got shorter): back to the first.
        if (p.items.length === 0 && page > 1) { setPage(1); return; }
        setRows(p.items); setTotal(p.total);
      })
      .catch((e) => { if (live) { setRows([]); setTotal(0); setError(readError(e, 'The COD statements could not be read.')); } });
    return () => { live = false; };
  }, [page, inView]);
  useEffect(load, [load]);

  return (
    <div ref={ref}>
      <SectionCard flush title="Statements" description="Open a statement for its money steps and its parcels.">
        {error ? (
          <div className="p-4"><ErrorNotice message={error} onRetry={load} /></div>
        ) : rows && rows.length === 0 ? (
          <EmptyState
            icon={Banknote}
            title="No COD statements yet."
            description="A statement appears here when Growcord Ship pays out the cash on delivery it collected for your parcels."
          />
        ) : (
          <TableShell className="rounded-none border-0 shadow-none">
            <table className="w-full text-sm">
              <THead>
                <Th>Period</Th><Th num>Parcels</Th><Th num>Collected</Th><Th num>Deducted</Th><Th num>Net due</Th><Th num>Paid to bank</Th><Th>Status</Th>
              </THead>
              {rows === null ? <TableSkeleton cols={7} rows={5} /> : (
                <TBody>
                  {rows.map((s) => (
                    <Tr
                      key={s.id}
                      className="cursor-pointer"
                      onClick={() => onOpen(s.id)}
                      tabIndex={0}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(s.id); } }}
                      aria-label={`COD statement ${periodText(s)}`}
                    >
                      <Td className="whitespace-nowrap font-medium">{periodText(s)}</Td>
                      <Td num>{count(s.parcels)}</Td>
                      <Td num>{amount(s.collected)}</Td>
                      <Td num>{amount(s.deducted)}</Td>
                      <Td num className="font-medium">{amount(s.net_due)}</Td>
                      <Td num>{amount(s.bank)}</Td>
                      <Td><StateChip of={STATUS} status={s.status} /></Td>
                    </Tr>
                  ))}
                </TBody>
              )}
            </table>
          </TableShell>
        )}
        <Pagination page={page} pageSize={PAGE_SIZE} total={total} onPage={setPage} className="border-t border-gray-100 px-5" />
      </SectionCard>
    </div>
  );
};

/* ── the page ─────────────────────────────────────────────────────────── */

const GrowshipCodRemittance: React.FC = () => {
  const { hasPerm } = useAuth();
  const [page, setPage] = useState<GsCodRemittance | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useDrawerParam();

  const load = useCallback(() => {
    let live = true;
    setError(null);
    growshipAPI.codRemittance()
      .then((p) => { if (live) setPage(p); })
      .catch((e) => { if (live) setError(readError(e, 'Your COD remittance could not be read.')); });
    return () => { live = false; };
  }, []);
  useEffect(load, [load]);

  const open = (id: string) => setOpenId(id);
  const loading = page === null && !error;

  return (
    <Page>
      <PageHeader
        icon={Banknote}
        title="COD remittance"
        description="Cash on delivery Growcord Ship collects for your parcels: when it is due, where it goes, and what was paid."
        actions={hasPerm('orders.read') ? (
          <Link to={RECON} title="The shared COD reconciliation page, on Growcord Ship's payouts to you." className={btn({ variant: 'outline' })}>
            <Scale /> COD reconciliation
          </Link>
        ) : undefined}
      />

      {error && <ErrorNotice message={error} onRetry={load} />}

      <StatGrid cols={4} className="grid-cols-1">
        <StatCard
          label={<Label text="Cycle" tip={page?.cycle_words ?? 'The days after delivery when the COD of a parcel is due.'} />}
          value={loading ? '...' : page?.cycle ?? ''}
          sub={page && page.cycle_days != null ? `Due ${count(page.cycle_days)} day${page.cycle_days === 1 ? '' : 's'} after delivery.` : undefined}
        />
        <StatCard
          label="Due now"
          value={loading ? '...' : amount(page?.due_now_net)}
          tone={nonZero(page?.due_now_net) ? 'warn' : 'default'}
          sub="Net COD of delivered parcels past their due day, not paid out yet."
        />
        <StatCard
          label="Waiting"
          value={loading ? '...' : amount(page?.waiting_net)}
          sub={page ? `${parcelsText(page.waiting_parcels)} delivered and not paid out yet, ${amount(page.waiting_kept_out)} kept out for shipping.` : undefined}
        />
        <StatCard
          label="COD on the way"
          value={loading ? '...' : amount(page?.on_the_way)}
          sub={page ? `${parcelsText(page.on_the_way_parcels)} with cash on delivery, with a courier and not delivered yet.` : undefined}
        />
      </StatGrid>

      {page && <ChoiceCard page={page} onSaved={setPage} />}

      {(page || !error) && <DueTable page={page} onOpen={open} />}

      <StatementsSection onOpen={open} />

      <StatementDrawer id={openId} onClose={() => setOpenId(null)} />
    </Page>
  );
};

export default GrowshipCodRemittance;
