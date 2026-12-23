import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Loader2, Plus, Wallet as WalletIcon } from 'lucide-react';
import { walletAPI, errorText } from '../../services/api';
import { useAuth } from '../../contexts/AuthContext';
import { startWalletRecharge } from '@/lib/walletRecharge';
import { fmtRupees } from '@/lib/money';
import { Btn, SectionCard, TextInput } from '../erp';

/** The store's Growcord wallet (`GET /wallet`, platform WalletView). Money in rupees. */
export interface StoreWallet {
  /** May be below zero: a debit may go down to minus the COD waiting to be paid to the store (DEC-119). */
  balance: number;
  low_balance_threshold: number | null;
  is_low: boolean;
  allow_negative: boolean;
  is_active: boolean;
  /** COD collected on the store's Growcord Ship parcels and not yet paid out to it (0 from a server without it). */
  cod_waiting: number;
  /** What the store can spend now: the balance plus the COD waiting (the balance from a server without it). */
  can_spend: number;
}

/** What a wallet can spend now (WALLET-NEG-1): its `can_spend`, else its balance. */
export function canSpend(wallet: StoreWallet): number {
  return Number.isFinite(wallet.can_spend) ? wallet.can_spend : wallet.balance;
}

/** Balance, COD waiting to be paid and can spend, in plain words, one line each (DEC-119). */
export const WalletFigures: React.FC<{ wallet: StoreWallet; className?: string }> = ({ wallet, className }) => (
  <div className={className ?? 'mt-1 space-y-0.5 text-xs text-gray-600'}>
    {wallet.cod_waiting > 0 && <div>COD waiting to be paid: <span className="font-medium tabular-nums text-gray-900">{fmtRupees(wallet.cod_waiting)}</span></div>}
    <div>Can spend now: <span className="font-medium tabular-nums text-gray-900">{fmtRupees(canSpend(wallet))}</span></div>
    {wallet.cod_waiting > 0 && <div>The wallet may go below zero, down to minus the COD waiting to be paid.</div>}
  </div>
);

/** A wallet answer (rupees, Money already turned into rupees by the v2 adapter) as the screens read it. */
export function storeWalletOf(w: any): StoreWallet | null {
  const balance = Number(w?.balance);
  if (!Number.isFinite(balance)) return null;
  const cod = Number(w?.cod_waiting);
  const spend = Number(w?.can_spend);
  return {
    balance,
    low_balance_threshold: w?.low_balance_threshold == null ? null : Number(w.low_balance_threshold),
    is_low: !!w?.is_low,
    allow_negative: !!w?.allow_negative,
    is_active: w?.is_active !== false,
    cod_waiting: Number.isFinite(cod) && cod > 0 ? cod : 0,
    can_spend: Number.isFinite(spend) ? spend : balance,
  };
}

/**
 * The wallet Growcord Ship freight comes off, read once when the screen opens (billing.read). `wallet` is
 * `undefined` while asking and `null` when it cannot be read; `error` says why.
 */
export function useStoreWallet(enabled = true) {
  const [wallet, setWallet] = useState<StoreWallet | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(() => {
    if (!enabled) { setWallet(null); return; }
    walletAPI.get()
      .then((w: any) => {
        const read = storeWalletOf(w);
        if (!read) { setWallet(null); setError('The wallet answered without a balance.'); return; }
        setError(null);
        setWallet(read);
      })
      .catch((e) => { setWallet(null); setError(errorText(e, 'The wallet could not be read.')); });
  }, [enabled]);
  useEffect(() => { reload(); }, [reload]);
  return { wallet, error, reload };
}

