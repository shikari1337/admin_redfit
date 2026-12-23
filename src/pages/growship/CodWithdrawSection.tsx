/**
 * Withdraw to bank (lane COD-REM-2, owner 12 Dec 2026 09:45:54 IST: "instead of auto cod , add option to submit
 * withdrawal too"; growcord-rs DEC-126): the store asks Growcord Ship to pay money from its wallet to its bank account on
 * file. Shows what can be withdrawn now (the wallet's balance less the withdrawals still waiting; never a credit line,
 * never COD still to come), the bank account on file masked with Add or Change (components/growship/RemittanceBankForm,
 * the IFSC through the one RBI helper), an amount and a note, and the store's requests with their state and Cancel
 * while one still waits. Nothing is taken from the wallet until Growcord Ship approves a request.
 *
 * Read once this part scrolls into view (GET /api/v2/ship/withdrawals). Needs billing.manage, the permission the
 * wallet's Add money uses; without it the section says so and reads nothing. Money as on the wire, `{minor, currency}`.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Landmark } from 'lucide-react';
import InfoTip from '@/components/common/InfoTip';
import { useInView } from '@/components/panelAnalytics/useInView';
import {
  Btn, Chip, EmptyRow, Field, SectionCard, TableShell, TableSkeleton, TBody, Td, TextInput, Th, THead, Tr, type Tone,
} from '../../components/erp';
import { useAuth } from '../../contexts/AuthContext';
import { errorText, shippingAPI } from '../../services/api';
import { formatDateTime } from '../../utils/date';
import { dayText } from '@/lib/v2/erp';
import { majorToMinor, type Money } from '@/lib/v2/money';
import { RemittanceBankForm } from '@/components/growship/RemittanceBankForm';
import { growshipAPI, isNotEnabled, type GsCodWithdrawal, type GsCodWithdrawals } from '@/lib/v2/growship';
import { ErrorNotice, Row } from '../payments/common';
import { money } from '../payments/data';
import { GROWSHIP_COD_REMITTANCE } from '../../lib/menu';
import { moduleOn, permitted } from '../../components/menu/menuAccess';
import { canOpenPath } from '../../lib/routePermissions';

const amount = (m: Money | null | undefined): string => (m ? money(m.minor, m.currency) : '');

/** Where a request stands, in the store's words. */
const STATUS: Record<string, { text: string; tone: Tone }> = {
  submitted: { text: 'Waiting for Growcord Ship', tone: 'amber' },
  approved: { text: 'Approved, bank transfer waiting', tone: 'amber' },
  paid: { text: 'Paid to your bank', tone: 'green' },
  rejected: { text: 'Rejected', tone: 'red' },
  cancelled: { text: 'Cancelled', tone: 'neutral' },
};

/** The error code a refusal carries (ship.withdrawal_*), and its details. */
const codeOf = (e: any): string => String(e?.response?.data?.code ?? e?.response?.data?.error?.code ?? '');
const detailsOf = (e: any): Record<string, unknown> =>
  (e?.response?.data?.details ?? e?.response?.data?.error?.details ?? {}) as Record<string, unknown>;

/** The section's place on the COD remittance page: a link to it opens the page there (CodRemittance scrolls to it). */
export const WITHDRAW_ANCHOR = 'withdraw';

/**
 * "Withdraw to bank" (WALLET-WITHDRAW-LINK): a link to this section on the COD remittance page, shown only where the
 * section takes a request: the person may open that page and has billing.manage, and the store pays its shipping from
 * the wallet (the withdrawals read's `available`, one row asked). Nothing shows while the reads run or when one fails.
 * Withdrawals are asked only once the store's carriers list Growcord Ship (GET /shipping/providers, the signal the
 * returns panel uses), so a store without it gets no refused read on every wallet page open (review 1 N6).
 */
