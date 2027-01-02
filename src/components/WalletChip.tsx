/**
 * The wallet balance in the admin header (DASH-2JAN, owner 2 Jan 2027). Red, with the word "Low", when the wallet
 * cannot cover a usual day's spend (less can be spent now than the last 7 days' daily spend). It opens the wallet
 * page. Only for a person with `billing.read`; the read is `lib/walletGlance.ts` (once every 5 minutes for the whole
 * browser, only while a tab is on screen). Nothing shows until the first answer, nor for a store with no wallet yet.
 */
import React from 'react';
import { Link } from 'react-router-dom';
import { Wallet } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { fmtMajor } from '@/lib/money';
import { useWalletGlance, walletShort } from '@/lib/walletGlance';
import { cn } from '@/lib/utils';

export const WalletChip: React.FC = () => {
  const { hasPerm } = useAuth();
  const glance = useWalletGlance(hasPerm('billing.read'));
  if (!glance || glance.exists === false) return null;
  const short = walletShort(glance);
  const amount = fmtMajor(glance.balance, glance.currency);
  const spendable = fmtMajor(glance.canSpend, glance.currency);
  const usual = glance.usualDay ? `, a usual day takes ${fmtMajor(glance.usualDay, glance.currency)}` : '';
  const title = short
    ? `Wallet low: balance ${amount}, ${spendable} can be spent now${usual}. Open the wallet to add money.`
    : `Wallet balance ${amount}, ${spendable} can be spent now. Open the wallet.`;
  return (
    <Link to="/settings/wallet" title={title} aria-label={title} data-testid="header-wallet"
      className={cn(
        'hidden h-9 items-center gap-1.5 rounded-lg border px-2.5 text-sm font-medium tabular-nums sm:inline-flex',
        short
          ? 'border-bad bg-bad-bg text-bad-ink hover:border-bad-ink'
          : 'border-line bg-surface text-ink-soft hover:border-brand-200 hover:text-ink',
      )}>
      <Wallet className="size-4 shrink-0" aria-hidden />
      {short && <span>Low</span>}
      <span>{amount}</span>
    </Link>
  );
};
