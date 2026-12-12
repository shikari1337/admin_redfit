/**
 * Withdraw to bank (lane COD-REM-2, owner 12 Dec 2026 09:45:54 IST: "instead of auto cod , add option to submit
 * withdrawal too"; growcord-rs DEC-125): the store asks Growcord Ship to pay money from its wallet to its bank account on
 * file. Shows what can be withdrawn now (the wallet's balance less the withdrawals still waiting; never a credit line,
 * never COD still to come), the bank account on file masked (its bank named from its IFSC through the one RBI helper,
 * lib/v2/reference lookupIfsc), an amount and a note, and the store's requests with their state and Cancel while one
 * still waits. Nothing is taken from the wallet until Growcord Ship approves a request.
 *
 * Read once this part scrolls into view (GET /api/v2/ship/withdrawals). Needs billing.manage, the permission the
 * wallet's Add money uses; without it the section says so and reads nothing. Money as on the wire, `{minor, currency}`.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Landmark } from 'lucide-react';
import InfoTip from '@/components/common/InfoTip';
import { useInView } from '@/components/panelAnalytics/useInView';
import {
  Btn, Chip, EmptyRow, Field, SectionCard, TableShell, TableSkeleton, TBody, Td, TextInput, Th, THead, Tr, type Tone,
} from '../../components/erp';
import { useAuth } from '../../contexts/AuthContext';
import { errorText } from '../../services/api';
import { formatDateTime } from '../../utils/date';
import { dayText } from '@/lib/v2/erp';
import { majorToMinor, type Money } from '@/lib/v2/money';
import { lookupIfsc } from '@/lib/v2/reference';
import { growshipAPI, isNotEnabled, type GsCodBank, type GsCodWithdrawal, type GsCodWithdrawals } from '@/lib/v2/growship';
import { ErrorNotice, Row } from '../payments/common';
import { money } from '../payments/data';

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

/** The bank account in words: holder, bank, IFSC and the account's last four; never the whole number. */
const bankWords = (b: GsCodBank | null | undefined, bankName: string | null): string => {
  if (!b) return '';
  const parts = [
    b.holder ?? '',
    b.bank_name || bankName || '',
    b.ifsc ? `IFSC ${b.ifsc}` : '',
    b.account_last4 ? `account ending ${b.account_last4}` : '',
  ].filter(Boolean);
  return parts.join(', ');
};

const BankState: React.FC<{ bank: GsCodBank | null | undefined; bankName: string | null }> = ({ bank, bankName }) => {
  if (!bank?.on_file) {
    return (
      <p className="text-sm text-amber-900">
        No bank account is on file for this store, so nothing can be withdrawn yet. Ask Growcord Ship&apos;s team to add your
        bank account: the account holder, account number and IFSC.
      </p>
    );
  }
  if (!bank.complete) {
    return (
      <p className="text-sm text-amber-900">
        The bank account on file needs its account number and IFSC before money can go to it. Ask Growcord Ship&apos;s team to
        enter it again.
      </p>
    );
  }
  return <p className="text-sm text-gray-900">{bankWords(bank, bankName)}</p>;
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
  const [bankName, setBankName] = useState<string | null>(null);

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

  // The bank's name from its IFSC, through the one RBI helper, when the record on file does not carry it.
  const ifsc = data?.bank?.ifsc ?? '';
  const named = !!data?.bank?.bank_name;
  useEffect(() => {
    if (!ifsc || named) { setBankName(null); return undefined; }
    let live = true;
    lookupIfsc(ifsc).then((r) => {
      if (live && r.ok) setBankName([r.branch.bank, r.branch.branch].filter(Boolean).join(', '));
    });
    return () => { live = false; };
  }, [ifsc, named]);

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
    <div ref={ref}>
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
                  <Row k="Bank account"><BankState bank={data.bank} bankName={bankName} /></Row>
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
