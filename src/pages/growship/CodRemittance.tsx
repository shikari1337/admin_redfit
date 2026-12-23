/**
 * COD remittance (lane COD-RTO-1, owner 7 Dec 2026: "show remittance cycle and options to convert remittance into
 * wallet balance"): one Growcord Ship page for the cash on delivery Growcord Ship collects for this store's parcels.
 *
 * ONE read when the page opens (GET /api/v2/ship/cod-remittance): the cycle and its payout days (owner 7 Dec 2026:
 * every Monday, Wednesday and Friday for parcels delivered at least the cycle's days before; the days are Growcord
 * Ship's data, the (i) words come from the server), where COD goes (Pay to bank or Add to wallet automatically, chosen
 * in Shipping settings, components/growship/CodRemittanceCard, the one control; shown here with a link there), the COD
 * by due day with where it stands, and the COD still on the way. Below it the COD statements (lane COD-PAY-1, folded
 * in from the old CodStatements.tsx, never a second copy): GET /cod-statements, read only once that part scrolls into
 * view, a statement opening in a drawer bound to `?id=` (payments/common useDrawerParam). The courier payouts stay on
 * the shared COD reconciliation page, linked from the header. The store sees only what Growcord Ship charged it, never a
 * courier's cost; every amount is shown in its own currency (payments/data money, Money kept as `{minor, currency}`).
 *
 * Lane COD-REM-2 (owner 9 Dec 2026: "agains each cod show oder containing cod and fees"; 12 Dec 2026: "add option to
 * submit withdrawal too"): each due day row opens its parcels in a drawer (CodParcelsDrawer: order, AWB, delivered,
 * COD, shipping, COD fee, GST, kept out, net), a statement's parcels show shipping, COD fee and GST too, and the store
 * asks for a withdrawal from its wallet to its bank account (CodWithdrawSection).
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Banknote, Scale } from 'lucide-react';
import { errorText } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { formatDateTime, formatDay } from '../../utils/date';
import { dayText } from '@/lib/v2/erp';
import type { Money } from '@/lib/v2/money';
import {
  growshipAPI, gsStatusText, isNotEnabled,
  type GsCodDueRow, type GsCodLine, type GsCodMove, type GsCodRemittance, type GsCodStatement,
} from '@/lib/v2/growship';
import { CodChoiceState, COD_REMITTANCE_SETTING } from '@/components/growship/CodRemittanceCard';
import InfoTip from '@/components/common/InfoTip';
import { useInView } from '@/components/panelAnalytics/useInView';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import {
  Page, PageHeader, SectionCard, StatCard, StatGrid, TableShell, THead, Th, TBody, Tr, Td, EmptyRow, EmptyState, Chip,
  Pagination, TableSkeleton, btn, num, type Tone,
} from '../../components/erp';
import { ErrorNotice, Row, useDrawerParam } from '../payments/common';
import { money } from '../payments/data';
import { CodParcelsDrawer, KEPT_OUT_TIP } from './CodParcelsDrawer';
import { CodWithdrawSection, WITHDRAW_ANCHOR } from './CodWithdrawSection';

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
/** Where a row's money goes; `part` is a split recorded by Growcord Ship's team (never a choice on this screen). */
const GOES_TO: Record<string, string> = { wallet: 'Wallet', bank: 'Bank account', part: 'Wallet and bank account' };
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
                      <Th num><Label text="Shipping" tip="What Growcord Ship charged to ship the parcel, without the COD fee and GST." /></Th>
                      <Th num>COD fee</Th><Th num>GST</Th>
                      <Th num>Charge</Th><Th num>Paid from wallet</Th><Th num>Deducted</Th><Th num>Net</Th>
                    </THead>
                    <TBody>
                      {lines.length === 0 && <EmptyRow colSpan={12}>No parcel in this statement.</EmptyRow>}
                      {lines.map((l, i) => (
                        <Tr key={l.consignment_id ?? l.awb ?? i}>
                          <Td className="whitespace-nowrap font-mono text-xs">{l.awb ?? ''}</Td>
                          <Td className="whitespace-nowrap">{l.reference ?? ''}</Td>
                          <Td muted className="whitespace-nowrap">{day(l.delivered_on)}</Td>
                          <Td num>{amount(l.cod_amount)}</Td>
                          <Td num>{amount(l.collected)}</Td>
                          <Td num>{amount(l.shipping)}</Td>
                          <Td num>{amount(l.cod_fee)}</Td>
                          <Td num>{amount(l.gst)}</Td>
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

/* ── where COD goes ──────────────────────────────────────────────────── */

/**
 * Where the store's COD goes, as chosen in Shipping settings (THE one control, components/growship/CodRemittanceCard,
 * owner 7 Dec 2026: a store setting), with what holds it back and a link there to change it.
 */
const ChoiceSummary: React.FC<{ page: GsCodRemittance }> = ({ page }) => {
  const { hasPerm } = useAuth();
  return (
    <SectionCard
      title={<Label text="Where your COD goes" tip="Your own instruction to Growcord Ship: Pay to bank or Add to wallet automatically. It is chosen in Shipping settings and applies to COD not paid out yet." />}
      action={hasPerm('settings.manage') ? (
        <Link to={COD_REMITTANCE_SETTING} className={btn({ variant: 'outline' })}>Change in Shipping settings</Link>
      ) : undefined}
    >
      <CodChoiceState page={page} />
      {!hasPerm('settings.manage') && (
        <p className="mt-2 text-xs text-gray-500">It is changed in Shipping settings, which needs the settings.manage permission. Ask the store owner.</p>
      )}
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

const DueTable: React.FC<{ page: GsCodRemittance | null; onOpenRow: (r: GsCodDueRow) => void }> = ({ page, onOpenRow }) => {
  const rows = page?.rows ?? [];
  return (
    <SectionCard
      flush
      title="By due day"
      description="Your COD grouped by the day it is due, with where it stands. Open a row for its parcels: each order with its COD and fees."
    >
      <TableShell className="rounded-none border-0 shadow-none">
        <table className="w-full text-sm">
          <THead>
            <Th><Label text="Due on" tip={`The first payout day on or after the day the parcel was delivered plus your cycle. ${page?.cycle_words ?? ''}`.trim()} /></Th>
            <Th>Delivered</Th>
            <Th num>Parcels</Th>
            <Th num>Collected</Th>
            <Th num><Label text="Kept out" tip={KEPT_OUT_TIP} /></Th>
            <Th num><Label text="Net" tip="Collected less what is kept out: what reaches your wallet or your bank account." /></Th>
            <Th>Goes to</Th>
            <Th>Where it stands</Th>
          </THead>
          {page === null ? <TableSkeleton cols={8} rows={4} /> : (
            <TBody>
              {rows.length === 0 && <EmptyRow colSpan={8}>No COD waiting, and none paid in the last 60 days.</EmptyRow>}
              {rows.map((r, i) => {
                const open = () => onOpenRow(r);
                return (
                  <Tr
                    key={`${r.due_on ?? ''}-${r.state ?? ''}-${r.statement_id ?? i}`}
                    className="cursor-pointer"
                    onClick={open}
                    tabIndex={0}
                    aria-label={`Parcels of the COD due on ${day(r.due_on)}`}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } }}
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
/** Shared by the payouts page and GrowShip. Keep the original statement as the only record. */
export function GrowshipPayouts({ filtered }: { filtered: boolean }) {
  const [id, open] = useDrawerParam();
  const { hasPerm } = useAuth();
  if (!hasPerm('shipments.read')) return filtered || id
    ? <p className="text-sm text-gray-600">Shipment read access is required to open GrowShip payout statements.</p> : null;
  return <><StatementsSection onOpen={open} hideDisabled={!filtered} /><StatementDrawer id={id} onClose={() => open(null)} /></>;
}

const StatementsSection: React.FC<{ onOpen: (id: string) => void; hideDisabled?: boolean }> = ({ onOpen, hideDisabled }) => {
  const [disabled, setDisabled] = useState(false);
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
      .catch((e) => {
        if (!live) return;
        if (hideDisabled && isNotEnabled(e)) { setDisabled(true); return; }
        setRows([]); setTotal(0); setError(readError(e, 'The COD statements could not be read.'));
      });
    return () => { live = false; };
  }, [page, inView, hideDisabled]);
  useEffect(load, [load]);
  if (disabled && hideDisabled) return null;

  return (
    <div ref={ref}>
      <SectionCard flush title="GrowShip COD payouts" description="Wallet credits and bank transfers appear automatically. Open a statement for its payment steps and parcels.">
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
                <Th>Period</Th><Th num>Parcels</Th><Th num>Collected</Th><Th num>Deducted</Th><Th num>Net due</Th><Th num>Wallet credit</Th><Th num>Wallet balance covered</Th><Th num>Paid to bank</Th><Th>Paid on</Th><Th>Status</Th>
              </THead>
              {rows === null ? <TableSkeleton cols={10} rows={5} /> : (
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
                      <Td num>{amount(s.done_topup) || '—'}</Td>
                      <Td num>{amount(s.done_cover) || '—'}</Td>
                      <Td num>{amount(s.done_bank) || '—'}</Td>
                      <Td>{s.status === 'paid' ? paidDay(s) : '—'}</Td>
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
  const [openRow, setOpenRow] = useState<GsCodDueRow | null>(null);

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

  // A "Withdraw to bank" link (the Wallet pages) opens this page at the withdrawal section: when the page opens, and
  // once more when the remittance read has answered, as the table above the section then takes its full height.
  const { hash } = useLocation();
  useEffect(() => {
    if (hash !== `#${WITHDRAW_ANCHOR}`) return undefined;
    const frame = window.requestAnimationFrame(() => document.getElementById(WITHDRAW_ANCHOR)?.scrollIntoView({ block: 'start' }));
    return () => window.cancelAnimationFrame(frame);
  }, [hash, loading]);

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
          label={<Label text="Cycle" tip={page?.cycle_words || 'When the COD of a delivered parcel is paid.'} />}
          value={loading ? '...' : page?.cycle ?? ''}
          sub={page && page.cycle_days != null ? `Paid on the first payout day at least ${count(page.cycle_days)} day${page.cycle_days === 1 ? '' : 's'} after delivery.` : undefined}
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

      {page && <ChoiceSummary page={page} />}

      {(page || !error) && <DueTable page={page} onOpenRow={setOpenRow} />}

      <CodWithdrawSection />

      <StatementsSection onOpen={open} />

      <CodParcelsDrawer
        key={openRow ? `${openRow.due_on ?? ''}-${openRow.state ?? ''}-${openRow.statement_id ?? ''}` : 'closed'}
        row={openRow}
        stateText={openRow ? DUE_STATE[String(openRow.state ?? '')]?.text : undefined}
        onClose={() => setOpenRow(null)}
        onOpenStatement={openRow && OPENS.has(String(openRow.state ?? '')) ? (id) => { setOpenRow(null); open(id); } : undefined}
      />

      <StatementDrawer id={openId} onClose={() => setOpenId(null)} />
    </Page>
  );
};

export default GrowshipCodRemittance;