export const WithdrawToBankLink: React.FC<{ className?: string }> = ({ className }) => {
  const { hasPerm, canAccess } = useAuth();
  const access = { hasPerm, canAccess };
  const may = permitted(GROWSHIP_COD_REMITTANCE, access) && moduleOn(GROWSHIP_COD_REMITTANCE, access)
    && canOpenPath(GROWSHIP_COD_REMITTANCE.to, hasPerm, canAccess) && hasPerm('billing.manage');
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    if (!may) { setAvailable(false); return undefined; }
    let live = true;
    shippingAPI.getProviders()
      .then((r: any) => {
        const list: any[] = Array.isArray(r) ? r : Array.isArray(r?.data) ? r.data : Array.isArray(r?.data?.data) ? r.data.data : [];
        if (!list.some((p) => p?.id === 'growcord_ship')) return false;
        return growshipAPI.withdrawals({ limit: 1 }).then((d) => !!d?.available);
      })
      .then((ok) => { if (live) setAvailable(ok); })
      .catch(() => { if (live) setAvailable(false); });
    return () => { live = false; };
  }, [may]);
  if (!available) return null;
  return (
    <Link to={`${GROWSHIP_COD_REMITTANCE.to}#${WITHDRAW_ANCHOR}`} className={className} data-testid="withdraw-to-bank-link"
      title="Ask Growcord Ship to pay money from your wallet to your bank account. Opens the request on COD remittance.">
      <Landmark aria-hidden /> Withdraw to bank
    </Link>
  );
};