/** Amount box and Add money: the shared Razorpay recharge (lib/walletRecharge.ts). Shown only with billing.manage. */
export const WalletRechargeBox: React.FC<{ onPaid: (amount: number) => void; defaultAmount?: number; compact?: boolean }> = ({
  onPaid, defaultAmount = 1000, compact,
}) => {
  const { hasPerm } = useAuth();
  const [amount, setAmount] = useState(String(defaultAmount));
  // An amount the person typed stays; only an untouched box follows the suggested amount.
  const [typed, setTyped] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  useEffect(() => { if (!typed) setAmount(String(defaultAmount)); }, [defaultAmount, typed]);
  if (!hasPerm('billing.manage')) {
    return <p className="text-xs text-gray-500">Adding money needs the billing.manage permission. Ask the store owner.</p>;
  }
  const go = async () => {
    const n = parseFloat(amount);
    if (!n || n <= 0) { setError('Enter an amount in rupees.'); return; }
    setError(null); setDone(null); setBusy(true);
    await startWalletRecharge(n, {
      onPaid: (paid) => { setDone(`${fmtRupees(paid)} added to the wallet.`); onPaid(paid); },
      onError: (m) => setError(m),
      onDone: () => setBusy(false),
    });
  };
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-end gap-2">
        <label className={compact ? 'block' : 'block space-y-1'}>
          {!compact && <span className="block text-xs font-medium text-gray-500">Amount (Rs)</span>}
          <TextInput
            type="number" min="1" step="1" inputMode="numeric" value={amount}
            onChange={(e) => { setTyped(true); setAmount(e.target.value); }} className="w-32" aria-label="Amount to add in rupees"
          />
        </label>
        <Btn onClick={go} disabled={busy}>
          {busy ? <Loader2 className="animate-spin" /> : <Plus />}
          Add money
        </Btn>
      </div>
      {error && <p className="text-xs text-red-600">{error}</p>}
      {done && <p className="text-xs text-emerald-700">{done}</p>}
    </div>
  );
};

/** Balance, low balance warning and Add money, as one card. */
export const WalletCard: React.FC<{
  wallet: StoreWallet | null | undefined;
  error: string | null;
  onChanged: () => void;
  /** Rupees the next bookings need, when known: the card says whether the balance covers it. */
  needed?: number | null;
  /** The Wallet history link in the card's corner; off on the wallet history page itself. Default on. */
  historyLink?: boolean;
}> = ({ wallet, error, onChanged, needed, historyLink = true }) => {
  const { hasPerm } = useAuth();
  if (!hasPerm('billing.read')) {
    return (
      <SectionCard title="Wallet">
        <p className="text-sm text-gray-600">Growcord Ship freight comes off your organisation's one wallet. Seeing its balance needs the billing.read permission.</p>
      </SectionCard>
    );
  }
  const short = wallet && needed != null && needed > 0 && !wallet.allow_negative ? Math.max(0, Math.round((needed - canSpend(wallet)) * 100) / 100) : 0;
  const low = !!wallet && (wallet.is_low || canSpend(wallet) <= 0);
  return (
    <SectionCard
      title={<span className="flex items-center gap-2"><WalletIcon className="h-4 w-4 text-gray-500" /> Wallet</span>}
      description="Your organisation's one wallet: every store of it spends from here. Growcord Ship freight is taken from it when a parcel is booked."
      action={historyLink ? <Link to="/growship/wallet" className="text-sm text-blue-700 hover:underline">Wallet history</Link> : undefined}
    >
      {wallet === undefined && <p className="text-sm text-gray-500">Reading the balance...</p>}
      {wallet === null && <p className="text-sm text-red-600">{error || 'The wallet could not be read.'}</p>}
      {wallet && (
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="text-xs text-gray-500">Balance</div>
            <div className={`text-3xl font-bold tabular-nums ${low ? 'text-red-700' : 'text-gray-900'}`}>{fmtRupees(wallet.balance)}</div>
            <WalletFigures wallet={wallet} />
            {wallet.low_balance_threshold != null && (
              <div className="mt-1 text-xs text-gray-500">Low balance alert below {fmtRupees(wallet.low_balance_threshold)}.</div>
            )}
            {needed != null && needed > 0 && (
              <div className={`mt-1 text-sm ${short > 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                {short > 0 ? `Short by ${fmtRupees(short)} for these bookings (${fmtRupees(needed)}).` : `Can spend enough for these bookings (${fmtRupees(needed)}).`}
              </div>
            )}
          </div>
          {wallet.is_active ? <WalletRechargeBox onPaid={onChanged} defaultAmount={short > 0 ? Math.ceil(short / 100) * 100 : 1000} /> : null}
        </div>
      )}
      {wallet && !wallet.is_active && (
        <p className="mt-3 flex items-center gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <AlertTriangle className="h-4 w-4 shrink-0" /> The wallet is switched off. Ask Growcord support to switch it on.
        </p>
      )}
      {wallet && wallet.is_active && low && (
        <p className="mt-3 flex items-center gap-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          The balance is low. A Growcord Ship booking is refused when the wallet cannot spend enough for its freight. Add money before booking.
        </p>
      )}
    </SectionCard>
  );
};

export default WalletCard;
