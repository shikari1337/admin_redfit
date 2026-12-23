import React, { useEffect, useState } from 'react';
import { startWalletRecharge } from '@/lib/walletRecharge';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Loader2, Wallet as WalletIcon, AlertTriangle, Plus, ArrowUpRight, ArrowDownLeft, FileText } from 'lucide-react';
import { walletAPI, blobErrorMessage } from '../services/api';
import { saveBlob } from '@/lib/saveBlob';
import { useAuth } from '../contexts/AuthContext';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { localeDateTime } from '../utils/date';
import InfoTip from '@/components/common/InfoTip';
import { WithdrawToBankLink } from './growship/CodWithdrawSection';
import { downloadCsv, type CsvColumn } from '@/lib/csv';
import { fmtCurrencyMinor, fmtRupees } from '@/lib/money';
// WALLET-PAY-1: one wording of a wallet category for both wallet pages (growcord_invoice reads Growcord invoice).
import { walletCategoryText as categoryText } from '@/lib/walletCategory';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';

interface WalletBalance {
  balance: number;
  currency?: string;
  /** null until the wallet's first movement (platform views/store.rs WalletView). */
  low_balance_threshold: number | null;
  is_low: boolean;
  allow_negative: boolean;
  is_active: boolean;
  /** COD collected on the store's Growcord Ship parcels and not yet paid out to it (DEC-119; absent on an older server). */
  cod_waiting?: number;
  /** The balance plus the COD waiting to be paid: what the store can spend now (absent on an older server). */
  can_spend?: number;
}

interface WalletTransaction {
  id: string;
  direction: 'credit' | 'debit';
  amount: number;
  balance_after: number;
  category: string | null;
  reference?: string | null;
  note?: string | null;
  created_at: string;
}

interface Recharge {
  id: string;
  amount: number;
  currency: string;
  status: string;
  razorpay_payment_id?: string | null;
  created_at: string;
}

const PAGE_SIZE = 20;

/** The ledger as a spreadsheet — the same columns the table shows. */
const WALLET_CSV_COLUMNS: CsvColumn<WalletTransaction>[] = [
  { key: 'created_at', label: 'Date' },
  { key: 'direction', label: 'In or out', format: (t) => (t.direction === 'credit' ? 'Top-up' : 'Charge') },
  { key: 'category', label: 'Category', format: (t) => categoryText(t.category) },
  { key: 'note', label: 'Note', format: (t) => t.note ?? t.reference ?? '' },
  { key: 'amount', label: 'Amount', format: (t) => Number(t.amount ?? 0).toFixed(2) },
  { key: 'balance_after', label: 'Balance after', format: (t) => Number(t.balance_after ?? 0).toFixed(2) },
];
const SERVICE_LABELS: Record<string, string> = {
  sms: 'SMS', whatsapp: 'WhatsApp', email: 'Email', shipping: 'Shipping label', ai: 'AI generation',
};

/** Money in rupees (the v2 envelope turns each Money into its major figure) through the one formatter. */
const fmtMoney = (n: number | null | undefined, currency?: string | null) =>
  (!currency || currency === 'INR' ? fmtRupees(n ?? 0) : fmtCurrencyMinor(Math.round(Number(n ?? 0) * 100), currency, 'en-IN'));