export const CodWithdrawSection: React.FC = () => {
  const { hasPerm } = useAuth();
  const may = hasPerm('billing.manage');
  const [ref, inView] = useInView<HTMLDivElement>();
  const [data, setData] = useState<GsCodWithdrawals | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [amountText, setAmountText] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    if (!inView || !may) return undefined;
    let live = true;
    setError(null);
    growshipAPI.withdrawals({ limit: 25 })
      .then((d) => { if (live) setData(d); })
      .catch((e) => {
        if (!live) return;
        setError(isNotEnabled(e) ? 'Growcord Ship is not switched on for this store yet.' : errorText(e, 'Your withdrawals could not be read.'));
      });
    return () => { live = false; };
  }, [inView, may]);
  useEffect(load, [load]);

  const currency = data?.currency || 'INR';
  const withdrawable = data?.withdrawable ?? null;
  const canAsk = !!data?.available && !!data?.wallet_read && !!data?.bank?.complete && Number(withdrawable?.minor ?? 0) > 0;

  const refusal = (e: unknown): string => {
    const code = codeOf(e);
    if (code === 'ship.withdrawal_over_balance') {
      const most = Number(detailsOf(e).withdrawable_minor);
      if (Number.isFinite(most)) return `That is more than can be withdrawn now. At most ${money(most, currency)}.`;
    }
    return errorText(e, 'The withdrawal could not be sent.');
  };

  const submit = async () => {
    setFormError(null); setNotice(null);
    const minor = majorToMinor(amountText, currency);
    if (minor === null || minor <= 0) { setFormError('Give an amount above zero.'); return; }
    if (withdrawable && minor > Number(withdrawable.minor)) {
      setFormError(`At most ${amount(withdrawable)} can be withdrawn now.`);
      return;
    }
    const to = data?.bank?.account_last4 ? ` ending ${data.bank.account_last4}` : '';
    if (!window.confirm(`Ask Growcord Ship to pay ${money(minor, currency)} from your wallet to your bank account${to}? It is taken from the wallet when Growcord Ship approves it.`)) return;
    setBusy(true);
    try {
      const d = await growshipAPI.withdraw({ amount_minor: minor, ...(note.trim() ? { note: note.trim() } : {}) });
      setData(d);
      setAmountText(''); setNote('');
      setNotice('Sent. Growcord Ship approves it, then pays it to your bank account and records the transfer here.');
    } catch (e) {
      setFormError(refusal(e));
    } finally {
      setBusy(false);
    }
  };

  const cancel = async (w: GsCodWithdrawal) => {
    if (!window.confirm(`Cancel the withdrawal of ${amount(w.amount)}? Nothing was taken from your wallet for it.`)) return;
    setFormError(null); setNotice(null); setBusy(true);
    try {
      setData(await growshipAPI.cancelWithdrawal(w.id));
      setNotice('Withdrawal cancelled.');
    } catch (e) {
      setFormError(errorText(e, 'The withdrawal could not be cancelled.'));
    } finally {
      setBusy(false);
    }
  };

  const items = data?.items ?? [];
  return (
    <div ref={ref} id={WITHDRAW_ANCHOR} className="scroll-mt-4">
      <SectionCard
        title={<span className="inline-flex items-center gap-2"><Landmark className="h-4 w-4" aria-hidden />Withdraw to bank</span>}
        description="Ask Growcord Ship to pay money from your wallet to your bank account on file."
      >
        {!may ? (
          <p className="text-sm text-gray-600">Withdrawals need the billing.manage permission. Ask the store owner.</p>
        ) : (
          <div className="space-y-4">
            {error && <ErrorNotice message={error} onRetry={load} />}
            {data && !data.available && (
              <p className="text-sm text-gray-600">Withdrawals are for stores that pay their shipping from the wallet. Ask Growcord Ship&apos;s team.</p>
            )}
            {data && data.available && (
              <>
                <dl className="divide-y divide-gray-100 tabular-nums">
                  <Row k="Wallet balance">{data.wallet_read ? amount(data.balance) : 'Not read just now'}</Row>
                  <Row k={<span className="inline-flex items-center gap-1">Waiting<InfoTip text="Withdrawals you asked for that Growcord Ship has not approved yet. They are held back from what can be withdrawn." /></span>}>
                    {amount(data.open)}
                  </Row>
                  <Row k={<span className="inline-flex items-center gap-1">Approved<InfoTip text="Taken from your wallet already; Growcord Ship is paying them to your bank account." /></span>}>
                    {amount(data.approved)}
                  </Row>
                  <Row k={<span className="inline-flex items-center gap-1">Can withdraw now<InfoTip text="Your wallet balance less the withdrawals still waiting. COD still to come and any credit allowed on the wallet do not count, and a withdrawal never takes the wallet below zero." /></span>}>
                    <strong>{data.wallet_read ? amount(withdrawable) : ''}</strong>
                  </Row>
                  <Row k="Bank account"><RemittanceBankForm bank={data.bank ?? null} onSaved={() => { load(); }} /></Row>
                </dl>

                <div className="flex flex-wrap items-end gap-3">
                  <Field label={`Amount (${currency})`}>
                    <TextInput
                      inputMode="decimal"
                      value={amountText}
                      disabled={!canAsk || busy}
                      onChange={(e) => setAmountText(e.target.value)}
                      className="w-40 text-right tabular-nums"
                      aria-label="Amount to withdraw"
                    />
                  </Field>
                  <Field label="Note (optional)" className="min-w-[14rem] flex-1">
                    <TextInput
                      value={note}
                      maxLength={500}
                      disabled={!canAsk || busy}
                      onChange={(e) => setNote(e.target.value)}
                      aria-label="Note for Growcord Ship"
                    />
                  </Field>
                  <Btn type="button" onClick={() => { void submit(); }} disabled={!canAsk || busy}>Withdraw to bank</Btn>
                </div>
                {formError && <ErrorNotice message={formError} />}
                {notice && <p role="status" className="text-sm text-emerald-800">{notice}</p>}
              </>
            )}

            <TableShell>
              <table className="w-full text-sm">
                <THead>
                  <Th>Asked on</Th><Th num>Amount</Th><Th>Bank account</Th><Th>Where it stands</Th><Th>Note</Th><Th />
                </THead>
                {data === null && !error ? <TableSkeleton cols={6} rows={3} /> : (
                  <TBody>
                    {items.length === 0 && <EmptyRow colSpan={6}>No withdrawal asked yet.</EmptyRow>}
                    {items.map((w) => {
                      const s = STATUS[String(w.status ?? '')];
                      return (
                        <Tr key={w.id}>
                          <Td muted className="whitespace-nowrap">{formatDateTime(w.requested_at, '')}</Td>
                          <Td num className="whitespace-nowrap font-medium">{amount(w.amount)}</Td>
                          <Td className="whitespace-nowrap">{w.bank?.account_last4 ? `Ending ${w.bank.account_last4}` : ''}</Td>
                          <Td>
                            <Chip tone={s?.tone ?? 'neutral'}>{s?.text ?? String(w.status ?? '')}</Chip>
                            {w.status === 'paid' && (
                              <div className="mt-0.5 text-[11px] text-gray-500">
                                {[w.paid_on ? `On ${dayText(w.paid_on, '')}` : '', w.paid_reference ? `reference ${w.paid_reference}` : ''].filter(Boolean).join(', ')}
                              </div>
                            )}
                            {w.status === 'rejected' && w.reject_reason && <div className="mt-0.5 text-[11px] text-gray-500">{w.reject_reason}</div>}
                          </Td>
                          <Td muted>{w.note ?? ''}</Td>
                          <Td className="text-right">
                            {w.status === 'submitted' && (
                              <Btn type="button" variant="dangerOutline" size="sm" disabled={busy} onClick={() => { void cancel(w); }}>Cancel</Btn>
                            )}
                          </Td>
                        </Tr>
                      );
                    })}
                  </TBody>
                )}
              </table>
            </TableShell>
          </div>
        )}
      </SectionCard>
    </div>
  );
};

export default CodWithdrawSection;
