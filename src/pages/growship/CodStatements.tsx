/**
 * COD statements (lane COD-PAY-1, 4 Dec 2026): what Growcord Ship collected as cash on delivery for this store's
 * parcels, what it deducted, and what it paid. Read only: GET /api/v2/ship/cod-statements (approved and paid ones)
 * and GET /api/v2/ship/cod-statements/{id} (growcord-rs .runs/COD-PAY-1/API.md, "The store"). A statement opens in a
 * drawer bound to `?id=` (payments/common useDrawerParam), as the payments pages do. The store sees only what
 * Growcord Ship charged it, never a courier's cost; every amount is shown as the statement holds it, in its own
 * currency (payments/data money, Money kept as `{minor, currency}`).
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Banknote } from 'lucide-react';
import { errorText } from '../../services/api';
import { formatDateTime, formatDay } from '../../utils/date';
import { dayText } from '@/lib/v2/erp';
import type { Money } from '@/lib/v2/money';
import { growshipAPI, gsStatusText, isNotEnabled, type GsCodLine, type GsCodMove, type GsCodStatement } from '@/lib/v2/growship';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import {
  Page, PageHeader, SectionCard, TableShell, THead, Th, TBody, Tr, Td, EmptyRow, EmptyState, Chip, Pagination, TableSkeleton,
  num, type Tone,
} from '../../components/erp';
import { ErrorNotice, Row, useDrawerParam } from '../payments/common';
import { money } from '../payments/data';

const PAGE_SIZE = 25;

/** A Money in its own currency; blank when there is none. */
const amount = (m: Money | null | undefined): string => (m ? money(m.minor, m.currency) : '');
const nonZero = (m: Money | null | undefined): boolean => !!m && Number(m.minor) !== 0;
/** A calendar day (YYYY-MM-DD) in words; blank when there is none. */
const day = (d: string | null | undefined): string => dayText(d, '');
const count = (n: number | null | undefined): string => (n == null ? '' : num(n));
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
const StateChip: React.FC<{ of: Record<string, { text: string; tone: Tone }>; status?: string | null }> = ({ of, status }) => {
  const s = of[String(status ?? '')];
  return <Chip tone={s?.tone ?? 'neutral'}>{s?.text ?? gsStatusText(status)}</Chip>;
};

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

/**
 * The store's COD statements, a page at a time: period, parcels, collected, deducted, net due, paid to bank and
 * status. A row opens the statement. Nothing here writes.
 */
const GrowshipCodStatements: React.FC = () => {
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<GsCodStatement[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useDrawerParam();

  const load = useCallback(() => {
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
  }, [page]);
  useEffect(load, [load]);

  const open = (id: string) => setOpenId(id);

  return (
    <Page>
      <PageHeader
        icon={Banknote}
        title="COD statements"
        description="Cash on delivery Growcord Ship collected for your parcels, what it deducted, and what it paid to your bank."
      />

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
                      onClick={() => open(s.id)}
                      tabIndex={0}
                      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(s.id); } }}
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

      <StatementDrawer id={openId} onClose={() => setOpenId(null)} />
    </Page>
  );
};

export default GrowshipCodStatements;