/** A per-unit rate (platform ServicePriceView: an exact decimal, never rounded to paise): up to 4 decimals. */
const fmtRate = (n: number | undefined) =>
  (typeof n === 'number' && Number.isFinite(n)
    ? n.toLocaleString('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2, maximumFractionDigits: 4 })
    : 'Not priced');

const WalletPage: React.FC = () => {
  const navigate = useNavigate();
  const { hasPerm } = useAuth();
  // Backend (routes/wallet.ts): reads (balance/transactions/pricing/recharges) are
  // billing.read, which the route-level RouteGuard already covers to reach this page.
  // The only write action is recharge create-order+verify -> billing.manage — this page
  // had ZERO client-side gating on it before.
  const canManageBilling = hasPerm('billing.manage');
  const [loading, setLoading] = useState(true);
  const [wallet, setWallet] = useState<WalletBalance | null>(null);
  const [pricing, setPricing] = useState<Record<string, number>>({});
  const [recharges, setRecharges] = useState<Recharge[]>([]);
  const [transactions, setTransactions] = useState<WalletTransaction[]>([]);
  /** `/wallet/transactions` filters on direction only, so this narrows the page. */
  const [txFind, setTxFind] = useState('');
  const [txTotal, setTxTotal] = useState(0);
  const [txPage, setTxPage] = useState(1);
  const [directionFilter, setDirectionFilter] = useState<'' | 'credit' | 'debit'>('');

  const [rechargeAmount, setRechargeAmount] = useState('500');
  const [recharging, setRecharging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const [receiptBusy, setReceiptBusy] = useState<string | null>(null);
  const downloadReceipt = async (id: string) => {
    setReceiptBusy(id);
    try {
      saveBlob(await walletAPI.downloadRechargeReceipt(id), `growcord-payment-receipt-${id}.pdf`);
    } catch (err) {
      setError(await blobErrorMessage(err, 'The receipt could not be downloaded.'));
    } finally { setReceiptBusy(null); }
  };

  const extractError = (err: any) =>
    err?.response?.data?.error?.message || err?.response?.data?.message || 'Something went wrong. Please try again.';

  const loadOverview = async () => {
    try {
      setLoading(true);
      const [w, p, r] = await Promise.all([
        walletAPI.get(), walletAPI.getPricing(), walletAPI.getRecharges(),
      ]);
      setWallet(w);
      setPricing(p || {});
      setRecharges(Array.isArray(r) ? r : []);
    } catch (err: any) {
      setError(extractError(err));
    } finally {
      setLoading(false);
    }
  };

  const loadTransactions = async (page: number, direction: '' | 'credit' | 'debit') => {
    try {
      const list = await walletAPI.getTransactions({
        page, limit: PAGE_SIZE, ...(direction ? { direction } : {}),
      });
      setTransactions(Array.isArray(list) ? list : []);
      setTxTotal(typeof (list as any)?.total === 'number' ? (list as any).total : (Array.isArray(list) ? list.length : 0));
    } catch (err: any) {
      setError(extractError(err));
    }
  };

  useEffect(() => { loadOverview(); }, []);
  useEffect(() => { loadTransactions(txPage, directionFilter); }, [txPage, directionFilter]);

  const shownTx = React.useMemo(() => {
    const q = txFind.trim().toLowerCase();
    if (!q) return transactions;
    return transactions.filter((t) => [categoryText(t.category), t.note, t.reference]
      .some((v) => String(v ?? '').toLowerCase().includes(q)));
  }, [transactions, txFind]);

  // The one recharge flow (lib/walletRecharge.ts), shared with the Growcord Ship pages.
  const handleRecharge = async () => {
    const amount = parseFloat(rechargeAmount);
    if (!amount || amount <= 0) { setError('Enter a valid amount.'); return; }
    setError(null);
    setRecharging(true);
    await startWalletRecharge(amount, {
      onPaid: (paid) => {
        setSuccess(`Wallet credited with ${fmtMoney(paid)}.`);
        setTimeout(() => setSuccess(null), 5000);
        loadOverview();
        loadTransactions(1, directionFilter);
        setTxPage(1);
      },
      onError: (message) => setError(message),
      onDone: () => setRecharging(false),
    });
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center p-12">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const totalPages = Math.max(1, Math.ceil(txTotal / PAGE_SIZE));

  return (
    <div className="space-y-6">
      <div>
        <Button variant="ghost" size="sm" onClick={() => navigate('/settings')} className="text-muted-foreground mb-4">
          <ArrowLeft className="mr-2 h-4 w-4" />
          Back to Settings
        </Button>
        <h1 className="text-3xl font-bold text-foreground">Wallet</h1>
        <p className="text-sm text-muted-foreground mt-1">
          Your organisation's one prepaid wallet: every store of it pays from here for SMS, WhatsApp, email, shipping labels and AI generation.
        </p>
      </div>

      {error && (
        <div className="flex items-start justify-between gap-4 rounded-md border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          <span>{error}</span>
          <button onClick={() => setError(null)} className="opacity-60 hover:opacity-100">✕</button>
        </div>
      )}
      {success && (
        <div className="rounded-md border border-green-300 bg-green-50 px-4 py-3 text-sm text-green-800">{success}</div>
      )}
      {wallet && (wallet.is_low || !wallet.is_active) && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900" role="status">
          <span className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            {!wallet.is_active
              ? 'The wallet is switched off: paid messages and shipping labels are not charged to it. Ask Growcord support to switch it on.'
              : `The balance is ${fmtMoney(wallet.balance, wallet.currency)}, below the alert level. Paid messages and shipping labels are charged to it.`}
          </span>
          {wallet.is_active && canManageBilling && (
            <Button size="sm" variant="outline" className="h-8" onClick={() => document.getElementById('wallet-topup')?.focus()}>Add money</Button>
          )}
        </div>
      )}

      {/* Balance */}
      <Card>
        <CardContent className="p-6">
          <div className="flex flex-wrap items-start justify-between gap-6">
            <div>
              <div className="flex items-center gap-2 text-muted-foreground text-sm mb-1">
                <WalletIcon className="h-4 w-4" /> Current balance
              </div>
              <div className="text-4xl font-bold tabular-nums">{fmtMoney(wallet?.balance, wallet?.currency)}</div>
              <div className="flex items-center gap-2 mt-2">
                {wallet?.is_low && (
                  <Badge variant="destructive" className="gap-1"><AlertTriangle className="h-3 w-3" /> Low balance</Badge>
                )}
                {!wallet?.is_active && <Badge variant="destructive">Wallet inactive</Badge>}
                {wallet?.is_active && !wallet?.is_low && <Badge className="bg-green-500/15 text-green-700 border-green-200 hover:bg-green-500/25">Active</Badge>}
              </div>
              {wallet && (
                <p className="text-xs text-muted-foreground mt-2">
                  {wallet.low_balance_threshold != null
                    ? `Low-balance alert below ${fmtMoney(wallet.low_balance_threshold, wallet.currency)}.`
                    : 'The low-balance alert level is set when the first money is added.'}
                  {wallet.allow_negative ? ' The balance may go below zero.' : ''}
                </p>
              )}
              {wallet && (
                <div className="mt-2 space-y-0.5 text-sm">
                  {Number(wallet.cod_waiting) > 0 && (
                    <div>COD waiting to be paid: <span className="font-medium tabular-nums">{fmtMoney(wallet.cod_waiting, wallet.currency)}</span></div>
                  )}
                  <div>Can spend now: <span className="font-medium tabular-nums">{fmtMoney(Number.isFinite(Number(wallet.can_spend)) ? wallet.can_spend : wallet.balance, wallet.currency)}</span></div>
                  {Number(wallet.cod_waiting) > 0 && (
                    <p className="text-xs text-muted-foreground">The balance may go below zero, down to minus the COD waiting to be paid.</p>
                  )}
                </div>
              )}
            </div>
            {canManageBilling && (
              <div className="space-y-2">
                <div className="flex items-end gap-2">
                  <div className="space-y-1">
                    <label className="text-xs font-medium text-muted-foreground">Amount (₹)</label>
                    <Input
                      id="wallet-topup"
                      type="number" min="1" step="1" value={rechargeAmount}
                      onChange={e => setRechargeAmount(e.target.value)}
                      className="w-32 h-9"
                    />
                  </div>
                  <Button onClick={handleRecharge} disabled={recharging} className="h-9">
                    {recharging ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Plus className="mr-2 h-4 w-4" />}
                    Add Money
                  </Button>
                </div>
                {/* Shown only when the store pays Growcord Ship from this wallet: the request is on COD remittance. */}
                <WithdrawToBankLink className="inline-flex items-center gap-1.5 text-sm text-blue-700 hover:underline [&_svg]:h-4 [&_svg]:w-4" />
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Service pricing */}
      <Card>
        <CardHeader className="pb-3"><CardTitle className="text-base">What each service costs</CardTitle></CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            {Object.entries(SERVICE_LABELS).map(([key, label]) => (
              <div key={key} className="rounded-md border p-3 text-center">
                <div className="text-xs text-muted-foreground mb-1">{label}</div>
                <div className={typeof pricing[key] === 'number' ? 'font-semibold' : 'text-sm text-muted-foreground'}>{fmtRate(pricing[key])}</div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Recharge history */}
      {recharges.length > 0 && (
        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-base">Recharge history</CardTitle></CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date</TableHead>
                  <TableHead>Amount</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Payment ID</TableHead>
                  <TableHead>Receipt <InfoTip text="A payment receipt for this top-up. It is not a tax invoice. The tax invoices are in Billing." /></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {recharges.map(r => (
                  <TableRow key={r.id}>
                    <TableCell className="text-sm">{localeDateTime(r.created_at, undefined, 'en-IN')}</TableCell>
                    <TableCell className="font-medium">{fmtMoney(r.amount, r.currency)}</TableCell>
                    <TableCell>
                      <Badge variant={r.status === 'paid' ? 'default' : r.status === 'failed' ? 'destructive' : 'secondary'}
                        className={r.status === 'paid' ? 'bg-green-500/15 text-green-700 border-green-200 hover:bg-green-500/25' : ''}>
                        {r.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground font-mono">{r.razorpay_payment_id || '—'}</TableCell>
                    <TableCell>
                      {r.status === 'paid' && (
                        <Button size="sm" variant="outline" disabled={receiptBusy === r.id} onClick={() => downloadReceipt(r.id)}>
                          {receiptBusy === r.id ? <Loader2 className="size-3.5 animate-spin" /> : <FileText className="size-3.5" />} Receipt
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {/* Transaction ledger */}
      <Card>
        <CardHeader className="pb-3 flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
          <CardTitle className="text-base flex items-center gap-1.5">
            Transaction ledger
            <InfoTip
              text="Every top-up and every charge, newest first. A CREDIT adds to your balance; a DEBIT is a message, label or AI call you were charged for."
              where="Charges come from the service that used it: SMS, WhatsApp, email, shipping labels, AI." />
          </CardTitle>
          <div className="flex flex-wrap items-center gap-1">
            <Input
              className="h-7 w-48 text-xs"
              placeholder="Find in this page…"
              value={txFind}
              onChange={(e) => setTxFind(e.target.value)} />
            {(['', 'credit', 'debit'] as const).map(d => (
              <Button
                key={d || 'all'} size="sm" variant={directionFilter === d ? 'default' : 'outline'}
                className="h-7 text-xs"
                onClick={() => { setDirectionFilter(d); setTxPage(1); }}
              >
                {d === '' ? 'All' : d === 'credit' ? 'Credits' : 'Debits'}
              </Button>
            ))}
            <Button
              size="sm" variant="outline" className="h-7 text-xs"
              disabled={shownTx.length === 0}
              onClick={() => downloadCsv(`wallet-transactions-page-${txPage}`, WALLET_CSV_COLUMNS, shownTx)}
            >Export CSV</Button>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Date</TableHead>
                <TableHead>Category</TableHead>
                <TableHead>Note</TableHead>
                <TableHead className="text-right">Amount</TableHead>
                <TableHead className="text-right">Balance after</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shownTx.length === 0 ? (
                <TableRow><TableCell colSpan={5} className="h-20 text-center text-muted-foreground">
                  {txFind && transactions.length > 0
                    ? 'Nothing on this page matches what you typed.'
                    : directionFilter
                      ? `No ${directionFilter === 'credit' ? 'top-ups' : 'charges'} on this page.`
                      : 'No transactions yet. Add money above and the first top-up appears here.'}
                </TableCell></TableRow>
              ) : shownTx.map(tx => (
                <TableRow key={tx.id}>
                  <TableCell className="text-sm">{localeDateTime(tx.created_at, undefined, 'en-IN')}</TableCell>
                  <TableCell className="text-sm">{categoryText(tx.category)}</TableCell>
                  <TableCell className="text-xs text-muted-foreground max-w-xs truncate">{tx.note || tx.reference || '—'}</TableCell>
                  <TableCell className={`text-right font-medium flex items-center justify-end gap-1 ${tx.direction === 'credit' ? 'text-green-600' : 'text-destructive'}`}>
                    {tx.direction === 'credit' ? <ArrowDownLeft className="h-3.5 w-3.5" /> : <ArrowUpRight className="h-3.5 w-3.5" />}
                    {tx.direction === 'credit' ? '+' : '-'}{fmtMoney(tx.amount, wallet?.currency)}
                  </TableCell>
                  <TableCell className="text-right text-sm text-muted-foreground">{fmtMoney(tx.balance_after, wallet?.currency)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {txTotal > PAGE_SIZE && (
            <div className="flex items-center justify-between px-4 py-3 border-t">
              <p className="text-xs text-muted-foreground">Page {txPage} of {totalPages}, {txTotal} in all</p>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" disabled={txPage <= 1} onClick={() => setTxPage(p => p - 1)}>Previous</Button>
                <Button variant="outline" size="sm" disabled={txPage >= totalPages} onClick={() => setTxPage(p => p + 1)}>Next</Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
};

export default WalletPage;
