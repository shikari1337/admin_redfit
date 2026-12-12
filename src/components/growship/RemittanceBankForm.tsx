/**
 * The store's bank account for COD (lane COD-REM-2, review 1 S4; growcord-rs DEC-126): what Growcord Ship has on file,
 * masked (holder, bank, IFSC, the account's last four, when it last changed), and a form to add or change it: the
 * account holder, the account number twice, and the IFSC with the bank's name shown from the one RBI lookup
 * (lib/v2/reference lookupIfsc). Saving asks for a confirmation first (PUT /api/v2/ship/remittance-bank); the server
 * checks the IFSC again and keeps the bank's name from it. Withdrawals to the bank and COD payouts go to this account.
 *
 * Used by the COD remittance page (Withdraw to bank) and the Shipping settings COD card. Shown only to a person with
 * billing.manage (the parent decides). `bank` given: shown as it is; else read once when mounted.
 */
import React, { useEffect, useState } from 'react';
import { Btn, Field, TextInput } from '../erp';
import { errorText } from '../../services/api';
import { formatDateTime } from '../../utils/date';
import { lookupIfsc } from '@/lib/v2/reference';
import { growshipAPI, type GsCodBank } from '@/lib/v2/growship';

/** The bank account in words: holder, bank, IFSC and the account's last four; never the whole number. */
export const bankWords = (b: GsCodBank | null | undefined): string => {
  if (!b) return '';
  return [
    b.holder ?? '',
    b.bank_name ?? '',
    b.ifsc ? `IFSC ${b.ifsc}` : '',
    b.account_last4 ? `account ending ${b.account_last4}` : '',
  ].filter(Boolean).join(', ');
};

const digits = (s: string): string => s.replace(/\s+/g, '');

export const RemittanceBankForm: React.FC<{
  /** The account as a parent already read it (masked); absent: read here. */
  bank?: GsCodBank | null;
  /** Called with the account as saved (masked). */
  onSaved?: (b: GsCodBank) => void;
}> = ({ bank: given, onSaved }) => {
  const [bank, setBank] = useState<GsCodBank | null>(given ?? null);
  const [readError, setReadError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [holder, setHolder] = useState('');
  const [account, setAccount] = useState('');
  const [again, setAgain] = useState('');
  const [ifsc, setIfsc] = useState('');
  const [branch, setBranch] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);

  useEffect(() => { if (given !== undefined) setBank(given ?? null); }, [given]);
  useEffect(() => {
    if (given !== undefined) return undefined;
    let live = true;
    growshipAPI.remittanceBank()
      .then((b) => { if (live) setBank(b); })
      .catch((e) => { if (live) setReadError(errorText(e, 'Your bank account for COD could not be read.')); });
    return () => { live = false; };
  }, [given]);

  // The bank's name from the IFSC, through the one RBI lookup, once it has its 11 characters.
  const code = ifsc.replace(/\s+/g, '').toUpperCase();
  useEffect(() => {
    if (code.length !== 11) { setBranch(null); return undefined; }
    let live = true;
    lookupIfsc(code).then((r) => {
      if (!live) return;
      setBranch(r.ok ? { ok: true, text: [r.branch.bank, r.branch.branch].filter(Boolean).join(', ') } : { ok: false, text: r.reason });
    });
    return () => { live = false; };
  }, [code]);

  const start = () => {
    setOpen(true); setError(null); setSaved(null);
    setHolder(bank?.holder ?? ''); setAccount(''); setAgain(''); setIfsc(bank?.ifsc ?? '');
  };

  const save = async () => {
    setError(null); setSaved(null);
    const name = holder.trim();
    const number = digits(account);
    if (name.length < 2 || name.length > 140) { setError("Give the account holder's name, as the bank has it."); return; }
    if (!/^\d{6,20}$/.test(number)) { setError('An account number is 6 to 20 digits.'); return; }
    if (number !== digits(again)) { setError('The two account numbers are not the same.'); return; }
    if (code.length !== 11) { setError('An IFSC has 11 characters.'); return; }
    if (branch && !branch.ok) { setError(branch.text); return; }
    const where = branch?.ok && branch.text ? ` at ${branch.text}` : '';
    if (!window.confirm(`Save the bank account ending ${number.slice(-4)}${where} for ${name}? Withdrawals to the bank and COD payouts go to it from now on.`)) return;
    setBusy(true);
    try {
      const b = await growshipAPI.saveRemittanceBank({ holder: name, account_number: number, ifsc: code });
      setBank(b); setOpen(false); setAccount(''); setAgain('');
      setSaved('Saved. Growcord Ship pays to this account from now on.');
      onSaved?.(b);
    } catch (e) {
      setError(errorText(e, 'The bank account could not be saved.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2 text-sm">
      {readError && <p className="text-red-700">{readError}</p>}
      {bank?.on_file && bank.complete ? (
        <p className="text-gray-900">
          {bankWords(bank)}
          {bank.updated_at && <span className="block text-xs text-gray-500">Changed on {formatDateTime(bank.updated_at, '')}</span>}
        </p>
      ) : bank?.on_file ? (
        <p className="text-amber-900">The bank account on file needs its account number and IFSC before money can go to it. Enter it again.</p>
      ) : bank ? (
        <p className="text-amber-900">No bank account is on file for COD yet. Add it so withdrawals and payouts can be paid to it.</p>
      ) : null}
      {saved && <p role="status" className="text-emerald-800">{saved}</p>}

      {!open ? (
        bank && (
          <Btn type="button" variant="outline" size="sm" onClick={start}>
            {bank.on_file ? 'Change bank account' : 'Add bank account'}
          </Btn>
        )
      ) : (
        <div className="space-y-3 rounded-lg border border-gray-200 p-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Account holder">
              <TextInput value={holder} maxLength={140} disabled={busy} onChange={(e) => setHolder(e.target.value)} autoComplete="off" />
            </Field>
            <Field label="IFSC">
              <TextInput
                value={ifsc}
                maxLength={11}
                disabled={busy}
                onChange={(e) => setIfsc(e.target.value.toUpperCase())}
                autoComplete="off"
                className="uppercase"
              />
              {branch && <span className={`text-xs ${branch.ok ? 'text-gray-600' : 'text-red-700'}`}>{branch.text}</span>}
            </Field>
            <Field label="Account number">
              <TextInput value={account} inputMode="numeric" maxLength={24} disabled={busy} onChange={(e) => setAccount(e.target.value)} autoComplete="off" />
            </Field>
            <Field label="Account number again">
              <TextInput value={again} inputMode="numeric" maxLength={24} disabled={busy} onChange={(e) => setAgain(e.target.value)} autoComplete="off" />
            </Field>
          </div>
          {error && <p className="text-red-700">{error}</p>}
          <div className="flex flex-wrap gap-2">
            <Btn type="button" size="sm" disabled={busy} onClick={() => { void save(); }}>Save bank account</Btn>
            <Btn type="button" variant="ghost" size="sm" disabled={busy} onClick={() => { setOpen(false); setError(null); }}>Close</Btn>
          </div>
        </div>
      )}
    </div>
  );
};

export default RemittanceBankForm;
